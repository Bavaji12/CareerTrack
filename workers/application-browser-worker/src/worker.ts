import { createClient } from '@supabase/supabase-js'
import { createPrivateKey, randomBytes, timingSafeEqual } from 'node:crypto'
import { createServer, request as httpsRequest } from 'node:https'
import { readFile } from 'node:fs/promises'
import { basename, extname } from 'node:path'
import {
  authorizeApplicationUrl,
  isOwnedResumeStoragePath,
  parseAuthorizedApplicationSites,
  type VerifiedApplicationProfile,
} from '../../../supabase/functions/_shared/applicationExecution.ts'
import {
  signBrowserTask,
  type BrowserTaskInstruction,
  type BrowserTaskResult,
  validateBrowserTaskResult,
} from './taskProtocol.ts'
import { authorizeMutualTlsPeer } from './runnerSecurity.ts'

const supabaseUrl = requiredEnvironment('SUPABASE_URL')
const serviceRoleKey = (await readRequiredFile('SUPABASE_SERVICE_ROLE_KEY_FILE')).toString('utf8').trim()
if (!serviceRoleKey) throw new Error('The trusted worker service-role secret file is empty.')
const sites = parseAuthorizedApplicationSites(process.env.APPLICATION_AUTOMATION_SITES_JSON)
if (!sites.length) throw new Error('No operator-approved application sites are configured.')
const browserRunnerUrl = requiredBrowserRunnerUrl()
const signingKey = createPrivateKey(await readRequiredFile('APPLICATION_TASK_SIGNING_PRIVATE_KEY_FILE'))
const trustedWorkerTlsCert = await readRequiredFile('TRUSTED_WORKER_TLS_CERT_FILE')
const trustedWorkerTlsKey = await readRequiredFile('TRUSTED_WORKER_TLS_KEY_FILE')
const browserRunnerClientCa = await readRequiredFile('BROWSER_RUNNER_CLIENT_CA_FILE')
const browserRunnerServerCa = await readRequiredFile('BROWSER_RUNNER_SERVER_CA_FILE')

const supabase = createClient(supabaseUrl, serviceRoleKey, {
  auth: { autoRefreshToken: false, persistSession: false },
})
const workerId = `browser-${process.pid}-${crypto.randomUUID()}`
let shutdownRequested = false
const taskAuthorizations = new Map<string, TaskAuthorization>()
const callbackServer = createServer({
  cert: trustedWorkerTlsCert,
  key: trustedWorkerTlsKey,
  ca: browserRunnerClientCa,
  requestCert: true,
  rejectUnauthorized: true,
}, (request, response) => {
  void handleBrowserCallback(request, response).catch((error) => {
    const name = error instanceof Error && /^[A-Za-z][A-Za-z\d]{0,39}$/.test(error.name)
      ? error.name
      : 'Error'
    console.error(`Browser task callback failed (${name}).`)
    respondJson(response, 500, { claimed: false, authorized: false })
  })
})
callbackServer.requestTimeout = 5_000

interface TaskAuthorization {
  userId: string
  executionToken: string
  nonce: string
  expiresAt: number
  onAuthorized: () => void
  executionClaimConsumed: boolean
  executionClaimed: boolean
  submissionToken: string | null
  submissionCallbackConsumed: boolean
  authorizationPromise?: Promise<boolean>
  authorizationResult?: boolean
}

async function runWorker() {
  console.log(`CareerTrack browser worker started as ${workerId}.`)
  await listen(callbackServer, 3002)
  try {
    while (!shutdownRequested) {
      const { data: tasks, error } = await supabase.rpc('claim_application_execution_tasks', {
        p_worker_id: workerId,
        p_limit: 1,
      })
      if (error) {
        console.error(`Could not claim browser tasks: ${error.message}`)
        await delay(5_000)
        continue
      }
      if (!tasks?.length) {
        await delay(5_000)
        continue
      }
      for (const task of tasks) await processTask(task)
    }
  } finally {
    callbackServer.close()
  }
}

async function processTask(task: Record<string, unknown>) {
  const taskId = String(task.id || '')
  const userId = String(task.user_id || '')
  const attempt = Number(task.attempts)
  const action = task.action === 'submit' ? 'submit' : 'prepare'
  let submissionMayHaveReachedSite = false
  if (!taskId || !userId || !Number.isSafeInteger(attempt) || attempt < 1) {
    throw new Error('Claimed task is missing its id, user id, or valid attempt number.')
  }

  try {
    if (task.action !== 'prepare' && task.action !== 'submit') {
      await finishTask(taskId, userId, workerId, attempt, 'awaiting_user_action', {
        error: 'Claimed application task has an unsupported action.',
      })
      return
    }
    if (task.provider !== 'company_careers') {
      await finishTask(taskId, userId, workerId, attempt, 'awaiting_user_action', {
        error: 'This provider has no documented and approved job-seeker application adapter. Continue on the official website.',
      })
      return
    }

    const { data: application, error: applicationError } = await supabase.from('applications')
      .select('id,user_id,company_name,job_title,application_source,application_link,current_status')
      .eq('id', String(task.application_id))
      .eq('user_id', userId)
      .single()
    if (applicationError) throw applicationError
    if (!application.application_link) throw new Error('The application has no official application URL.')
    if (application.current_status !== 'Interested') {
      await finishTask(taskId, userId, workerId, attempt, 'awaiting_user_action', {
        error: 'The application status changed after preparation. Verify its application history before continuing.',
      })
      return
    }
    if (!['company website', 'company_careers'].includes((application.application_source || '').trim().toLowerCase())) {
      await finishTask(taskId, userId, workerId, attempt, 'awaiting_user_action', {
        error: 'This provider has no enabled authorized application adapter. Continue on its official website.',
      })
      return
    }
    if (action === 'submit' && !task.user_approved_at) {
      await finishTask(taskId, userId, workerId, attempt, 'awaiting_user_action', {
        error: 'A fresh user approval is required before submitting.',
      })
      return
    }

    const site = authorizeApplicationUrl(application.application_link, sites, action)
    if (action === 'submit' && (!site.submission_permitted || task.submission_permitted !== true)) {
      await finishTask(taskId, userId, workerId, attempt, 'awaiting_user_action', {
        error: 'This site is authorized for preparation only; automated submission is not permitted.',
      })
      return
    }

    const [
      { data: profile, error: profileError },
      { data: skills, error: skillsError },
      { data: education, error: educationError },
      { data: experiences, error: experienceError },
      { data: certifications, error: certificationError },
      { data: resume, error: resumeError },
    ] =
      await Promise.all([
        supabase.from('profiles').select('full_name,email,phone,location,linkedin_url,github_url,portfolio_url').eq('id', userId).single(),
        supabase.from('user_skills').select('name').eq('user_id', userId),
        supabase.from('user_education').select('degree,institution,graduation_year').eq('user_id', userId),
        supabase.from('user_experiences').select('company,job_title').eq('user_id', userId),
        supabase.from('user_certifications').select('name').eq('user_id', userId),
        supabase.from('resume_versions').select('id,storage_path,file_name,file_type,file_size')
          .eq('id', String(task.resume_id))
          .eq('user_id', userId)
          .single(),
      ])
    if (profileError) throw profileError
    if (skillsError) throw skillsError
    if (educationError) throw educationError
    if (experienceError) throw experienceError
    if (certificationError) throw certificationError
    if (resumeError) throw resumeError
    const verifiedProfile: VerifiedApplicationProfile = {
      fullName: profile.full_name || '',
      email: profile.email || '',
      phone: profile.phone || '',
      location: profile.location || '',
      linkedinUrl: profile.linkedin_url || '',
      githubUrl: profile.github_url || '',
      portfolioUrl: profile.portfolio_url || '',
      degree: education?.length === 1 ? education[0].degree || '' : '',
      institution: education?.length === 1 ? education[0].institution || '' : '',
      graduationYear: education?.length === 1 ? education[0].graduation_year || '' : '',
      skills: [...new Set((skills || []).map((item) => item.name).filter(Boolean))].join(', '),
      experienceCompany: experiences?.length === 1 ? experiences[0].company || '' : '',
      experienceTitle: experiences?.length === 1 ? experiences[0].job_title || '' : '',
      certifications: [...new Set((certifications || []).map((item) => item.name).filter(Boolean))].join(', '),
    }
    if (!verifiedProfile.fullName || !verifiedProfile.email) {
      throw new Error('Verified full name and email are required in the master profile before application preparation.')
    }
    if (!isOwnedResumeStoragePath(resume.storage_path, userId)) {
      throw new Error('The selected resume storage path is not scoped to the application owner.')
    }
    validateResumeMetadata(resume.file_name, resume.file_type, resume.file_size)

    const { data: resumeData, error: downloadError } = await supabase.storage
      .from('careertrack-resumes')
      .download(resume.storage_path)
    if (downloadError) throw downloadError
    const resumeBytes = new Uint8Array(await resumeData.arrayBuffer())
    validateResumeContent(resume.file_name, resumeBytes)
    const submissionToken = action === 'submit' ? randomBytes(32).toString('hex') : null
    const executionToken = randomBytes(32).toString('hex')
    const nonce = crypto.randomUUID()
    const expiresAt = Date.now() + 3 * 60_000
    const instruction: BrowserTaskInstruction = {
      version: 1,
      taskId,
      userId,
      nonce,
      issuedAt: Date.now(),
      expiresAt,
      applicationUrl: application.application_link,
      site,
      action,
      userApprovedAt: typeof task.user_approved_at === 'string' ? task.user_approved_at : null,
      executionToken,
      submissionToken,
      callbackUrl: 'https://trusted-worker:3002/authorize-submit',
      profile: verifiedProfile,
      resume: {
        fileName: resume.file_name,
        fileType: resume.file_type,
        base64: Buffer.from(resumeBytes).toString('base64'),
      },
    }
    taskAuthorizations.set(taskId, {
      userId,
      executionToken,
      nonce,
      expiresAt,
      onAuthorized: () => { submissionMayHaveReachedSite = true },
      executionClaimConsumed: false,
      executionClaimed: false,
      submissionToken,
      submissionCallbackConsumed: false,
    })
    const result = await executeBrowserTask(instruction)
    if (result.taskId !== taskId) throw new Error('Browser runner returned a result for a different task.')
    if (result.status === 'submitted' && !submissionMayHaveReachedSite) {
      throw new Error('Browser runner reported submission without trusted-worker approval.')
    }
    await finishTask(taskId, userId, workerId, attempt, result.status, {
      formFields: result.formFields,
      unansweredFields: result.unansweredFields,
      confirmationVerified: result.confirmationVerified,
      confirmationReference: result.confirmationReference,
      error: result.detail,
    })
  } catch (error) {
    const detail = error instanceof Error ? error.message : 'Application browser worker failed.'
    if (action === 'submit') {
      if (submissionMayHaveReachedSite) {
        console.error(`Submission task ${taskId} requires manual verification after a worker error.`)
        await finishTask(taskId, userId, workerId, attempt, 'verification_unknown', {
          error: `Worker error after the submit action began. Do not retry automatically. ${detail}`,
        })
      } else {
        await finishTask(taskId, userId, workerId, attempt, 'failed', {
          error: `No submit action was started. Continue manually on the official employer site. ${detail}`,
        })
      }
      return
    }

    const attempts = Number(task.attempts || 1)
    const maxAttempts = Number(task.max_attempts || 3)
    const finalFailure = attempts >= maxAttempts
    const nextStatus = finalFailure ? 'failed' : 'queued'
    const retryDelay = Math.min(attempts * 60_000, 15 * 60_000)
    const { error: retryError } = await supabase.from('application_execution_tasks').update({
      status: nextStatus,
      error: detail.slice(0, 1000),
      locked_by: null,
      locked_at: null,
      available_at: new Date(Date.now() + retryDelay).toISOString(),
      completed_at: finalFailure ? new Date().toISOString() : null,
    }).eq('id', taskId).eq('user_id', userId).eq('status', 'running')
    if (retryError) throw new Error(`Prepare task failed (${detail}) and retry state could not be saved: ${retryError.message}`)
    const { error: auditError } = await supabase.from('application_execution_events').insert({
      task_id: taskId,
      user_id: userId,
      event: finalFailure ? 'prepare_failed' : 'prepare_retry_scheduled',
      status: nextStatus,
      detail: detail.slice(0, 1000),
    })
    if (auditError) throw auditError
  } finally {
    taskAuthorizations.delete(taskId)
  }
}

async function finishTask(
  taskId: string,
  userId: string,
  workerId: string,
  attempt: number,
  status: 'prepared' | 'awaiting_user_action' | 'submitted' | 'failed' | 'verification_unknown',
  values: {
    formFields?: unknown[]
    unansweredFields?: unknown[]
    confirmationVerified?: boolean
    confirmationReference?: string
    error?: string
  },
) {
  const result = {
    taskId,
    status,
    confirmationVerified: values.confirmationVerified === true,
    formFields: values.formFields || [],
    unansweredFields: values.unansweredFields || [],
    confirmationReference: values.confirmationReference || '',
    detail: values.error || '',
  }
  const { data, error } = await supabase.rpc('finish_application_execution_task', {
    p_task_id: taskId,
    p_user_id: userId,
    p_worker_id: workerId,
    p_attempt: attempt,
    p_result: result,
  })
  if (error) throw new Error(`Could not persist browser task result: ${error.message}`)
  if (data !== true) throw new Error('Browser task result was not recorded because its lease or state changed.')
}

async function executeBrowserTask(instruction: BrowserTaskInstruction): Promise<BrowserTaskResult> {
  const envelope = signBrowserTask(instruction, signingKey)
  const body = Buffer.from(JSON.stringify(envelope))
  if (body.byteLength > 15 * 1024 * 1024) throw new Error('Signed browser task exceeds its transport limit.')
  return new Promise((resolve, reject) => {
    const request = httpsRequest(browserRunnerUrl, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'content-length': body.byteLength,
      },
      cert: trustedWorkerTlsCert,
      key: trustedWorkerTlsKey,
      ca: browserRunnerServerCa,
      servername: 'browser-runner',
      timeout: 185_000,
    }, (response) => {
      let responseBody = ''
      response.setEncoding('utf8')
      response.on('data', (chunk) => {
        responseBody += chunk
        if (Buffer.byteLength(responseBody) > 64 * 1024) {
          request.destroy(new Error('Browser runner response exceeded its size limit.'))
        }
      })
      response.on('end', () => {
        if ((response.statusCode || 500) < 200 || (response.statusCode || 500) >= 300) {
          reject(new Error(`Browser runner rejected or failed the task (${response.statusCode}).`))
          return
        }
        let result: unknown
        try {
          result = JSON.parse(responseBody)
        } catch {
          reject(new Error('Browser runner returned invalid JSON.'))
          return
        }
        try {
          resolve(validateBrowserTaskResult(result, instruction.taskId))
        } catch (error) {
          reject(error)
        }
      })
    })
    request.on('error', reject)
    request.on('timeout', () => request.destroy(new Error('Browser runner task timed out.')))
    request.end(body)
  })
}

async function handleBrowserCallback(
  request: import('node:http').IncomingMessage,
  response: import('node:http').ServerResponse,
) {
  const tlsSocket = request.socket as import('node:tls').TLSSocket
  const peer = tlsSocket.getPeerCertificate()
  if (!authorizeMutualTlsPeer(tlsSocket.authorized, peer, 'browser-runner')) {
    respondJson(response, 401, { claimed: false, authorized: false })
    return
  }
  if (request.method !== 'POST' || !['/claim-task', '/authorize-submit'].includes(request.url || '')) {
    respondJson(response, 404, { claimed: false, authorized: false })
    return
  }

  const body = await readJsonBody(request, 2_048)
  const expectedKeys = request.url === '/claim-task' ? ['taskId', 'nonce'] : ['taskId']
  if (!body || Object.keys(body).length !== expectedKeys.length || expectedKeys.some((key) => !(key in body))) {
    respondJson(response, 400, { claimed: false, authorized: false })
    return
  }
  const taskId = typeof body.taskId === 'string' ? body.taskId : ''
  const authorization = taskAuthorizations.get(taskId)
  const bearer = readTaskBearer(request.headers.authorization)
  if (
    !authorization
    || authorization.expiresAt <= Date.now()
    || !bearer
  ) {
    respondJson(response, 403, { claimed: false, authorized: false })
    return
  }
  if (request.url === '/claim-task') {
    if (
      authorization.executionClaimConsumed
      || !equalSecret(bearer, authorization.executionToken)
      || body.nonce !== authorization.nonce
    ) {
      respondJson(response, 403, { claimed: false })
      return
    }
    authorization.executionClaimConsumed = true
    const { data, error } = await supabase.rpc('claim_application_execution_nonce', {
      p_task_id: taskId,
      p_user_id: authorization.userId,
      p_worker_id: workerId,
      p_nonce: authorization.nonce,
      p_expires_at: new Date(authorization.expiresAt).toISOString(),
    })
    if (error) throw error
    authorization.executionClaimed = data === true
    respondJson(response, authorization.executionClaimed ? 200 : 409, {
      claimed: authorization.executionClaimed,
    })
    return
  }

  if (
    !authorization.executionClaimed
    || authorization.submissionCallbackConsumed
    || !authorization.submissionToken
    || !equalSecret(bearer, authorization.submissionToken)
  ) {
    respondJson(response, 403, { authorized: false })
    return
  }
  authorization.submissionCallbackConsumed = true
  if (!authorization.authorizationPromise) {
    authorization.authorizationPromise = (async () => {
      const { data, error } = await supabase.rpc(
        'authorize_application_execution_submission',
        { p_task_id: taskId, p_user_id: authorization.userId, p_worker_id: workerId },
      )
      if (error) throw error
      return data === true
    })()
  }
  try {
    authorization.authorizationResult = await authorization.authorizationPromise
    if (authorization.authorizationResult) authorization.onAuthorized()
    respondJson(response, 200, { authorized: authorization.authorizationResult })
  } catch (error) {
    authorization.authorizationPromise = undefined
    throw error
  }

}

function readTaskBearer(value: string | string[] | undefined): string | null {
  if (typeof value !== 'string') return null
  const match = value.match(/^Bearer ([a-f\d]{64})$/i)
  return match?.[1] || null
}

async function readJsonBody(
  request: import('node:http').IncomingMessage,
  maximumBytes: number,
): Promise<Record<string, unknown> | null> {
  let raw = ''
  for await (const chunk of request) {
    raw += Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk)
    if (Buffer.byteLength(raw) > maximumBytes) throw new Error('Authorization callback body is too large.')
  }
  try {
    const value: unknown = JSON.parse(raw)
    return value && typeof value === 'object' && !Array.isArray(value)
      ? value as Record<string, unknown>
      : null
  } catch {
    return null
  }
}

function equalSecret(candidate: string, expected: string): boolean {
  const candidateBytes = Buffer.from(candidate)
  const expectedBytes = Buffer.from(expected)
  return candidateBytes.length === expectedBytes.length && timingSafeEqual(candidateBytes, expectedBytes)
}

function respondJson(response: import('node:http').ServerResponse, status: number, value: unknown) {
  response.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' })
  response.end(JSON.stringify(value))
}

function listen(server: ReturnType<typeof createServer>, port: number): Promise<void> {
  return new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, '0.0.0.0', () => {
      server.off('error', reject)
      resolve()
    })
  })
}

function requiredBrowserRunnerUrl(): URL {
  const url = new URL(requiredEnvironment('BROWSER_RUNNER_URL'))
  if (
    url.protocol !== 'https:'
    || url.hostname !== 'browser-runner'
    || url.port !== '3001'
    || url.pathname !== '/execute'
    || url.search
    || url.hash
    || url.username
    || url.password
  ) {
    throw new Error('BROWSER_RUNNER_URL must target the internal HTTPS runner endpoint.')
  }
  return url
}

async function readRequiredFile(name: string): Promise<Buffer> {
  return readFile(requiredEnvironment(name))
}

function validateResumeMetadata(fileName: string, fileType: string, fileSize: number) {
  const extension = extname(basename(fileName)).toLowerCase()
  if (!['.pdf', '.docx'].includes(extension)) throw new Error('Only verified PDF and DOCX resumes may be uploaded.')
  if (fileSize <= 0 || fileSize > 10 * 1024 * 1024) throw new Error('The selected resume size is invalid or exceeds 10 MB.')
  const validMimeTypes = new Set([
    'application/pdf',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  ])
  if (!validMimeTypes.has(fileType)) throw new Error('The selected resume file type is not supported.')
}

function validateResumeContent(fileName: string, bytes: Uint8Array) {
  const extension = extname(basename(fileName)).toLowerCase()
  const pdfSignature = new TextDecoder().decode(bytes.slice(0, 5))
  const isZip = bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04
  if ((extension === '.pdf' && pdfSignature !== '%PDF-') || (extension === '.docx' && !isZip)) {
    throw new Error('The selected resume content does not match its declared file type.')
  }
}

function requiredEnvironment(name: string): string {
  const value = process.env[name]
  if (!value) throw new Error(`${name} is required.`)
  return value
}

function delay(milliseconds: number) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds))
}

process.on('SIGTERM', () => {
  console.log(`CareerTrack browser worker ${workerId} received SIGTERM.`)
  shutdownRequested = true
})

process.on('SIGINT', () => {
  console.log(`CareerTrack browser worker ${workerId} received SIGINT.`)
  shutdownRequested = true
})

void runWorker().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
