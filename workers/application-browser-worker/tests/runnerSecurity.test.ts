import assert from 'node:assert/strict'
import test from 'node:test'
import {
  assertRunnerEnvironmentIsIsolated,
  authorizeMutualTlsPeer,
  claimBrowserRunnerExecution,
} from '../src/runnerSecurity.ts'

test('browser runner accepts only scoped runner configuration', () => {
  assert.doesNotThrow(() => assertRunnerEnvironmentIsIsolated({
    APPLICATION_AUTOMATION_SITES_JSON: '[]',
    APPLICATION_TASK_VERIFY_PUBLIC_KEY_FILE: '/run/secrets/task-verify-public.pem',
    BROWSER_RUNNER_TLS_CERT_FILE: '/run/secrets/browser-runner.pem',
    BROWSER_EGRESS_PROXY_URL: 'http://egress-proxy:3128',
  }))
})

test('browser runner refuses service-role, OAuth, task-signing, and backend credentials', () => {
  for (const key of [
    'SUPABASE_SERVICE_ROLE_KEY',
    'SUPABASE_SERVICE_ROLE_KEY_FILE',
    'GOOGLE_REFRESH_TOKEN',
    'GOOGLE_CLIENT_SECRET',
    'OAUTH_TOKEN_ENCRYPTION_KEY',
    'APPLICATION_TASK_SIGNING_PRIVATE_KEY_FILE',
    'SUPABASE_URL',
  ]) {
    assert.throws(
      () => assertRunnerEnvironmentIsIsolated({ [key]: 'must-not-be-present' }),
      new RegExp(key),
    )
  }
})

test('only one verified task can claim the browser runner at a time', () => {
  const state = { inProgress: false }
  assert.equal(claimBrowserRunnerExecution(state), true)
  assert.equal(claimBrowserRunnerExecution(state), false)
  state.inProgress = false
  assert.equal(claimBrowserRunnerExecution(state), true)
})

test('mutual TLS accepts only a valid, unexpired certificate with the exact worker identity', () => {
  const now = Date.parse('2026-01-01T00:00:00.000Z')
  const valid = {
    subject: { CN: 'trusted-worker' },
    valid_from: '2025-12-31T00:00:00.000Z',
    valid_to: '2026-12-31T00:00:00.000Z',
  }
  assert.equal(authorizeMutualTlsPeer(true, valid, 'trusted-worker', now), true)
  assert.equal(authorizeMutualTlsPeer(false, valid, 'trusted-worker', now), false)
  assert.equal(authorizeMutualTlsPeer(true, {}, 'trusted-worker', now), false)
  assert.equal(authorizeMutualTlsPeer(true, { ...valid, subject: { CN: 'other-worker' } }, 'trusted-worker', now), false)
  assert.equal(authorizeMutualTlsPeer(true, {
    ...valid,
    valid_to: '2025-12-31T00:00:00.000Z',
  }, 'trusted-worker', now), false)
  assert.equal(authorizeMutualTlsPeer(true, {
    ...valid,
    valid_from: '2026-02-01T00:00:00.000Z',
  }, 'trusted-worker', now), false)
})
