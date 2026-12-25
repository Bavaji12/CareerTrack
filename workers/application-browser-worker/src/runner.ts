import { createServer, request as httpsRequest } from 'node:https'
import { createPublicKey } from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { basename, extname, join } from 'node:path'
import { tmpdir } from 'node:os'
import { chromium } from 'playwright'
import {
  authorizeApplicationUrl,
  isPermittedWebSocketUrl,
  parseAuthorizedApplicationSites,
} from '../../../supabase/functions/_shared/applicationExecution.ts'
import { prepareCompanyApplicationForm } from './applicationFormAdapter.ts'
import { createBrowserEnvironment } from './browserEnvironment.ts'
import { getBrowserLaunchArgs } from './browserLaunchArgs.ts'
import {
  isPermittedBrowserRequest,
} from './networkPolicy.ts'
import {
  assertRunnerEnvironmentIsIsolated,
  claimBrowserRunnerExecution,
  authorizeMutualTlsPeer,
} from './runnerSecurity.ts'
import {
  claimBrowserTaskNonce,
  requireBrowserExecutionClaim,
  verifyBrowserTask,
  type BrowserTaskInstruction,
  type BrowserTaskResult,
} from './taskProtocol.ts'

assertRunnerEnvironmentIsIsolated(process.env)
const verificationKey = createPublicKey(await readRequiredFile('APPLICATION_TASK_VERIFY_PUBLIC_KEY_FILE'))
const sites = parseAuthorizedApplicationSites(process.env.APPLICATION_AUTOMATION_SITES_JSON)
if (!sites.length) throw new Error('No operator-approved application sites are configured.')
const proxyUrl = requiredEnvironment('BROWSER_EGRESS_PROXY_URL')
if (proxyUrl !== 'http://egress-proxy:3128') throw new Error('The browser runner must use its isolated egress proxy.')

const server = createServer({
  cert: await readRequiredFile('BROWSER_RUNNER_TLS_CERT_FILE'),
  key: await readRequiredFile('BROWSER_RUNNER_TLS_KEY_FILE'),
  ca: await readRequiredFile('TRUSTED_WORKER_CLIENT_CA_FILE'),
  requestCert: true,
  rejectUnauthorized: true,
}, (request, response) => {
  void handleRequest(request, response).catch((error) => {
    const name = error instanceof Error && /^[A-Za-z][A-Za-z\d]{0,39}$/.test(error.name)
      ? error.name
      : 'Error'
    console.error(`Browser runner request failed (${name}).`)
    if (!response.headersSent) response.writeHead(500, { 'content-type': 'application/json' })
    response.end(JSON.stringify({ error: 'Browser runner failed.' }))
  })
})

const replayedNonces = new Map<string, number>()
const executionState = { inProgress: false }
server.requestTimeout = 190_000

server.listen(3001, '0.0.0.0', () => {
  console.log('Isolated CareerTrack browser runner listening on port 3001.')
})

async function handleRequest(
  request: import('node:http').IncomingMessage,
  response: import('node:http').ServerResponse,
) {
  const tlsSocket = request.socket as import('node:tls').TLSSocket
  const peer = tlsSocket.getPeerCertificate()
  if (!authorizeMutualTlsPeer(tlsSocket.authorized, peer, 'trusted-worker')) {
    respond(response, 401, { error: 'Trusted worker certificate required.' })
    return
  }
  if (request.method !== 'POST' || request.url !== '/execute') {
    respond(response, 404, { error: 'Unknown browser runner endpoint.' })
    return
  }
  if (executionState.inProgress) {
    respond(response, 409, { error: 'Browser runner is busy.' })
    return
  }

  const rawBody = await readRequestBody(request, 15 * 1024 * 1024)
  let envelope: unknown
  try {
    envelope = JSON.parse(rawBody)
  } catch {
    respond(response, 400, { error: 'Signed task body is not valid JSON.' })
    return
  }

  let instruction: BrowserTaskInstruction
  try {
    instruction = verifyBrowserTask(envelope, verificationKey, sites)
  } catch (error) {
    respond(response, 403, { error: error instanceof Error ? error.message : 'Task was rejected.' })
    return
  }
  if (!claimBrowserRunnerExecution(executionState)) {
    respond(response, 409, { error: 'Browser runner is busy.' })
    return
  }
  if (!claimBrowserTaskNonce(replayedNonces, instruction.nonce, instruction.expiresAt)) {
    executionState.inProgress = false
    respond(response, 409, { error: 'Browser task has already been executed.' })
    return
  }

  try {
    await requireBrowserExecutionClaim(() => claimTaskExecution(instruction))
    const result = await executeTask(instruction)
    respond(response, 200, result)
  } catch {
    respond(response, 503, { error: 'Browser task authorization or execution failed closed.' })
  } finally {
    executionState.inProgress = false
  }
}

async function executeTask(instruction: BrowserTaskInstruction): Promise<BrowserTaskResult> {
  const site = authorizeApplicationUrl(instruction.applicationUrl, sites, instruction.action)
  const directory = await mkdtemp(join(tmpdir(), 'careertrack-browser-task-'))
  const extension = extname(basename(instruction.resume.fileName)).toLowerCase()
  const resumePath = join(directory, `resume${extension}`)
  const resumeBytes = Buffer.from(instruction.resume.base64, 'base64')

  try {
    validateResume(instruction.resume.fileName, instruction.resume.fileType, resumeBytes)
    await writeFile(resumePath, resumeBytes, { flag: 'wx', mode: 0o600 })
    const browser = await chromium.launch({
      headless: true,
      chromiumSandbox: true,
      timeout: 20_000,
      env: createBrowserEnvironment(process.env, directory),
      proxy: { server: proxyUrl },
      args: getBrowserLaunchArgs(),
    })
    try {
      const context = await browser.newContext({
        acceptDownloads: false,
        javaScriptEnabled: true,
        serviceWorkers: 'block',
        locale: 'en-US',
        timezoneId: 'UTC',
        viewport: { width: 1280, height: 900 },
      })
      try {
        const page = await context.newPage()
        await context.route('**/*', async (route) => {
          if (isPermittedBrowserRequest(route.request().url(), site, route.request().isNavigationRequest())) {
            await route.continue()
          } else {
            await route.abort('blockedbyclient')
          }
        })
        await context.routeWebSocket('**/*', async (route) => {
          if (isPermittedWebSocketUrl(route.url(), site.host)) route.connectToServer()
          else await route.close({ code: 1008, reason: 'Host not approved for application automation.' })
        })
        await page.goto(instruction.applicationUrl, { waitUntil: 'domcontentloaded', timeout: 30_000 })
        authorizeApplicationUrl(page.url(), sites, instruction.action)

        let submissionAuthorized = false
        const result = await prepareCompanyApplicationForm({
          page,
          profile: instruction.profile,
          resumePath,
          action: instruction.action,
          userApprovedAt: instruction.userApprovedAt,
          onSubmitStarted: async () => {
            if (!instruction.submissionToken) throw new Error('Task has no one-time submission authorization.')
            const authorized = await authorizeSubmission(instruction)
            if (!authorized) throw new Error('Trusted worker denied this application submission.')
            submissionAuthorized = true
          },
        })
        if (result.status === 'submitted' && !submissionAuthorized) {
          throw new Error('Browser runner received a submission result without trusted-worker authorization.')
        }
        if (instruction.action === 'prepare' && result.status === 'submitted') {
          throw new Error('Preparation-only task returned a submitted status.')
        }
        return {
          taskId: instruction.taskId,
          status: result.status,
          confirmationVerified: result.confirmationVerified,
          formFields: result.formFields,
          unansweredFields: result.unansweredFields,
          confirmationReference: result.confirmationReference,
          detail: result.detail,
        }
      } finally {
        await context.close()
      }
    } finally {
      await browser.close()
    }
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
}

async function authorizeSubmission(instruction: BrowserTaskInstruction): Promise<boolean> {
  const certificate = await readRequiredFile('BROWSER_RUNNER_TLS_CERT_FILE')
  const privateKey = await readRequiredFile('BROWSER_RUNNER_TLS_KEY_FILE')
  const ca = await readRequiredFile('TRUSTED_WORKER_SERVER_CA_FILE')
  const response = await fetchJson(instruction.callbackUrl, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${instruction.submissionToken}`,
    },
    body: JSON.stringify({ taskId: instruction.taskId }),
  }, { cert: certificate, key: privateKey, ca })
  return response.authorized === true
}

async function claimTaskExecution(instruction: BrowserTaskInstruction): Promise<boolean> {
  const certificate = await readRequiredFile('BROWSER_RUNNER_TLS_CERT_FILE')
  const privateKey = await readRequiredFile('BROWSER_RUNNER_TLS_KEY_FILE')
  const ca = await readRequiredFile('TRUSTED_WORKER_SERVER_CA_FILE')
  const response = await fetchJson(instruction.callbackUrl.replace(
    '/authorize-submit',
    '/claim-task',
  ), {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${instruction.executionToken}`,
    },
    body: JSON.stringify({ taskId: instruction.taskId, nonce: instruction.nonce }),
  }, { cert: certificate, key: privateKey, ca })
  return response.claimed === true
}

function validateResume(fileName: string, fileType: string, bytes: Buffer) {
  const extension = extname(basename(fileName)).toLowerCase()
  const allowedTypes = new Map([
    ['.pdf', 'application/pdf'],
    ['.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
  ])
  if (allowedTypes.get(extension) !== fileType || bytes.length === 0 || bytes.length > 10 * 1024 * 1024) {
    throw new Error('Task resume metadata or size is invalid.')
  }
  const pdfSignature = bytes.subarray(0, 5).toString('ascii')
  const isZip = bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04
  if ((extension === '.pdf' && pdfSignature !== '%PDF-') || (extension === '.docx' && !isZip)) {
    throw new Error('Task resume content does not match its declared file type.')
  }
}

function readRequestBody(request: import('node:http').IncomingMessage, maximumBytes: number): Promise<string> {
  return new Promise((resolve, reject) => {
    let body = ''
    request.setEncoding('utf8')
    request.on('data', (chunk: string) => {
      body += chunk
      if (Buffer.byteLength(body) > maximumBytes) {
        reject(new Error('Browser task request is too large.'))
        request.destroy()
      }
    })
    request.on('end', () => resolve(body))
    request.on('error', reject)
  })
}

function respond(response: import('node:http').ServerResponse, status: number, body: unknown) {
  response.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' })
  response.end(JSON.stringify(body))
}

function fetchJson(
  url: string,
  options: RequestInit,
  tls: { cert: Buffer; key: Buffer; ca: Buffer },
): Promise<{ authorized?: boolean; claimed?: boolean }> {
  return new Promise((resolve, reject) => {
    const target = new URL(url)
    const body = String(options.body || '')
    const request = httpsRequest(target, {
      method: options.method,
      headers: options.headers as Record<string, string>,
      cert: tls.cert,
      key: tls.key,
      ca: tls.ca,
      servername: target.hostname,
      timeout: 5_000,
    }, (response) => {
      let responseBody = ''
      response.setEncoding('utf8')
      response.on('data', (chunk) => {
        responseBody += chunk
        if (Buffer.byteLength(responseBody) > 2_048) {
          request.destroy(new Error('Trusted worker callback response exceeded its size limit.'))
        }
      })
      response.on('end', () => {
        if ((response.statusCode || 500) < 200 || (response.statusCode || 500) >= 300) {
          reject(new Error(`Trusted worker rejected submission authorization (${response.statusCode}).`))
          return
        }
        try {
          resolve(JSON.parse(responseBody) as { authorized?: boolean })
        } catch {
          reject(new Error('Trusted worker returned an invalid authorization response.'))
        }
      })
    })
    request.on('error', reject)
    request.on('timeout', () => request.destroy(new Error('Trusted worker callback timed out.')))
    request.end(body)
  })
}

async function readRequiredFile(name: string): Promise<Buffer> {
  const filePath = requiredEnvironment(name)
  return readFile(filePath)
}

function requiredEnvironment(name: string): string {
  const value = process.env[name]
  if (!value) throw new Error(`${name} is required.`)
  return value
}

process.on('SIGTERM', () => server.close())
process.on('SIGINT', () => server.close())
