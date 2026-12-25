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
    [
      '--no-psqlrc',
      '--quiet',
      '--tuples-only',
      '--no-align',
      '--set=ON_ERROR_STOP=1',
      '--dbname',
      databaseUrl!,
      '--command',
      sql,
    ],
    { encoding: 'utf8', windowsHide: true },
  )
}

function runPsqlAsync(sql: string): Promise<{ status: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(
      'psql',
      [
        '--no-psqlrc',
        '--quiet',
        '--tuples-only',
        '--no-align',
        '--set=ON_ERROR_STOP=1',
        '--dbname',
        databaseUrl!,
        '--command',
        sql,
      ],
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
    throw new Error(`Local psql failed (${result.status}): ${result.stderr.trim()}`)
  }
  return result.stdout.trim()
}

function finishTaskSql(
  taskId: string,
  userId: string,
  workerId: string,
  attempt: number,
  confirmationVerified = true,
): string {
  return `
    SET ROLE service_role;
    SET request.jwt.claim.role = 'service_role';
    SELECT public.finish_application_execution_task(
      '${taskId}',
      '${userId}',
      '${workerId}',
      ${attempt},
      jsonb_build_object(
        'taskId', '${taskId}',
        'status', 'submitted',
        'confirmationVerified', ${confirmationVerified},
        'formFields', '[]'::jsonb,
        'unansweredFields', '[]'::jsonb,
        'confirmationReference', '',
        'detail', 'Synthetic integration confirmation'
      )
    );
  `
}

test('submission attestations bind trusted worker result, task lease and separate manual path', async (t) => {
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
  assert.equal(parsedUrl.port || '5432', '54322', 'Use the disposable Supabase local database port.')
  assert.equal(parsedUrl.pathname, '/postgres', 'Use the disposable Supabase local postgres database.')

  const version = spawnSync('psql', ['--version'], { encoding: 'utf8', windowsHide: true })
  if (version.error) {
    if ((version.error as NodeJS.ErrnoException).code === 'ENOENT' && requirePostgresIntegration) {
      throw new Error('psql is required for PostgreSQL integration in required mode.')
    }
    if ((version.error as NodeJS.ErrnoException).code === 'ENOENT') {
      t.skip('psql is not installed; submission attestation integration cannot run.')
      return
    }
    throw version.error
  }

  assert.equal(execute(`
    SELECT to_regprocedure('public.record_manual_application_confirmation(uuid,uuid,text,text)') IS NOT NULL
       AND to_regprocedure('public.finish_application_execution_task(uuid,uuid,text,integer,jsonb)') IS NOT NULL;
  `), 't', 'Apply migration 009 to this disposable database before running the integration test.')

  const userId = randomUUID()
  const manualApplicationId = randomUUID()
  const workerApplicationId = randomUUID()
  const legacyApplicationId = randomUUID()
  const legacySystemApplicationId = randomUUID()
  const directApplicationId = randomUUID()
  const taskId = randomUUID()
  const workerId = `integration-${randomUUID()}`
  const manualKey = randomUUID()

  try {
    execute(`
      INSERT INTO auth.users (
        id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at
      ) VALUES (
        '${userId}', 'authenticated', 'authenticated', '${userId}@attestation.invalid',
        '', now(), now(), now()
      );

      INSERT INTO public.applications (
        id, user_id, company_name, job_title, current_status, application_id
      ) VALUES
        ('${manualApplicationId}', '${userId}', 'Manual Test Co', 'Manual Role', 'Interested', 'CLAIMED-REF'),
        ('${workerApplicationId}', '${userId}', 'Worker Test Co', 'Worker Role', 'Interested', 'USER-CLAIMED-REF');

      INSERT INTO public.application_execution_tasks (
        id, user_id, application_id, provider, submission_permitted, action, status,
        idempotency_key, user_approved_at, attempts, max_attempts, locked_by, locked_at
      ) VALUES (
        '${taskId}', '${userId}', '${workerApplicationId}', 'company_careers', true, 'submit',
        'running', '${userId}:${workerApplicationId}:attestation-test', now(),
        1, 1, '${workerId}', now()
      );
    `)

    assert.equal(execute(`
      SELECT
        NOT has_table_privilege('anon', 'public.application_submission_attestations', 'INSERT')
        AND NOT has_table_privilege('authenticated', 'public.application_submission_attestations', 'INSERT')
        AND NOT has_table_privilege('service_role', 'public.application_submission_attestations', 'INSERT')
        AND NOT has_table_privilege('authenticated', 'public.manual_application_confirmations', 'INSERT')
        AND has_table_privilege('authenticated', 'public.application_submission_attestations', 'SELECT')
        AND has_table_privilege('authenticated', 'public.manual_application_confirmations', 'SELECT')
        AND NOT has_function_privilege(
          'authenticated',
          'public.finish_application_execution_task(uuid,uuid,text,integer,jsonb)',
          'EXECUTE'
        )
        AND NOT has_function_privilege(
          'service_role',
          'public.record_manual_application_confirmation(uuid,uuid,text,text)',
          'EXECUTE'
        )
        AND has_function_privilege(
          'authenticated',
          'public.record_manual_application_confirmation(uuid,uuid,text,text)',
          'EXECUTE'
        )
        AND (
          SELECT prosecdef
            AND proconfig @> ARRAY['search_path=pg_catalog, pg_temp']
          FROM pg_proc
          WHERE oid = 'public.finish_application_execution_task(uuid,uuid,text,integer,jsonb)'::regprocedure
        )
        AND (
          SELECT prosecdef
            AND proconfig @> ARRAY['search_path=pg_catalog, pg_temp']
          FROM pg_proc
          WHERE oid = 'public.record_manual_application_confirmation(uuid,uuid,text,text)'::regprocedure
        );
    `), 't', 'Only the authenticated manual RPC and trusted service-role worker RPC may write their paths.')

    const forgedUpdate = runPsql(`
      SET ROLE authenticated;
      SET request.jwt.claim.role = 'authenticated';
      SET request.jwt.claim.sub = '${userId}';
      UPDATE public.applications
      SET current_status = 'Application Submitted'
      WHERE id = '${manualApplicationId}';
    `)
    assert.notEqual(forgedUpdate.status, 0, 'A plausible user-supplied reference must not establish a submission.')
    assert.match(forgedUpdate.stderr, /trusted worker attestation/i)

    const forgedInsert = runPsql(`
      SET ROLE authenticated;
      SET request.jwt.claim.role = 'authenticated';
      SET request.jwt.claim.sub = '${userId}';
      INSERT INTO public.applications (
        id, user_id, company_name, job_title, current_status, application_id
      ) VALUES (
        '${directApplicationId}', '${userId}', 'Forged Test Co', 'Forged Role',
        'Applied', 'FAKE-CONFIRMATION'
      );
    `)
    assert.notEqual(forgedInsert.status, 0, 'A reference string must not establish even a manual status without the explicit RPC.')
    assert.match(forgedInsert.stderr, /manual user confirmation/i)

    const firstManual = execute(`
      SET ROLE authenticated;
      SET request.jwt.claim.role = 'authenticated';
      SET request.jwt.claim.sub = '${userId}';
      SELECT public.record_manual_application_confirmation(
        '${manualApplicationId}', '${manualKey}', 'CLAIMED-REF', 'User says this was submitted'
      );
    `)
    const replayedManual = execute(`
      SET ROLE authenticated;
      SET request.jwt.claim.role = 'authenticated';
      SET request.jwt.claim.sub = '${userId}';
      SELECT public.record_manual_application_confirmation(
        '${manualApplicationId}', '${manualKey}', 'CLAIMED-REF', 'User says this was submitted'
      );
    `)
    assert.equal(firstManual, replayedManual, 'The manual-confirmation idempotency key must not create duplicates.')
    assert.equal(
      execute(`SELECT current_status FROM public.applications WHERE id = '${manualApplicationId}';`),
      'Applied',
    )
    assert.equal(
      execute(`SELECT count(*) FROM public.manual_application_confirmations WHERE user_id = '${userId}' AND application_id = '${manualApplicationId}';`),
      '1',
    )

    const manualCannotBecomeSystemProof = runPsql(`
      SET ROLE authenticated;
      SET request.jwt.claim.role = 'authenticated';
      SET request.jwt.claim.sub = '${userId}';
      UPDATE public.applications SET current_status = 'Application Submitted'
      WHERE id = '${manualApplicationId}';
    `)
    assert.notEqual(manualCannotBecomeSystemProof.status, 0)
    assert.match(manualCannotBecomeSystemProof.stderr, /trusted worker attestation/i)

    const wrongWorker = runPsql(finishTaskSql(taskId, userId, 'forged-worker', 1))
    assert.equal(wrongWorker.status, 0, wrongWorker.stderr)
    assert.equal(wrongWorker.stdout.trim(), 'f', 'A result from the wrong worker must be rejected.')
    const wrongAttempt = runPsql(finishTaskSql(taskId, userId, workerId, 2))
    assert.equal(wrongAttempt.status, 0, wrongAttempt.stderr)
    assert.equal(wrongAttempt.stdout.trim(), 'f', 'A stale attempt must be rejected.')
    const wrongOwner = runPsql(finishTaskSql(taskId, randomUUID(), workerId, 1))
    assert.equal(wrongOwner.status, 0, wrongOwner.stderr)
    assert.equal(wrongOwner.stdout.trim(), 'f', 'A task cannot be attested for another user.')

    execute(`UPDATE public.application_execution_tasks SET locked_at = now() - interval '6 minutes' WHERE id = '${taskId}';`)
    const expiredLease = runPsql(finishTaskSql(taskId, userId, workerId, 1))
    assert.equal(expiredLease.status, 0, expiredLease.stderr)
    assert.equal(expiredLease.stdout.trim(), 'f', 'An expired worker lease cannot attest a result.')
    execute(`UPDATE public.application_execution_tasks SET locked_at = now() WHERE id = '${taskId}';`)

    const unverifiedResult = runPsql(finishTaskSql(taskId, userId, workerId, 1, false))
    assert.notEqual(unverifiedResult.status, 0, 'An unverified result must not attest a submission.')
    assert.match(unverifiedResult.stderr, /status and confirmation result do not agree/i)

    const finishes = await Promise.all([
      runPsqlAsync(finishTaskSql(taskId, userId, workerId, 1)),
      runPsqlAsync(finishTaskSql(taskId, userId, workerId, 1)),
    ])
    assert.ok(finishes.every((result) => result.status === 0), finishes.map((result) => result.stderr).join('\n'))
    assert.deepEqual(
      finishes.map((result) => result.stdout.trim()).sort(),
      ['f', 't'],
      'Concurrent finish/replay calls must produce exactly one attestation.',
    )
    assert.equal(
      execute(`SELECT current_status FROM public.applications WHERE id = '${workerApplicationId}';`),
      'Application Submitted',
    )
    assert.equal(execute(`
      SELECT count(*)
      FROM public.application_submission_attestations
      WHERE user_id = '${userId}'
        AND application_id = '${workerApplicationId}'
        AND task_id = '${taskId}'
        AND worker_id = '${workerId}'
        AND attempt = 1
        AND execution_result ->> 'status' = 'submitted'
        AND execution_result ->> 'confirmationVerified' = 'true'
        AND application_reference = 'USER-CLAIMED-REF';
    `), '1', 'Attestation must bind owner, application, task, worker, attempt, result and final application reference.')
    assert.equal(execute(`
      SET ROLE authenticated;
      SET request.jwt.claim.role = 'authenticated';
      SET request.jwt.claim.sub = '${userId}';
      SELECT count(*) FROM public.application_submission_attestations
      WHERE application_id = '${workerApplicationId}';
    `), '1', 'An authenticated owner can read their own attestation.')
    assert.equal(execute(`
      SET ROLE authenticated;
      SET request.jwt.claim.role = 'authenticated';
      SET request.jwt.claim.sub = '${randomUUID()}';
      SELECT count(*) FROM public.application_submission_attestations
      WHERE application_id = '${workerApplicationId}';
    `), '0', 'RLS must hide the attestation from other users.')

    const directAttestation = runPsql(`
      SET ROLE service_role;
      SET request.jwt.claim.role = 'service_role';
      INSERT INTO public.application_submission_attestations (
        user_id, application_id, task_id, worker_id, attempt, execution_result
      ) VALUES (
        '${userId}', '${workerApplicationId}', '${taskId}', '${workerId}', 1, '{}'::jsonb
      );
    `)
    assert.notEqual(directAttestation.status, 0, 'Even service_role must use the guarded worker RPC, not direct table writes.')

    execute(`
      INSERT INTO public.applications (
        id, user_id, company_name, job_title, current_status, application_id
      ) VALUES (
        '${legacyApplicationId}', '${userId}', 'Legacy Test Co', 'Legacy Role',
        'Interested', 'LEGACY-REF'
      );
      ALTER TABLE public.applications DISABLE TRIGGER trg_require_application_submission_attestation;
      UPDATE public.applications SET current_status = 'Applied'
      WHERE id = '${legacyApplicationId}';
      INSERT INTO public.applications (
        id, user_id, company_name, job_title, current_status, application_id
      ) VALUES (
        '${legacySystemApplicationId}', '${userId}', 'Legacy System Test Co',
        'Legacy System Role', 'Interested', 'LEGACY-SYSTEM-REF'
      );
      UPDATE public.applications SET current_status = 'Application Submitted'
      WHERE id = '${legacySystemApplicationId}';
      ALTER TABLE public.applications ENABLE TRIGGER trg_require_application_submission_attestation;
    `)
    assert.equal(execute(`
      UPDATE public.applications SET current_status = 'Applied'
      WHERE id = '${legacyApplicationId}'
      RETURNING current_status;
    `), 'Applied', 'An existing legacy status remains intact when it is not changed.')
    assert.equal(execute(`
      UPDATE public.applications SET current_status = 'Application Submitted'
      WHERE id = '${legacySystemApplicationId}'
      RETURNING current_status;
    `), 'Application Submitted', 'An existing legacy submitted status remains intact without being re-attested.')
    assert.equal(execute(`
      UPDATE public.applications
      SET application_id = 'LEGACY-SYSTEM-REF-EDITED'
      WHERE id = '${legacySystemApplicationId}'
      RETURNING application_id;
    `), 'LEGACY-SYSTEM-REF-EDITED', 'Existing submitted rows can still edit their reference without changing status.')
  } finally {
    execute(`
      ALTER TABLE public.applications ENABLE TRIGGER trg_require_application_submission_attestation;
      DELETE FROM auth.users WHERE id = '${userId}';
    `)
  }
})
