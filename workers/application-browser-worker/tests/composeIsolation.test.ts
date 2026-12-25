import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

test('CI generates every exact file-backed Compose secret filename', async () => {
  const compose = await readFile('deploy/docker-compose.yml', 'utf8')
  const workflow = await readFile('../../.github/workflows/security-verification.yml', 'utf8')
  const composeSecretFiles = [
    ...compose.matchAll(/file:\s+\$\{CAREERTRACK_SECRET_DIR:[^}]+\}\/([^\r\n]+)/g),
  ].map((match) => match[1])
  assert.equal(composeSecretFiles.length, 8)

  for (const fileName of composeSecretFiles) {
    assert.match(workflow, new RegExp(fileName.replaceAll('.', '\\.')))
  }
  assert.match(workflow, /application_task_signing_private\.pem/)
  assert.match(workflow, /application_task_verify_public\.pem/)
  assert.match(workflow, /trusted-worker\.crt/)
  assert.match(workflow, /trusted-worker\.key/)
  assert.match(workflow, /browser-runner\.crt/)
  assert.match(workflow, /browser-runner\.key/)
  assert.match(workflow, /internal-ca\.crt/)
  assert.match(workflow, /supabase_service_role_key/)
  assert.match(workflow, /validStatus !== 400/)
  assert.match(workflow, /intruderStatus !== 401/)
  assert.match(workflow, /missing_status/)
  assert.match(workflow, /expired_status/)
  assert.match(workflow, /HTTP\/\[0-9\]/)
  assert.match(workflow, /certificate required/)
  assert.match(workflow, /certificate expired/)
  assert.match(workflow, /certificate has expired/)
  assert.match(workflow, /HTTP\/\[0-9\]/)
  assert.match(workflow, /openssl verify -CAfile/)
  assert.match(workflow, /openssl verify -no_check_time/)
  assert.match(workflow, /openssl pkey -in/)
  assert.match(workflow, /cmp -s/)
  assert.match(workflow, /trap 'docker compose/)
  assert.doesNotMatch(workflow, /\[400,\s*403,\s*404\]/)
  assert.doesNotMatch(workflow, /ECONNREFUSED.*missing|missing.*ECONNREFUSED/)
  assert.doesNotMatch(workflow, /expiredRejectedStatus/)
  assert.doesNotMatch(workflow, /ECONNREFUSED|ENOTFOUND|EHOSTUNREACH|ETIMEDOUT/)
})

test('Compose scopes worker credentials away from the browser runner and proxy', async (t) => {
  const env = {
    PATH: process.env.PATH,
    SystemRoot: process.env.SystemRoot,
    HOME: tmpdir(),
    TMP: tmpdir(),
    TEMP: tmpdir(),
    SUPABASE_URL: 'https://supabase.example.test',
    APPLICATION_AUTOMATION_SITES_JSON: '[]',
  }
  const version = spawnSync('docker', ['compose', 'version'], { encoding: 'utf8', windowsHide: true, env })
  if (version.status !== 0) {
    if (process.env.CAREERTRACK_REQUIRE_COMPOSE_ISOLATION === '1') {
      throw new Error('Docker Compose is required for container isolation verification.')
    }
    t.skip('Docker Compose is unavailable; Compose isolation assertions were not run.')
    return
  }

  const secretDirectory = await mkdtemp(join(tmpdir(), 'careertrack-compose-secrets-'))
  t.after(() => rm(secretDirectory, { recursive: true, force: true }))
  const secretNames = [
    'supabase_service_role_key',
    'application_task_signing_private.pem',
    'application_task_verify_public.pem',
    'trusted-worker.crt',
    'trusted-worker.key',
    'browser-runner.crt',
    'browser-runner.key',
    'internal-ca.crt',
  ]
  await Promise.all(secretNames.map((name) => writeFile(join(secretDirectory, name), 'test-only placeholder')))
  const composeEnv = join(secretDirectory, 'compose.env')
  await writeFile(composeEnv, [
    `CAREERTRACK_SECRET_DIR=${secretDirectory}`,
    `SUPABASE_URL=${env.SUPABASE_URL}`,
    'APPLICATION_AUTOMATION_SITES_JSON=[]',
  ].join('\n'))

  const result = spawnSync('docker', [
    'compose',
    '--env-file', composeEnv,
    '--file', 'deploy/docker-compose.yml',
    'config',
    '--format', 'json',
  ], {
    cwd: process.cwd(),
    encoding: 'utf8',
    windowsHide: true,
    env,
  })
  assert.equal(result.status, 0, result.stderr || result.stdout)
  const configuration = JSON.parse(result.stdout) as {
    services: Record<string, {
      secrets?: Array<{ source: string }>
      environment?: Record<string, string>
      ports?: unknown[]
      read_only?: boolean
      cap_drop?: string[]
      security_opt?: string[]
      networks?: Record<string, { ipv4_address?: string }>
    }>
    networks: Record<string, { internal?: boolean; enable_ipv6?: boolean }>
  }

  const secretSources = (name: string) => new Set(
    (configuration.services[name].secrets || []).map(({ source }) => source),
  )
  assert.deepEqual(secretSources('trusted-worker'), new Set([
    'supabase_service_role_key',
    'application_task_signing_private_key',
    'trusted_worker_tls_cert',
    'trusted_worker_tls_key',
    'internal_ca_cert',
  ]))
  assert.deepEqual(secretSources('browser-runner'), new Set([
    'application_task_verify_public_key',
    'browser_runner_tls_cert',
    'browser_runner_tls_key',
    'internal_ca_cert',
  ]))
  assert.deepEqual(secretSources('egress-proxy'), new Set())
  for (const serviceName of ['browser-runner', 'egress-proxy']) {
    const service = configuration.services[serviceName]
    assert.equal(service.ports, undefined)
    assert.equal(service.read_only, true)
    assert.deepEqual(service.cap_drop, ['ALL'])
    assert.ok(service.security_opt?.includes('no-new-privileges:true'))
  }
  assert.equal(configuration.services['browser-runner'].environment?.SUPABASE_SERVICE_ROLE_KEY, undefined)
  assert.equal(configuration.services['browser-runner'].environment?.GOOGLE_REFRESH_TOKEN, undefined)
  assert.equal(configuration.networks.worker_runner_control.internal, true)
  assert.equal(configuration.networks.runner_proxy.internal, true)
  assert.equal(configuration.networks.worker_runner_control.enable_ipv6, false)
  assert.equal(configuration.networks.runner_proxy.enable_ipv6, false)
})
