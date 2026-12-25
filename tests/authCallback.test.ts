import assert from 'node:assert/strict'
import test from 'node:test'
import {
  evaluateEmailConfirmation,
  hasSupabaseAuthCallbackPayload,
  hasPasswordRecoveryCallbackPayload,
} from '../src/lib/authCallback.ts'

test('email confirmation callbacks require a real Supabase auth payload', () => {
  const query = new URLSearchParams('confirmed=1')
  const hash = new URLSearchParams()
  assert.equal(hasSupabaseAuthCallbackPayload(query, hash), false)
  assert.equal(evaluateEmailConfirmation(
    query,
    hash,
    { email_confirmed_at: new Date().toISOString() },
  ).verified, false)
})

test('email confirmation callbacks require both auth payload and confirmed user state', () => {
  const query = new URLSearchParams('code=valid-style-code')
  const hash = new URLSearchParams()
  assert.equal(hasSupabaseAuthCallbackPayload(query, hash), true)
  assert.equal(evaluateEmailConfirmation(query, hash, null).verified, false)
  assert.equal(evaluateEmailConfirmation(query, hash, {
    email_confirmed_at: new Date().toISOString(),
  }).verified, true)
})

test('password recovery accepts only recovery callback formats', () => {
  assert.equal(
    hasPasswordRecoveryCallbackPayload(
      new URLSearchParams('code=opaque&type=recovery'),
      new URLSearchParams(),
    ),
    true,
  )
  assert.equal(
    hasPasswordRecoveryCallbackPayload(
      new URLSearchParams('code=opaque&type=signup'),
      new URLSearchParams(),
    ),
    false,
  )
  assert.equal(
    hasPasswordRecoveryCallbackPayload(
      new URLSearchParams('token_hash=opaque&type=recovery'),
      new URLSearchParams(),
    ),
    true,
  )
  assert.equal(
    hasPasswordRecoveryCallbackPayload(
      new URLSearchParams('token_hash=opaque&type=signup'),
      new URLSearchParams(),
    ),
    false,
  )
  assert.equal(
    hasPasswordRecoveryCallbackPayload(
      new URLSearchParams(),
      new URLSearchParams('access_token=opaque&type=recovery'),
    ),
    true,
  )
  assert.equal(
    hasPasswordRecoveryCallbackPayload(
      new URLSearchParams(),
      new URLSearchParams('access_token=opaque&type=signup'),
    ),
    false,
  )
  assert.equal(
    hasPasswordRecoveryCallbackPayload(new URLSearchParams(), new URLSearchParams()),
    false,
  )
})
