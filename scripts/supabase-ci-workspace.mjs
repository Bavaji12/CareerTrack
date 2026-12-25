import { spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import {
  appendFile,
  cp,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rename,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import {
  basename,
  dirname,
  isAbsolute,
  join,
  relative,
  resolve,
  sep,
} from 'node:path'
import { fileURLToPath } from 'node:url'

export const BASE_MIGRATION = '00000000000000_disposable_test_base.sql'
export const LEGACY_MIGRATION = '20261224_careertrack_upgrade.sql'
export const LEGACY_ALIAS = '20261223000000_careertrack_legacy.sql'

const REQUIRED_TIMESTAMPED_MIGRATIONS = [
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

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const workspacePrefix = 'careertrack-supabase-ci-'

function compareNamesByUtf8(left, right) {
  return Buffer.compare(Buffer.from(left), Buffer.from(right))
}

function migrationVersion(filename) {
  const match = /^(\d+)_.+\.sql$/.exec(filename)
  if (!match) {
    throw new Error(`Invalid Supabase migration filename: ${filename}`)
  }
  return match[1]
}

function validateWorkspacePath(workdir, runnerTemp) {
  const tempRoot = resolve(runnerTemp)
  const absoluteWorkdir = resolve(workdir)
  const relativeWorkdir = relative(tempRoot, absoluteWorkdir)
  if (
    !relativeWorkdir
    || relativeWorkdir === '..'
    || relativeWorkdir.startsWith(`..${sep}`)
    || isAbsolute(relativeWorkdir)
    || !basename(absoluteWorkdir).startsWith(workspacePrefix)
  ) {
    throw new Error('Refusing to operate outside the dedicated Supabase CI workspace.')
  }
  return absoluteWorkdir
}

export async function prepareSupabaseWorkspace({
  root = repositoryRoot,
  runnerTemp = process.env.RUNNER_TEMP ?? tmpdir(),
} = {}) {
  const sourceSupabase = resolve(root, 'supabase')
  await mkdir(runnerTemp, { recursive: true })
  const workdir = await mkdtemp(join(resolve(runnerTemp), workspacePrefix))

  try {
    await cp(sourceSupabase, join(workdir, 'supabase'), {
      recursive: true,
      filter(source) {
        const pathFromSupabase = relative(sourceSupabase, source)
        if (!pathFromSupabase) return true
        const firstSegment = pathFromSupabase.split(sep)[0]
        return firstSegment !== 'migrations' && firstSegment !== '.temp'
      },
    })
    await stat(join(workdir, 'supabase', 'config.toml'))
    await stat(join(workdir, 'supabase', 'schema.sql'))
    return workdir
  } catch (error) {
    await rm(workdir, { recursive: true, force: true })
    throw error
  }
}

export async function stageSupabaseMigrations({
  root = repositoryRoot,
  workdir,
  runnerTemp = process.env.RUNNER_TEMP ?? tmpdir(),
} = {}) {
  const safeWorkdir = validateWorkspacePath(workdir, runnerTemp)
  const sourceDir = join(resolve(root, 'supabase', 'migrations'))
  const targetDir = join(safeWorkdir, 'supabase', 'migrations')
  const stagingDir = join(safeWorkdir, `migration-staging-${randomUUID()}`)
  const expectedPath = join(safeWorkdir, 'expected-migration-versions.txt')

  try {
    const sourceEntries = await readdir(sourceDir, { withFileTypes: true })
    if (sourceEntries.some((entry) => !entry.isFile() || !entry.name.endsWith('.sql'))) {
      throw new Error('The source migration directory contains a non-SQL entry.')
    }
    const sourceNames = sourceEntries
      .map((entry) => entry.name)
      .sort(compareNamesByUtf8)
    if (sourceNames.filter((name) => name === LEGACY_MIGRATION).length !== 1) {
      throw new Error('Expected exactly one legacy migration to alias in the disposable project.')
    }
    for (const name of sourceNames) {
      if (name !== LEGACY_MIGRATION && !/^\d{14}_.+\.sql$/.test(name)) {
        throw new Error(`Expected a 14-digit timestamped migration filename: ${name}`)
      }
    }
    for (const migration of REQUIRED_TIMESTAMPED_MIGRATIONS) {
      if (!sourceNames.includes(migration)) {
        throw new Error(`Required migration is missing: ${migration}`)
      }
    }

    const schemaSql = await readFile(join(resolve(root, 'supabase'), 'schema.sql'), 'utf8')
    const legacySql = await readFile(join(sourceDir, LEGACY_MIGRATION), 'utf8')
    if (!/create\s+table\s+if\s+not\s+exists\s+public\.profiles\s*\(/i.test(schemaSql)) {
      throw new Error('The disposable base schema does not create public.profiles.')
    }
    if (!/alter\s+table\s+public\.profiles\b/i.test(legacySql)) {
      throw new Error('The legacy migration is not recognized as depending on public.profiles.')
    }

    const stagedNames = [
      BASE_MIGRATION,
      LEGACY_ALIAS,
      ...sourceNames.filter((name) => name !== LEGACY_MIGRATION),
    ].sort(compareNamesByUtf8)
    if (stagedNames[0] !== BASE_MIGRATION || stagedNames[1] !== LEGACY_ALIAS) {
      throw new Error('Base schema and legacy alias do not sort ahead of timestamped migrations.')
    }
    let previousVersion = ''
    const versions = stagedNames.map((name) => migrationVersion(name))
    for (const version of versions) {
      if (version <= previousVersion) {
        throw new Error(`Migration versions are not unique and ordered: ${version}`)
      }
      previousVersion = version
    }
    const currentMigrationIndexes = REQUIRED_TIMESTAMPED_MIGRATIONS.map((name) =>
      stagedNames.indexOf(name),
    )
    if (
      currentMigrationIndexes.some((index) => index < 0)
      || currentMigrationIndexes.some((index, position) =>
        position > 0 && index <= currentMigrationIndexes[position - 1])
    ) {
      throw new Error('Timestamped migrations 001–009 are not in strict chronological order.')
    }

    await mkdir(stagingDir)
    await writeFile(join(stagingDir, BASE_MIGRATION), schemaSql)
    await writeFile(join(stagingDir, LEGACY_ALIAS), legacySql)
    for (const name of sourceNames) {
      if (name !== LEGACY_MIGRATION) {
        await cp(join(sourceDir, name), join(stagingDir, name))
      }
    }

    let currentNames = []
    try {
      currentNames = await readdir(targetDir)
    } catch (error) {
      if (error.code !== 'ENOENT') throw error
    }
    if (currentNames.length > 0) {
      const sortedCurrentNames = currentNames.sort(compareNamesByUtf8)
      if (JSON.stringify(sortedCurrentNames) !== JSON.stringify(stagedNames)) {
        throw new Error('The isolated migration directory is partial or differs from the expected chain.')
      }
      for (const name of stagedNames) {
        const [existing, expected] = await Promise.all([
          readFile(join(targetDir, name)),
          readFile(join(stagingDir, name)),
        ])
        if (!existing.equals(expected)) {
          throw new Error(`The isolated migration content changed during retry: ${name}`)
        }
      }
    } else {
      await rm(targetDir, { recursive: true, force: true })
      await rename(stagingDir, targetDir)
    }

    await rm(stagingDir, { recursive: true, force: true })
    await writeFile(expectedPath, `${versions.join('\n')}\n`)
    return { workdir: safeWorkdir, filenames: stagedNames, versions }
  } catch (error) {
    await rm(stagingDir, { recursive: true, force: true })
    throw error
  }
}

function stopSupabase(workdir) {
  const result = spawnSync(
    'supabase',
    ['--workdir', workdir, 'stop', '--no-backup'],
    { stdio: 'inherit' },
  )
  if (result.error) throw result.error
  if (result.status !== 0) {
    throw new Error(`Supabase stop exited with status ${result.status ?? 'unknown'}.`)
  }
}

export async function cleanupSupabaseWorkspace(
  workdir,
  {
    runnerTemp = process.env.RUNNER_TEMP ?? tmpdir(),
    stop = stopSupabase,
  } = {},
) {
  const safeWorkdir = validateWorkspacePath(workdir, runnerTemp)
  let exists = true
  try {
    await stat(safeWorkdir)
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
    exists = false
  }
  if (!exists) return

  let stopError
  try {
    await stop(safeWorkdir)
  } catch (error) {
    stopError = error
  }

  try {
    await rm(safeWorkdir, { recursive: true, force: true })
  } catch (error) {
    if (stopError) {
      throw new AggregateError([stopError, error], 'Supabase cleanup failed.')
    }
    throw error
  }
  if (stopError) throw stopError
}

async function main() {
  const action = process.argv[2]
  const runnerTemp = process.env.RUNNER_TEMP ?? tmpdir()
  if (action === 'prepare') {
    const workdir = await prepareSupabaseWorkspace({ runnerTemp })
    try {
      if (!process.env.GITHUB_ENV) {
        throw new Error('GITHUB_ENV is required to persist the isolated Supabase workspace path.')
      }
      await appendFile(
        process.env.GITHUB_ENV,
        `CAREERTRACK_SUPABASE_WORKDIR=${workdir}\n`,
      )
      console.log('Prepared an isolated Supabase project with migrations withheld.')
    } catch (error) {
      await cleanupSupabaseWorkspace(workdir, {
        runnerTemp,
        stop: async () => {},
      })
      throw error
    }
    return
  }
  if (action === 'stage') {
    const result = await stageSupabaseMigrations({
      workdir: process.env.CAREERTRACK_SUPABASE_WORKDIR,
      runnerTemp,
    })
    console.log(`Staged ${result.filenames.length} migrations in CLI version order.`)
    return
  }
  if (action === 'cleanup') {
    const workdir = process.env.CAREERTRACK_SUPABASE_WORKDIR
    if (workdir) await cleanupSupabaseWorkspace(workdir, { runnerTemp })
    return
  }
  throw new Error('Expected one of: prepare, stage, cleanup.')
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error)
    process.exitCode = 1
  })
}
