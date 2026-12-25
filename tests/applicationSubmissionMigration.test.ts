import assert from 'node:assert/strict'
import {
  cp,
  mkdtemp,
  mkdir,
  readFile,
  readdir,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import {
  BASE_MIGRATION,
  LEGACY_ALIAS,
  LEGACY_MIGRATION,
  cleanupSupabaseWorkspace,
  prepareSupabaseWorkspace,
  stageSupabaseMigrations,
} from '../scripts/supabase-ci-workspace.mjs'

const repositoryRoot = fileURLToPath(new URL('../', import.meta.url))

function assertIsolatedMigrationWorkflow(workflow) {
  const stepNames = [
    'Prepare an isolated Supabase workspace without migrations',
    'Start a fresh Supabase stack before staging migrations',
    'Stage the full migration chain in the isolated workspace',
    'Apply migrations through the Supabase CLI',
    'Verify the Supabase migration history and base schema',
  ]
  const stepIndexes = stepNames.map((name) =>
    workflow.indexOf(`- name: ${name}`),
  )
  assert.ok(stepIndexes.every((index) => index >= 0), 'CI must implement every isolated bootstrap step.')
  assert.ok(
    stepIndexes.every((index, position) =>
      position === 0 || index > stepIndexes[position - 1]),
    'CI must start the empty project before staging and applying migrations.',
  )
  assert.match(workflow, /node scripts\/supabase-ci-workspace\.mjs prepare/)
  assert.match(workflow, /supabase --workdir "\$CAREERTRACK_SUPABASE_WORKDIR" start/)
  assert.match(workflow, /node scripts\/supabase-ci-workspace\.mjs stage/)
  assert.match(
    workflow,
    /supabase --workdir "\$CAREERTRACK_SUPABASE_WORKDIR" migration up --local/,
  )
  assert.doesNotMatch(workflow, /migration up --local[^\n]*(\|\||continue-on-error)/)
  assert.doesNotMatch(workflow, /trap restore_migrations EXIT/)
  assert.match(workflow, /expected-migration-versions\.txt/)
  assert.match(workflow, /to_regclass\('public\.profiles'\)/)
  assert.match(workflow, /trg_resume_versions_updated_at/)
  assert.match(
    workflow,
    /- name: Stop and remove the isolated Supabase workspace\s+if: always\(\)/,
  )
  assert.doesNotMatch(workflow, /continue-on-error:\s*true/)
}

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

test('CI isolates Supabase startup and applies migrations through the CLI in legacy-first order', async () => {
  const workflow = await readFile(
    join(repositoryRoot, '.github/workflows/security-verification.yml'),
    'utf8',
  )
  assertIsolatedMigrationWorkflow(workflow)

  const previouslyFailingWorkflow = `
      - name: Start fresh local Supabase stack with compatibility-ordered migrations
        run: |
          trap restore_migrations EXIT
          supabase start
      - name: Apply migrations with psql
        run: psql "$CAREERTRACK_TEST_DATABASE_URL" -f supabase/schema.sql
  `
  assert.throws(
    () => assertIsolatedMigrationWorkflow(previouslyFailingWorkflow),
    'The pre-fix startup implementation must fail the regression guard.',
  )
})

test('isolated migration staging preserves source files and creates the exact CLI order', async () => {
  const testRoot = await mkdtemp(join(tmpdir(), 'careertrack-supabase-workspace-test-'))
  const runnerTemp = join(testRoot, 'runner-temp')
  const sourceMigrationDir = join(repositoryRoot, 'supabase', 'migrations')
  const sourceNames = (await readdir(sourceMigrationDir)).sort()
  const sourceContents = new Map(
    await Promise.all(sourceNames.map(async (name) => [
      name,
      await readFile(join(sourceMigrationDir, name)),
    ])),
  )
  let workdir
  try {
    workdir = await prepareSupabaseWorkspace({ root: repositoryRoot, runnerTemp })
    await assert.rejects(
      readdir(join(workdir, 'supabase', 'migrations')),
      { code: 'ENOENT' },
      'Supabase startup must not see source migrations.',
    )

    const staged = await stageSupabaseMigrations({
      root: repositoryRoot,
      runnerTemp,
      workdir,
    })
    const expectedNames = [
      BASE_MIGRATION,
      LEGACY_ALIAS,
      ...sourceNames.filter((name) => name !== LEGACY_MIGRATION),
    ].sort((left, right) => Buffer.compare(Buffer.from(left), Buffer.from(right)))
    assert.deepEqual(staged.filenames, expectedNames)
    assert.equal(staged.filenames.length, sourceNames.length + 1)
    assert.deepEqual(staged.versions, expectedNames.map((name) => name.match(/^\d+/)[0]))
    assert.deepEqual(staged.filenames.slice(0, 2), [BASE_MIGRATION, LEGACY_ALIAS])

    const stagedDir = join(workdir, 'supabase', 'migrations')
    assert.deepEqual((await readdir(stagedDir)).sort(), [...expectedNames].sort())
    assert.deepEqual(
      await readFile(join(stagedDir, BASE_MIGRATION)),
      await readFile(join(repositoryRoot, 'supabase', 'schema.sql')),
    )
    assert.deepEqual(
      await readFile(join(stagedDir, LEGACY_ALIAS)),
      sourceContents.get(LEGACY_MIGRATION),
    )
    for (const name of sourceNames) {
      const stagedName = name === LEGACY_MIGRATION ? LEGACY_ALIAS : name
      assert.deepEqual(
        await readFile(join(stagedDir, stagedName)),
        sourceContents.get(name),
        `${name} must be represented exactly once without changing its SQL.`,
      )
    }

    const baseSql = await readFile(join(stagedDir, BASE_MIGRATION), 'utf8')
    const legacySql = await readFile(join(stagedDir, LEGACY_ALIAS), 'utf8')
    const migration001 = await readFile(
      join(stagedDir, '20261224000100_careertrack_upgrade.sql'),
      'utf8',
    )
    assert.match(baseSql, /create\s+table\s+if\s+not\s+exists\s+public\.profiles\s*\(/i)
    assert.match(legacySql, /alter\s+table\s+public\.profiles\b/i)
    assert.match(migration001, /alter\s+table\s+public\.profiles\b/i)
    assert.ok(
      staged.filenames.indexOf(BASE_MIGRATION)
        < staged.filenames.indexOf(LEGACY_ALIAS)
        && staged.filenames.indexOf(LEGACY_ALIAS)
          < staged.filenames.indexOf('20261224000100_careertrack_upgrade.sql'),
      'The profiles table must be created before both dependent migrations.',
    )

    const repeatedStage = await stageSupabaseMigrations({
      root: repositoryRoot,
      runnerTemp,
      workdir,
    })
    assert.deepEqual(repeatedStage.filenames, expectedNames)
    assert.deepEqual((await readdir(join(workdir, 'supabase'))).sort(), [
      'config.toml',
      'functions',
      'migrations',
      'schema.sql',
    ])

    const fixtureRoot = join(testRoot, 'future-migration-fixture')
    await mkdir(fixtureRoot)
    await cp(join(repositoryRoot, 'supabase'), join(fixtureRoot, 'supabase'), {
      recursive: true,
    })
    const futureMigration = '20270101000000_future_compatibility.sql'
    await writeFile(
      join(fixtureRoot, 'supabase', 'migrations', futureMigration),
      'select 1;\n',
    )
    const futureWorkdir = await prepareSupabaseWorkspace({
      root: fixtureRoot,
      runnerTemp,
    })
    const futureStaged = await stageSupabaseMigrations({
      root: fixtureRoot,
      runnerTemp,
      workdir: futureWorkdir,
    })
    assert.equal(futureStaged.filenames.at(-1), futureMigration)
    await cleanupSupabaseWorkspace(futureWorkdir, {
      runnerTemp,
      stop: async () => {},
    })
  } finally {
    if (workdir) {
      await cleanupSupabaseWorkspace(workdir, {
        runnerTemp,
        stop: async () => {},
      })
    }
    for (const name of sourceNames) {
      assert.deepEqual(
        await readFile(join(sourceMigrationDir, name)),
        sourceContents.get(name),
        `Source migration ${name} must remain unchanged.`,
      )
    }
    await rm(testRoot, { recursive: true, force: true })
  }
})

test('workspace setup and cleanup remove isolated files after failure', async () => {
  const testRoot = await mkdtemp(join(tmpdir(), 'careertrack-supabase-cleanup-test-'))
  const runnerTemp = join(testRoot, 'runner-temp')
  const brokenRoot = join(testRoot, 'missing-supabase-project')
  await mkdir(brokenRoot)
  try {
    await assert.rejects(
      prepareSupabaseWorkspace({ root: brokenRoot, runnerTemp }),
    )
    assert.deepEqual(await readdir(runnerTemp), [])

    const stagingFailureWorkdir = await prepareSupabaseWorkspace({
      root: repositoryRoot,
      runnerTemp,
    })
    await assert.rejects(
      stageSupabaseMigrations({
        root: brokenRoot,
        runnerTemp,
        workdir: stagingFailureWorkdir,
      }),
    )
    assert.deepEqual(await readdir(stagingFailureWorkdir), ['supabase'])
    await cleanupSupabaseWorkspace(stagingFailureWorkdir, {
      runnerTemp,
      stop: async () => {},
    })

    const workdir = await prepareSupabaseWorkspace({
      root: repositoryRoot,
      runnerTemp,
    })
    await assert.rejects(
      cleanupSupabaseWorkspace(workdir, {
        runnerTemp,
        stop: async () => {
          throw new Error('simulated Supabase stop failure')
        },
      }),
      /simulated Supabase stop failure/,
    )
    await assert.rejects(stat(workdir), { code: 'ENOENT' })
  } finally {
    await rm(testRoot, { recursive: true, force: true })
  }
})
