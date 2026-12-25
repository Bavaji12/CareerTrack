import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { spawn, spawnSync } from 'node:child_process'
import test from 'node:test'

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
  if (result.status !== 0) throw new Error(`Local psql failed (${result.status}): ${result.stderr.trim()}`)
  return result.stdout.trim()
}

function claimNonce(taskId: string, userId: string, workerId: string, nonce: string, expiry: string): string {
  return execute(`
    SET ROLE service_role;
    SET request.jwt.claim.role = 'service_role';
    SELECT public.claim_application_execution_nonce(
      '${taskId}', '${userId}', '${workerId}', '${nonce}', '${expiry}'::timestamptz
    );
  `)
}

function claimNonceAsync(
  taskId: string,
  userId: string,
  workerId: string,
  nonce: string,
  expiry: string,
): Promise<{ status: number | null; stdout: string; stderr: string }> {
  return runPsqlAsync(`
    SET ROLE service_role;
    SET request.jwt.claim.role = 'service_role';
    SELECT public.claim_application_execution_nonce(
      '${taskId}', '${userId}', '${workerId}', '${nonce}', '${expiry}'::timestamptz
    );
  `)
}

test('durable application execution nonce claims are atomic and fail closed in PostgreSQL', async (t) => {
  if (!databaseUrl || !allowLocalTestDatabase) {
    if (requirePostgresIntegration) {
      throw new Error('Required PostgreSQL integration env vars are missing; refusing to skip in required mode.')
    }
    t.skip('Set explicit local PostgreSQL integration opt-in and database URL.')
    return
  }
  const parsedUrl = new URL(databaseUrl)
  assert.ok(['postgres:', 'postgresql:'].includes(parsedUrl.protocol), 'Database URL must use PostgreSQL.')
  assert.ok(['localhost', '127.0.0.1', '[::1]', '::1'].includes(parsedUrl.hostname), 'Database must be loopback-only.')
  assert.equal(parsedUrl.port || '5432', '54322', 'Use the default Supabase local database port.')
  assert.equal(parsedUrl.pathname, '/postgres', 'Use the disposable Supabase local postgres database.')
  const psqlVersion = spawnSync('psql', ['--version'], { encoding: 'utf8', windowsHide: true })
  if (psqlVersion.error) {
    if ((psqlVersion.error as NodeJS.ErrnoException).code === 'ENOENT') {
      if (requirePostgresIntegration) throw new Error('psql is required for PostgreSQL integration in required mode.')
      t.skip('psql is not installed; PostgreSQL replay integration cannot run.')
      return
    }
    throw psqlVersion.error
  }

  assert.equal(execute(`
    SELECT to_regprocedure(
      'public.claim_application_execution_nonce(uuid,uuid,text,uuid,timestamp with time zone)'
    ) IS NOT NULL;
  `), 't', 'Apply the replay-protection migration only to this disposable test database before running.')

  const userId = randomUUID()
  const taskId = randomUUID()
  const applicationId = randomUUID()
  const resumeId = randomUUID()
  const workerId = `integration-${randomUUID()}`
  const nonce = randomUUID()
  const triggerName = `test_nonce_failure_${userId.replaceAll('-', '')}`
  const functionName = `test_nonce_failure_fn_${userId.replaceAll('-', '')}`
  const expiry = new Date(Date.now() + 120_000).toISOString()

  try {
    execute(`
      INSERT INTO auth.users (
        id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at
      ) VALUES (
        '${userId}', 'authenticated', 'authenticated', '${userId}@replay.invalid',
        '', now(), now(), now()
      );
      INSERT INTO public.resume_versions (
        id, user_id, name, file_name, file_type, file_size, storage_path
      ) VALUES (
        '${resumeId}', '${userId}', 'Replay test', 'replay-test.pdf',
        'application/pdf', 12, '${userId}/replay-test.pdf'
      );
      INSERT INTO public.applications (
        id, user_id, company_name, job_title, current_status, application_link
      ) VALUES (
        '${applicationId}', '${userId}', 'Replay Integration Co',
        'Replay Test Role', 'Interested', 'https://jobs.example.test/apply'
      );
      INSERT INTO public.application_execution_tasks (
        id, user_id, application_id, resume_id, provider, action, status, idempotency_key,
        attempts, max_attempts, locked_by, locked_at
      ) VALUES (
        '${taskId}', '${userId}', '${applicationId}', '${resumeId}', 'company_careers',
        'prepare', 'running', '${userId}:${applicationId}:replay-test',
        1, 3, '${workerId}', now()
      );
    `)

    assert.equal(execute(`
      SELECT NOT has_table_privilege(
        'service_role', 'public.application_execution_task_nonces', 'SELECT'
      ) AND NOT has_table_privilege(
        'service_role', 'public.application_execution_task_nonces', 'INSERT'
      ) AND NOT has_table_privilege(
        'service_role', 'public.application_execution_task_nonces', 'UPDATE'
      ) AND NOT has_table_privilege(
        'service_role', 'public.application_execution_task_nonces', 'DELETE'
      ) AND NOT has_function_privilege(
        'authenticated',
        'public.claim_application_execution_nonce(uuid,uuid,text,uuid,timestamp with time zone)',
        'EXECUTE'
      );
    `), 't', 'Only the security-definer RPC may insert claims, and user roles cannot execute it.')
    const unauthorizedClaim = runPsql(`
      SET ROLE authenticated;
      SET request.jwt.claim.role = 'service_role';
      SELECT public.claim_application_execution_nonce(
        '${taskId}', '${userId}', '${workerId}', '${randomUUID()}',
        '${expiry}'::timestamptz
      );
    `)
    assert.notEqual(unauthorizedClaim.status, 0, 'The authenticated role must not execute the nonce RPC.')
    assert.match(unauthorizedClaim.stderr, /permission denied/i)

    const concurrent = await Promise.all([
      claimNonceAsync(taskId, userId, workerId, nonce, expiry),
      claimNonceAsync(taskId, userId, workerId, nonce, expiry),
    ])
    for (const result of concurrent) {
      assert.equal(result.status, 0, result.stderr)
    }
    assert.equal(concurrent.filter(({ stdout }) => stdout.trim() === 't').length, 1)
    assert.equal(concurrent.filter(({ stdout }) => stdout.trim() === 'f').length, 1)

    assert.equal(
      claimNonce(taskId, userId, workerId, nonce, expiry),
      'f',
      'A new database connection (simulating runner restart) must not accept a claimed nonce.',
    )
    assert.equal(
      claimNonce(taskId, userId, 'wrong-worker', randomUUID(), expiry),
      'f',
      'Nonce claims are bound to the live task lease and worker identity.',
    )
    assert.equal(
      claimNonce(taskId, userId, workerId, randomUUID(), new Date(Date.now() - 1_000).toISOString()),
      'f',
      'Expired instructions cannot claim a nonce.',
    )

    execute(`
      CREATE FUNCTION public.${functionName}() RETURNS trigger
      LANGUAGE plpgsql AS $$
      BEGIN
        IF NEW.user_id = '${userId}'::uuid THEN
          RAISE EXCEPTION 'nonce storage failure sentinel';
        END IF;
        RETURN NEW;
      END;
      $$;
      CREATE TRIGGER ${triggerName}
      BEFORE INSERT ON public.application_execution_task_nonces
      FOR EACH ROW EXECUTE FUNCTION public.${functionName}();
    `)
    const failedWrite = runPsql(`
      SET ROLE service_role;
      SET request.jwt.claim.role = 'service_role';
      SELECT public.claim_application_execution_nonce(
        '${taskId}', '${userId}', '${workerId}', '${randomUUID()}',
        '${expiry}'::timestamptz
      );
    `)
    assert.notEqual(failedWrite.status, 0)
    assert.match(failedWrite.stderr, /nonce storage failure sentinel/)
    execute(`DROP TRIGGER ${triggerName} ON public.application_execution_task_nonces; DROP FUNCTION public.${functionName}();`)

    const retryNonce = randomUUID()
    assert.equal(
      claimNonce(taskId, userId, workerId, retryNonce, expiry),
      't',
      'A failed storage transaction must leave no success-shaped claim and allow a safe retry.',
    )
    execute(`
      UPDATE public.application_execution_tasks
      SET action = 'submit', submission_permitted = false, user_approved_at = NULL
      WHERE id = '${taskId}';
    `)
    assert.equal(
      claimNonce(taskId, userId, workerId, randomUUID(), expiry),
      'f',
      'A submit task without explicit per-application approval cannot claim an execution instruction.',
    )
    execute(`
      UPDATE public.application_execution_tasks
      SET action = 'prepare', locked_at = now() - interval '6 minutes'
      WHERE id = '${taskId}';
    `)
    assert.equal(
      claimNonce(taskId, userId, workerId, randomUUID(), expiry),
      'f',
      'A stale task lease cannot claim a fresh execution nonce.',
    )
    assert.equal(
      execute(`SELECT count(*) FROM public.application_execution_task_nonces WHERE user_id = '${userId}';`),
      '2',
      'Only the one concurrent winner and a post-failure retry should persist.',
    )
  } finally {
    execute(`DROP TRIGGER IF EXISTS ${triggerName} ON public.application_execution_task_nonces;`)
    execute(`DROP FUNCTION IF EXISTS public.${functionName}();`)
    execute(`DELETE FROM auth.users WHERE id = '${userId}';`)
  }
})
