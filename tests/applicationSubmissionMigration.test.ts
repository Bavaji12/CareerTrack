import assert from 'node:assert/strict'
import { readdir, readFile } from 'node:fs/promises'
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

test('CI applies the base schema and migration chain in explicit legacy-first order', async () => {
  const root = new URL('../', import.meta.url)
  const workflow = await readFile(
    new URL('.github/workflows/security-verification.yml', root),
    'utf8',
  )
  const stepStart = workflow.indexOf('- name: Apply complete migration chain in compatibility order')
  assert.notEqual(stepStart, -1, 'CI must have a dedicated ordered migration step.')
  const nextStep = workflow.indexOf('\n      - name:', stepStart)
  const migrationStep = workflow.slice(stepStart, nextStep === -1 ? undefined : nextStep)
  assert.match(migrationStep, /psql .*--file supabase\/schema\.sql/)
  assert.doesNotMatch(migrationStep, /supabase db reset/)

  const migrations = [
    '20261224_careertrack_upgrade.sql',
    '20261224000100_careertrack_upgrade.sql',
    '20261224000200_agent_campaigns.sql',
    '20261224000300_external_integrations.sql',
    '20261224000400_application_execution.sql',
    '20261224000500_scheduled_discovery_reliability.sql',
    '20261224000600_application_execution_replay_protection.sql',
    '20261224000700_gmail_review_and_function_hardening.sql',
    '20261224000800_application_submission_evidence.sql',
    '20261224000900_application_submission_attestation.sql',
  ]
  const migrationDirectory = new URL('supabase/migrations/', root)
  const actualMigrationFiles = (await readdir(migrationDirectory))
    .filter((fileName) => fileName.endsWith('.sql'))
    .sort()
  assert.deepEqual(
    [...migrations].sort(),
    actualMigrationFiles,
    'CI must apply every SQL migration exactly once.',
  )

  assert.match(migrationStep, /set -euo pipefail/)
  assert.match(migrationStep, /for migration in \\/)
  assert.match(
    migrationStep,
    /psql "\$database_url" --no-psqlrc --set=ON_ERROR_STOP=1 --file "\$migration"/,
  )
  let previousIndex = migrationStep.indexOf('supabase/schema.sql')
  for (const migration of migrations) {
    const migrationPath = `supabase/migrations/${migration}`
    const occurrences = migrationStep.split(migrationPath).length - 1
    assert.equal(occurrences, 1, `${migration} must be listed exactly once.`)
    const currentIndex = migrationStep.indexOf(migrationPath)
    assert.ok(currentIndex > previousIndex, `${migration} must follow the preceding schema migration.`)
    previousIndex = currentIndex
  }
})
