import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'

test('migration 009 replaces reference-only checks with separate trusted and manual evidence paths', async () => {
  const root = new URL('../', import.meta.url)
  const migration007 = await readFile(
    new URL('supabase/migrations/20261224000700_gmail_review_and_function_hardening.sql', root),
    'utf8',
  )
  const migration008 = await readFile(
    new URL('supabase/migrations/20261224000800_application_submission_evidence.sql', root),
    'utf8',
  )
  const migration009 = await readFile(
    new URL('supabase/migrations/20261224000900_application_submission_attestation.sql', root),
    'utf8',
  )

  assert.equal(migration007.includes('require_application_submission_evidence'), false)
  assert.equal(migration007.includes('trg_require_application_submission_evidence'), false)
  assert.match(migration008, /create trigger trg_require_application_submission_evidence/)
  assert.match(migration008, /before insert or update of current_status, application_id/)
  assert.match(migration008, /placeholder/)
  assert.doesNotMatch(migration008, /insert into public\.applications/i)
  assert.doesNotMatch(migration008, /update public\.applications/i)
  assert.match(migration009, /create table if not exists public\.application_submission_attestations/)
  assert.match(migration009, /create table if not exists public\.manual_application_confirmations/)
  assert.match(migration009, /task\.last_worker_id = attestation\.worker_id/)
  assert.match(migration009, /task\.last_execution_attempt = attestation\.attempt/)
  assert.match(migration009, /execution_result ->> 'confirmationVerified' = 'true'/)
  assert.match(migration009, /if tg_op = 'UPDATE'\s+and pg_catalog\.lower\(pg_catalog\.btrim\(coalesce\(old\.current_status, ''\)\)\)\s+=\s+pg_catalog\.lower\(pg_catalog\.btrim\(coalesce\(new\.current_status, ''\)\)\)/)
  assert.match(migration009, /record_manual_application_confirmation/)
  assert.match(migration009, /a reference string is not proof/i)
  assert.match(migration009, /drop function public\.finish_application_execution_task/)
})
