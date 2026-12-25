import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { spawn, spawnSync } from 'node:child_process'
import test from 'node:test'

const databaseUrl = process.env.CAREERTRACK_TEST_DATABASE_URL
const allowLocalTestDatabase = process.env.CAREERTRACK_ALLOW_LOCAL_POSTGRES_INTEGRATION === '1'
const requirePostgresIntegration = process.env.CAREERTRACK_REQUIRE_POSTGRES_INTEGRATION === '1'
const serviceOnlyRpcSignatures = [
  'public.claim_agent_tasks(text,integer)',
  'public.consume_oauth_state(text)',
  'public.claim_connected_account_sync(uuid,text,integer,text)',
  'public.record_gmail_message(uuid,text,text,text,timestamp with time zone,text,uuid,text,text,jsonb)',
  'public.disconnect_gmail_account(uuid,boolean)',
  'public.claim_application_execution_tasks(text,integer)',
  'public.request_application_execution(uuid,uuid,uuid,uuid,boolean,text)',
  'public.approve_application_execution(uuid,uuid)',
  'public.authorize_application_execution_submission(uuid,uuid,text)',
  'public.finish_application_execution_task(uuid,uuid,text,integer,jsonb)',
  'public.claim_scheduled_job_discovery(uuid,uuid,integer)',
  'public.complete_scheduled_job_discovery(uuid,uuid,boolean)',
  'public.create_scheduled_campaign(uuid,uuid,uuid[],integer,integer,text,text)',
  'public.claim_application_execution_nonce(uuid,uuid,text,uuid,timestamp with time zone)',
]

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

test('Gmail database recording remains unlinked and cannot update application status', async (t) => {
  if (!databaseUrl || !allowLocalTestDatabase) {
    if (requirePostgresIntegration) {
      throw new Error('Required PostgreSQL integration env vars are missing; refusing to skip in required mode.')
    }
    t.skip('Set the explicit local PostgreSQL integration opt-in and database URL.')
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
      t.skip('psql is not installed; PostgreSQL Gmail integration cannot run.')
      return
    }
    throw psqlVersion.error
  }

  const signature = 'public.record_gmail_message(uuid,text,text,text,timestamp with time zone,text,uuid,text,text,jsonb)'
  assert.equal(execute(`SELECT to_regprocedure('${signature}') IS NOT NULL;`), 't')
  const signaturesSql = `ARRAY[${serviceOnlyRpcSignatures.map((item) => `'${item}'`).join(',')}]::text[]`
  const privilegeRows = execute(`
    SELECT concat_ws('|',
      privileged_function.signature,
      owner.rolname,
      EXISTS (
        SELECT 1
        FROM aclexplode(COALESCE(function_row.proacl, acldefault('f', function_row.proowner))) acl
        WHERE acl.grantee = 0 AND acl.privilege_type = 'EXECUTE'
      )::text,
      has_function_privilege('anon', function_row.oid, 'EXECUTE')::text,
      has_function_privilege('authenticated', function_row.oid, 'EXECUTE')::text,
      has_function_privilege('service_role', function_row.oid, 'EXECUTE')::text
    )
    FROM unnest(${signaturesSql}) AS privileged_function(signature)
    JOIN pg_proc function_row ON function_row.oid = to_regprocedure(privileged_function.signature)
    JOIN pg_roles owner ON owner.oid = function_row.proowner
    ORDER BY privileged_function.signature;
  `).split(/\r?\n/).map((line) => {
    const [
      functionSignature,
      owner,
      publicExecute,
      anonExecute,
      authenticatedExecute,
      serviceRoleExecute,
    ] = line.split('|')
    return {
      signature: functionSignature,
      owner,
      publicExecute,
      anonExecute,
      authenticatedExecute,
      serviceRoleExecute,
    }
  })
  assert.equal(
    privilegeRows.length,
    serviceOnlyRpcSignatures.length,
    'Every expected service-only RPC must exist exactly once.',
  )

  const migrationRole = execute('SELECT current_user;')
  assert.ok(
    !['anon', 'authenticated', 'service_role'].includes(migrationRole),
    'The migration owner must not be a caller role.',
  )
  for (const rpc of privilegeRows) {
    assert.equal(rpc.owner, migrationRole, `${rpc.signature} must remain owned by the migration role.`)
    assert.equal(rpc.publicExecute, 'false', `${rpc.signature} must not grant EXECUTE to PUBLIC.`)
    assert.equal(rpc.anonExecute, 'false', `${rpc.signature} must not grant EXECUTE to anon.`)
    assert.equal(
      rpc.authenticatedExecute,
      'false',
      `${rpc.signature} must not grant EXECUTE to authenticated.`,
    )
    assert.equal(
      rpc.serviceRoleExecute,
      'true',
      `${rpc.signature} must grant EXECUTE to service_role.`,
    )
  }
  assert.equal(execute(`
    SELECT bool_and(
      EXISTS (
        SELECT 1
        FROM unnest(proconfig) AS setting
        WHERE setting ~ '^search_path=pg_catalog,[[:space:]]*pg_temp$'
      )
    )
    FROM pg_proc
    WHERE prosecdef
      AND pronamespace = 'public'::regnamespace;
  `), 't', 'All public SECURITY DEFINER functions must use the hardened search path.')
  for (const unauthorizedRole of ['anon', 'authenticated']) {
    const unauthorizedRpc = runPsql(`
      SET ROLE ${unauthorizedRole};
      SELECT current_user;
      SET request.jwt.claim.role = 'service_role';
      SELECT * FROM public.record_gmail_message(
        '00000000-0000-4000-8000-000000000000', 'forged-message',
        'Untrusted', 'spoof@example.test', now(), 'application_confirmation',
        NULL, '', NULL, '{}'::jsonb
      );
    `)
    assert.notEqual(
      unauthorizedRpc.status,
      0,
      `The ${unauthorizedRole} role must not execute the Gmail RPC.`,
    )
    assert.equal(
      unauthorizedRpc.stdout.trim(),
      unauthorizedRole,
      `The test connection must successfully assume the ${unauthorizedRole} role before the RPC call.`,
    )
    assert.match(
      unauthorizedRpc.stderr,
      /permission denied for function record_gmail_message/i,
      `The ${unauthorizedRole} RPC call must fail at the function EXECUTE check.`,
    )
  }

  const userId = randomUUID()
  const applicationId = randomUUID()
  const messageId = randomUUID()
  const receivedAt = new Date().toISOString()
  const rpc = (id: string, application: string | null, reference: string, status: string | null) => `
    SET ROLE service_role;
    SET request.jwt.claim.role = 'service_role';
    SELECT * FROM public.record_gmail_message(
      '${userId}', '${id}', 'Application received', 'jobs@example.test',
      '${receivedAt}'::timestamptz, 'application_confirmation',
      ${application ? `'${application}'::uuid` : 'NULL'},
      ${reference ? `'${reference.replaceAll("'", "''")}'` : "''"},
      ${status ? `'${status.replaceAll("'", "''")}'` : 'NULL'},
      '{"review_candidate_application_id":"${applicationId}","match_method":"company_and_job_title_candidate","claimed_confirmation_reference":"FORGED-METADATA-123","body":"secret-body","authentication_results":"forged","authentication_evidence":"forged"}'::jsonb
    );
  `

  try {
    execute(`
      INSERT INTO auth.users (
        id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at
      ) VALUES (
        '${userId}', 'authenticated', 'authenticated', '${userId}@gmail-review.invalid',
        '', now(), now(), now()
      );
      INSERT INTO public.applications (
        id, user_id, company_name, job_title, current_status, application_link
      ) VALUES (
        '${applicationId}', '${userId}', 'Manual Review Co',
        'Integration Role', 'Interested', 'https://jobs.example.test/apply'
      );
    `)

    assert.equal(execute(rpc(messageId, null, '', null)), 't|f|f')
    for (const unsafeInput of [
      rpc(randomUUID(), applicationId, '', null),
      rpc(randomUUID(), null, 'FORGED-1234', null),
      rpc(randomUUID(), null, '', 'Application Submitted'),
    ]) {
      const rejected = await runPsqlAsync(unsafeInput)
      assert.notEqual(rejected.status, 0, 'Linked, referenced, or status-changing Gmail inputs must fail closed.')
      assert.match(rejected.stderr, /manual review only/i)
    }

    assert.equal(execute(`
      SELECT concat_ws('|',
        (SELECT current_status FROM public.applications WHERE id = '${applicationId}'),
        (SELECT count(*) FROM public.application_confirmations WHERE user_id = '${userId}'),
        (SELECT count(*) FROM public.email_events
          WHERE user_id = '${userId}' AND application_id IS NOT NULL),
        (SELECT count(*) FROM public.email_events
          WHERE user_id = '${userId}' AND external_message_id = '${messageId}'
            AND confirmation_reference = ''
            AND NOT (metadata ? 'body')
            AND NOT (metadata ? 'authentication_results')
            AND metadata ->> 'review_candidate_application_id' = '${applicationId}'
            AND metadata ->> 'claimed_confirmation_reference' = 'FORGED-METADATA-123'
            AND metadata ->> 'authentication_evidence' = 'unavailable_from_gmail_api')
      );
    `), 'Interested|0|0|1')
  } finally {
    execute(`DELETE FROM auth.users WHERE id = '${userId}';`)
  }
})
