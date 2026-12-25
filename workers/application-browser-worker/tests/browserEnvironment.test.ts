import assert from 'node:assert/strict'
import test from 'node:test'
import { createBrowserEnvironment } from '../src/browserEnvironment.ts'

test('does not pass backend credentials, proxy settings, or Node options to Chromium', () => {
  const environment = createBrowserEnvironment({
    PATH: '/usr/bin',
    HOME: '/home/worker',
    SUPABASE_SERVICE_ROLE_KEY: 'must-not-leak',
    SUPABASE_SERVICE_ROLE_KEY_FILE: '/run/secrets/service-role',
    APPLICATION_TASK_SIGNING_PRIVATE_KEY_FILE: '/run/secrets/task-private',
    GOOGLE_REFRESH_TOKEN: 'must-not-leak',
    BROWSER_SUBMISSION_TOKEN: 'must-not-leak',
    GOOGLE_CLIENT_SECRET: 'must-not-leak',
    SUPABASE_URL: 'https://project.supabase.co',
    HTTPS_PROXY: 'https://proxy.example',
    NODE_OPTIONS: '--require attacker.js',
  }, '/tmp/task')

  assert.equal(environment.PATH, '/usr/bin')
  assert.equal(environment.TMPDIR, '/tmp/task')
  assert.equal(environment.SUPABASE_SERVICE_ROLE_KEY, undefined)
  assert.equal(environment.SUPABASE_SERVICE_ROLE_KEY_FILE, undefined)
  assert.equal(environment.APPLICATION_TASK_SIGNING_PRIVATE_KEY_FILE, undefined)
  assert.equal(environment.GOOGLE_REFRESH_TOKEN, undefined)
  assert.equal(environment.BROWSER_SUBMISSION_TOKEN, undefined)
  assert.equal(environment.GOOGLE_CLIENT_SECRET, undefined)
  assert.equal(environment.SUPABASE_URL, undefined)
  assert.equal(environment.HTTPS_PROXY, undefined)
  assert.equal(environment.NODE_OPTIONS, undefined)
})
