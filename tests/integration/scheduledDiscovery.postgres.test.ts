import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import test from 'node:test'
import { randomUUID } from 'node:crypto'

const databaseUrl = process.env.CAREERTRACK_TEST_DATABASE_URL
const allowLocalTestDatabase = process.env.CAREERTRACK_ALLOW_LOCAL_POSTGRES_INTEGRATION === '1'
const requirePostgresIntegration = process.env.CAREERTRACK_REQUIRE_POSTGRES_INTEGRATION === '1'

function runPsql(sql: string) {
  return spawnSync(
    'psql',
    ['--no-psqlrc', '--quiet', '--tuples-only', '--no-align', '--set=ON_ERROR_STOP=1', '--dbname', databaseUrl!, '--command', sql],
    { encoding: 'utf8', windowsHide: true },
  )
}

function runPsqlAsync(sql: string): Promise<{ status: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(
      'psql',
      ['--no-psqlrc', '--quiet', '--tuples-only', '--no-align', '--set=ON_ERROR_STOP=1', '--dbname', databaseUrl!, '--command', sql],
      { windowsHide: true },
    )
    let stdout = ''
    let stderr = ''
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => { stdout += chunk })
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => { stderr += chunk })
    child.on('error', reject)
    child.on('close', (status) => resolve({ status, stdout, stderr }))
  })
}

function execute(sql: string): string {
  const result = runPsql(sql)
  if (result.error) throw result.error
  if (result.status !== 0) {
    throw new Error(`psql failed with exit code ${result.status}: ${result.stderr.trim()}`)
  }
  return result.stdout.trim()
}

function expectSqlFailure(sql: string, message: string) {
  const result = runPsql(sql)
  if (result.error) throw result.error
  assert.notEqual(result.status, 0, 'Expected PostgreSQL statement to fail.')
  assert.match(result.stderr, new RegExp(message))
}

function serviceRole(sql: string) {
  return `SET ROLE service_role; SET request.jwt.claim.role = 'service_role'; ${sql}`
}

function acquireClaim(userId: string, claimId: string): boolean {
  return execute(serviceRole(
    `SELECT public.claim_scheduled_job_discovery('${userId}', '${claimId}', 180);`,
  )) === 't'
}

async function acquireClaimAsync(userId: string, claimId: string): Promise<boolean> {
  const result = await runPsqlAsync(serviceRole(
    `SELECT public.claim_scheduled_job_discovery('${userId}', '${claimId}', 180);`,
  ))
  if (result.status !== 0) throw new Error(`Concurrent psql failed: ${result.stderr.trim()}`)
  return result.stdout.trim() === 't'
}

function completeClaim(userId: string, claimId: string, completed: boolean): boolean {
  return execute(serviceRole(
    `SELECT public.complete_scheduled_job_discovery('${userId}', '${claimId}', ${completed});`,
  )) === 't'
}

function createCampaign(userId: string, claimId: string, jobIds: string[]) {
  const ids = jobIds.length ? `ARRAY[${jobIds.map((id) => `'${id}'::uuid`).join(',')}]` : "'{}'::uuid[]"
  return execute(serviceRole(`
    SELECT public.create_scheduled_campaign(
      '${userId}', '${claimId}', ${ids}, 5, 75, 'postgres integration test', ''
    );
  `))
}

test('scheduled discovery leases and campaign creation are atomic under PostgreSQL', async (t) => {
  if (!databaseUrl || !allowLocalTestDatabase) {
    if (requirePostgresIntegration) {
      throw new Error('Required PostgreSQL integration env vars are missing; refusing to skip in required mode.')
    }
    t.skip('Set the explicit local PostgreSQL integration opt-in and test database URL.')
    return
  }
  const parsedUrl = new URL(databaseUrl)
  assert.ok(['postgres:', 'postgresql:'].includes(parsedUrl.protocol), 'Database URL must use PostgreSQL.')
  assert.ok(['localhost', '127.0.0.1', '[::1]', '::1'].includes(parsedUrl.hostname), 'Database must be local.')
  assert.equal(parsedUrl.port || '5432', '54322', 'Use the default Supabase local database port.')
  assert.equal(parsedUrl.pathname, '/postgres', 'Use the Supabase local postgres database.')

  const psqlCheck = spawnSync('psql', ['--version'], { encoding: 'utf8', windowsHide: true })
  if (psqlCheck.error) {
    if ((psqlCheck.error as NodeJS.ErrnoException).code === 'ENOENT') {
      if (requirePostgresIntegration) throw new Error('psql is required for PostgreSQL integration in required mode.')
      t.skip('psql is not installed; PostgreSQL integration tests cannot run.')
      return
    }
    throw psqlCheck.error
  }

  const userId = randomUUID()
  const jobId = randomUUID()
  const claimIds = Array.from({ length: 6 }, () => randomUUID())
  const triggerName = `test_fail_scheduled_log_${userId.replaceAll('-', '')}`
  const functionName = `test_fail_scheduled_log_fn_${userId.replaceAll('-', '')}`

  assert.equal(execute(`
    SELECT to_regprocedure('public.claim_scheduled_job_discovery(uuid,uuid,integer)') IS NOT NULL
       AND to_regprocedure('public.complete_scheduled_job_discovery(uuid,uuid,boolean)') IS NOT NULL
       AND to_regprocedure('public.create_scheduled_campaign(uuid,uuid,uuid[],integer,integer,text,text)') IS NOT NULL;
  `), 't', 'Scheduled discovery migrations must already be present in the disposable database.')
  try {
    execute(`
      INSERT INTO auth.users (id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
      VALUES ('${userId}', 'authenticated', 'authenticated', '${userId}@integration.invalid', '', now(), now(), now());
      INSERT INTO public.job_preferences (
        user_id, enabled, schedule, search_frequency, daily_application_limit, match_threshold
      ) VALUES ('${userId}', true, 'Daily', 'Daily', 5, 75);
      INSERT INTO public.discovered_jobs (
        id, user_id, title, company, application_url, source_platform, external_job_id
      ) VALUES (
        '${jobId}', '${userId}', 'Integration Test Role', 'Integration Test Co',
        'https://jobs.example.test/apply', 'company_careers', '${jobId}'
      );
    `)

    const concurrentClaims = await Promise.all(
      claimIds.slice(0, 2).map((claimId) => acquireClaimAsync(userId, claimId)),
    )
    assert.equal(concurrentClaims.filter(Boolean).length, 1, 'Only one concurrent claimant may acquire the lease.')
    const activeClaimId = claimIds[concurrentClaims[0] ? 0 : 1]

    execute(`
      CREATE FUNCTION public.${functionName}() RETURNS trigger
      LANGUAGE plpgsql AS $$
      BEGIN
        RAISE EXCEPTION 'scheduled discovery rollback sentinel';
      END;
      $$;
      CREATE TRIGGER ${triggerName}
      BEFORE INSERT ON public.agent_execution_logs
      FOR EACH ROW
      WHEN (NEW.user_id = '${userId}'::uuid AND NEW.event = 'scheduled_campaign_started')
      EXECUTE FUNCTION public.${functionName}();
    `)
    expectSqlFailure(
      serviceRole(`SELECT public.create_scheduled_campaign(
        '${userId}', '${activeClaimId}', ARRAY['${jobId}'::uuid], 5, 75, 'rollback test', ''
      );`),
      'scheduled discovery rollback sentinel',
    )
    assert.equal(
      execute(`SELECT concat_ws('|',
        (SELECT count(*) FROM public.agent_campaigns WHERE user_id = '${userId}'),
        (SELECT count(*) FROM public.agent_tasks WHERE user_id = '${userId}'),
        (SELECT count(*) FROM public.agent_execution_logs WHERE user_id = '${userId}'),
        (SELECT count(*) FROM public.automation_runs WHERE user_id = '${userId}')
      );`),
      '0|0|0|0',
      'Campaign, tasks, audit logs, and run history must all roll back together.',
    )
    execute(`DROP TRIGGER ${triggerName} ON public.agent_execution_logs; DROP FUNCTION public.${functionName}();`)
    assert.equal(completeClaim(userId, activeClaimId, false), true, 'A failed write must release its claim.')

    const retryClaimId = claimIds[2]
    assert.equal(acquireClaim(userId, retryClaimId), true, 'A released failed claim must be retryable.')
    createCampaign(userId, retryClaimId, [jobId])

    execute(`
      UPDATE public.job_preferences
      SET last_scheduled_at = NULL,
          scheduled_claim_id = '${claimIds[3]}',
          scheduled_claim_expires_at = now() - interval '1 second'
      WHERE user_id = '${userId}';
    `)
    assert.equal(acquireClaim(userId, claimIds[4]), true, 'An expired lease must be recoverable.')
    assert.equal(completeClaim(userId, claimIds[3], true), false, 'A stale worker cannot complete a replaced lease.')
    assert.equal(completeClaim(userId, claimIds[4], false), true)

    execute(`UPDATE public.job_preferences SET last_scheduled_at = NULL WHERE user_id = '${userId}';`)
    assert.equal(acquireClaim(userId, claimIds[5]), true)
    expectSqlFailure(
      serviceRole(`SELECT public.create_scheduled_campaign(
        '${userId}', '${claimIds[5]}', ARRAY['${jobId}'::uuid, '${jobId}'::uuid], 5, 75, 'duplicate jobs', ''
      );`),
      'duplicate job ids',
    )
    assert.equal(completeClaim(userId, claimIds[5], false), true)

    execute(`UPDATE public.job_preferences SET last_scheduled_at = NULL WHERE user_id = '${userId}';`)
    const duplicateCampaignClaimId = randomUUID()
    assert.equal(acquireClaim(userId, duplicateCampaignClaimId), true)
    expectSqlFailure(
      serviceRole(`SELECT public.create_scheduled_campaign(
        '${userId}', '${duplicateCampaignClaimId}', ARRAY['${jobId}'::uuid], 5, 75, 'duplicate campaign', ''
      );`),
      'idx_agent_campaigns_one_active_per_user',
    )
    assert.equal(completeClaim(userId, duplicateCampaignClaimId, false), true)
    assert.equal(
      execute(`SELECT concat_ws('|',
        (SELECT count(*) FROM public.agent_campaigns WHERE user_id = '${userId}'),
        (SELECT count(*) FROM public.agent_tasks WHERE user_id = '${userId}'),
        (SELECT count(*) FROM public.agent_execution_logs WHERE user_id = '${userId}'),
        (SELECT count(*) FROM public.automation_runs WHERE user_id = '${userId}')
      );`),
      '1|1|1|1',
      'A duplicate campaign attempt must not leave partial records.',
    )
  } finally {
    execute(`DROP TRIGGER IF EXISTS ${triggerName} ON public.agent_execution_logs;`)
    execute(`DROP FUNCTION IF EXISTS public.${functionName}();`)
    execute(`DELETE FROM auth.users WHERE id = '${userId}';`)
  }
})
