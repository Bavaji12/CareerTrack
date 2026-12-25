# CareerTrack Final Production Readiness Report

## Release verdict

**NO-GO**

The published Supabase bootstrap correction was verified by hosted run
[51738985155](https://github.com/Bavaji12/CareerTrack/actions/runs/51738985155):
startup and all 11 migrations passed. The run then failed in the Gmail
PostgreSQL suite because an assertion incorrectly required the migration
function owner to be a superuser. Supabase demotes its migration `postgres`
role, so the `owner.rolsuper` conjunct is false by design. The hosted assertion
combined that check with ACL checks, so the log did not report each ACL
separately. The local follow-up separates ownership and each EXECUTE grant,
and proves `anon` and `authenticated` can assume their database roles but
cannot execute the RPC, even with a forged service-role JWT claim. This local
correction has not been published or rerun on hosted infrastructure. Production
remains **NO-GO**; Docker/mTLS probes were skipped after the Gmail failure.

## 1. Worktree and branch

- Branch: `main`
- Published commit: `5174eb297ce7c20497a459204714ed57759b70cd`
- Published file count: 106
- Original hosted workflow run: https://github.com/Bavaji12/CareerTrack/actions/runs/51733672005
- Follow-up hosted workflow run: https://github.com/Bavaji12/CareerTrack/actions/runs/51735646466
- Latest hosted workflow run: https://github.com/Bavaji12/CareerTrack/actions/runs/51738985155
- The migration-bootstrap correction was published in commit `5174eb297ce7c20497a459204714ed57759b70cd`; the Gmail test/report follow-up is local and uncommitted.
- No deployment or production database operation was performed.
- `.env.local` is ignored by `.gitignore` and contains no private key file.
- `.env.local` variable names were inspected without exposing values; only
  `VERCEL_OIDC_TOKEN` was present.
- No `.pem`, `.key`, `.p12`, or `.pfx` files exist in the repository.

## 2. Features and implementation

No unrelated application feature rewrite was performed. Existing implementation
areas remain in place:

- Supabase authentication and password recovery
- Profile, resume, jobs, matches, applications and automation UI
- Evidence-backed application status handling
- Campaign queue and worker controls
- Gmail review and integration functions
- Interviews, assessments, reminders and analytics

The application should not be deployed until the external runtime and database
checks listed below pass.

## 3. Published security hardening

- `.github/workflows/security-verification.yml`
  - Generates a temporary CA and leaf certificates.
  - Verifies CA/leaf chains and certificate validity.
  - Derives and compares signing/verification public-key material.
  - Probes missing, expired and unauthorized certificates.
  - Requires valid probe HTTP 400 and unauthorized probe HTTP 401.
  - Uses a bounded container readiness loop and cleanup trap.
- `workers/application-browser-worker/tests/composeIsolation.test.ts`
  - Detects every Compose file-backed secret.
  - Rejects broad HTTP status arrays and generic network-error fallbacks.

No migration was added or modified during this release phase.

The current local follow-up changes only
`tests/integration/gmailManualReview.postgres.test.ts` and this report. It
does not change migrations or weaken the service-role authorization model.

## 4. Verification results

| Check | Status | Evidence |
|---|---|---|
| Initial published package | PASS | Exact 106-path approved inventory committed and pushed to `main` at `17b840cbd3f463ba52ed7664cbcfad82a7934436`. |
| Published Supabase bootstrap correction | PASS | Commit `5174eb297ce7c20497a459204714ed57759b70cd` contains the four approved workflow/bootstrap paths. |
| Current local follow-up worktree | PASS | Only `tests/integration/gmailManualReview.postgres.test.ts` and this report are changed; nothing staged. |
| Secret scan | PASS locally | No private-key/token patterns or credential files in the current diff; `.env.local` is ignored and excluded. |
| Workflow YAML parse | PASS | PyYAML 6.0.5 parsed the current workflow; the published version also ran on GitHub. |
| Root tests | PASS | Latest local run: 47 passed, 0 failed, 0 skipped. |
| Frontend build | PASS | Vite production build completed; 3,255 modules transformed. |
| Frontend lint | PASS | Completed with existing React warnings. |
| Worker typecheck | PASS | `tsc --noEmit` completed successfully. |
| Worker tests | PASS with Docker-dependent skip | Current local run: 27 passed, 1 skipped; the Compose isolation runtime assertion is unavailable without Docker Compose. |
| PostgreSQL migrations | PASS on disposable PostgreSQL | Base schema and migrations 001–009 applied successfully to PostgreSQL 17. |
| PostgreSQL required suites | PASS on disposable PostgreSQL | Current rerun: scheduler 1/1, replay 1/1, attestation 1/1, Gmail 1/1; 4 passed total, 0 failed, 0 skipped. |
| Gmail privilege/ownership regression | PASS locally | The suite independently checks owner equals the migration connection role, no PUBLIC/anon/authenticated EXECUTE, service_role EXECUTE, hardened SECURITY DEFINER paths, and denied RPC calls as anon and authenticated. |
| Fresh ordered migration-chain check | PASS | On a new disposable local PostgreSQL database, applied `schema.sql`, legacy migration, and migrations 001–009 in order; confirmed one resume update trigger, zero duplicate triggers, and the migration 009 attestation table, then dropped the test database. |
| Migration-order regression / negative control | PASS | Root tests exercise isolated workspace creation, base/legacy/001–009 order, future timestamped migration order, exact-once content copying, repeat staging, source preservation, cleanup after failure, and rejection of the previous workflow shape. |
| Isolated Supabase workspace helper | PASS | Migration regression file: 4/4 tests passed, including three bootstrap cases; the source migration directory is never modified. |
| Hosted Supabase CLI startup / migration history | PASS | Run [51738985155](https://github.com/Bavaji12/CareerTrack/actions/runs/51738985155) started the disposable Supabase stack and applied all 11 expected migrations. |
| Local Supabase CLI startup | NOT VERIFIED | `supabase` and Docker are unavailable locally. Hosted execution is the runtime evidence for startup. |
| Docker/Compose | NOT VERIFIED | Docker Desktop installation failed; Docker and Docker Compose commands are unavailable. |
| Hosted GitHub Actions | FAIL | Latest run [51738985155](https://github.com/Bavaji12/CareerTrack/actions/runs/51738985155) passed Supabase startup/migrations and failed in the Gmail PostgreSQL suite; worker and Docker/mTLS steps did not run. |
| Hosted setup steps | PASS | Run 51735646466 successfully checked out the commit, installed Node 24, Supabase CLI 2.84.2, PostgreSQL client, and root npm dependencies. |
| First hosted migration attempt | FAIL | Run 51733672005 applied timestamped migrations 001–009 before the legacy migration; the legacy migration failed on duplicate trigger `trg_resume_versions_updated_at` (SQLSTATE 42710). |
| Second hosted migration attempt | FAIL | Run 51735646466: `supabase start` auto-applied migration `20261224000100_careertrack_upgrade.sql` before the workflow's explicit application step and failed because `public.profiles` did not exist (SQLSTATE 42P01). The ordered `psql` step did not execute. |
| Hosted repository tests/build/lint | PASS | Run 51738985155: root tests 47/47; frontend build and lint passed. |
| Hosted PostgreSQL integration suites | FAIL | Scheduler, replay, and attestation suites passed (1/1 each); Gmail failed (0/1) at the combined privilege/ownership assertion. |
| Hosted worker tests/typecheck | NOT VERIFIED | Did not run after the Gmail PostgreSQL step failed. |
| Hosted Docker image builds and Compose validation | NOT VERIFIED | Did not run after the Gmail PostgreSQL step failed. |
| Hosted Docker/mTLS runtime probes | NOT VERIFIED | Did not run after the Gmail PostgreSQL step failed; no runtime probe is inferred from unit tests. |
| Full Supabase CLI stack | PASS for startup/migrations | Run 51738985155 confirms the disposable Supabase stack started and the complete expected migration chain applied. Later CI steps remain subject to their separate results. |
| Remote migration history | BLOCKED | Requires owner-approved remote project access. |

## 5. PostgreSQL requirements

The required npm suites are:

- `test:scheduler-postgres`
- `test:browser-replay-postgres`
- `test:submission-attestation-postgres`
- `test:gmail-postgres`

PostgreSQL 17.12 is available locally on the D: drive. The four required
integration suites were rerun against the local disposable PostgreSQL endpoint
`127.0.0.1:54322`; no production database was accessed.

Required-mode execution passed:

- `npm run test:scheduler-postgres`: 1 passed, 0 failed, 0 skipped.
- `npm run test:browser-replay-postgres`: 1 passed, 0 failed, 0 skipped.
- `npm run test:submission-attestation-postgres`: 1 passed, 0 failed, 0 skipped.
- `npm run test:gmail-postgres`: 1 passed, 0 failed, 0 skipped.

Exact local invocation (PowerShell):

```powershell
$env:PATH = 'D:\PostgreSQL17\bin;' + $env:PATH
$env:CAREERTRACK_TEST_DATABASE_URL = 'postgresql://postgres:postgres@127.0.0.1:54322/postgres'
$env:CAREERTRACK_ALLOW_LOCAL_POSTGRES_INTEGRATION = '1'
$env:CAREERTRACK_REQUIRE_POSTGRES_INTEGRATION = '1'
npm run test:scheduler-postgres
npm run test:browser-replay-postgres
npm run test:submission-attestation-postgres
npm run test:gmail-postgres
```

Hosted run 51738985155 passed the first three PostgreSQL suites and failed the
Gmail suite at a combined assertion that required 14 privileged functions to
be service-role executable, inaccessible to `anon`/`authenticated`, and owned
by a superuser. Supabase's local Postgres bootstrap demotes the `postgres`
role to `NOSUPERUSER` (while retaining `BYPASSRLS`); migration-created
functions are owned by that migration role. Thus the superuser conjunct was
an invalid environment assumption, not a reason to broaden function grants or
change Gmail behavior. The combined hosted assertion did not report each
conjunct separately, so the hosted failure alone cannot prove the status of
every ACL; the updated local test checks each property and function
individually.

Supabase's Postgres bootstrap source documents both relevant facts:
[`10000000000000_demote-postgres.sql`](https://github.com/supabase/postgres/blob/b097f868123dd2673b2de1b434cf2064ebbad5a8/migrations/db/migrations/10000000000000_demote-postgres.sql)
sets `NOSUPERUSER` while retaining `BYPASSRLS`, and
[`20230201083204_grant_auth_roles_to_postgres.sql`](https://github.com/supabase/postgres/blob/b097f868123dd2673b2de1b434cf2064ebbad5a8/migrations/db/migrations/20230201083204_grant_auth_roles_to_postgres.sql)
grants `anon`, `authenticated`, and `service_role` to `postgres`. The latter
lets the integration connection explicitly `SET ROLE` for real negative
authorization checks without changing application grants.

The local test now verifies each function is owned by the migration connection
role, that `PUBLIC`, `anon`, and `authenticated` lack EXECUTE, and that
`service_role` has EXECUTE. It explicitly tests unauthorized RPC calls as both
`anon` and `authenticated`, even when the JWT role claim is forged as
`service_role`. It does not require the owner to be a superuser. Gmail remains
manual-review-only; no migration or function definition was changed.

Local Gmail PostgreSQL verification after the assertion correction: 1 passed,
0 failed, 0 skipped. The full four-suite rerun is recorded in the final
verification table below. Local PostgreSQL runs as a superuser, unlike the
Supabase hosted migration role, so the local test intentionally asserts
ownership by the migration connection role rather than requiring either
`rolsuper=true` or `rolsuper=false`. Hosted rerun is still required to confirm
the role-specific result on Supabase.

Only disposable local PostgreSQL at `127.0.0.1:54322` was accessed; no
production database was accessed.

Reproducible setup dependencies:

```powershell
# Install a PostgreSQL client and Docker/Supabase runtime on the Linux CI host
sudo apt-get update
sudo apt-get install --yes postgresql-client
```

GitHub Actions installs the PostgreSQL client and Supabase CLI in
`.github/workflows/security-verification.yml`.

## 6. Docker and mTLS runtime status

No Docker runtime test executed locally. Docker Desktop 4.103.0 was found and
an elevated installation was attempted on D:, but the installer exited with
error `4294967291` and Docker/Compose did not become available. Current
`docker --version` and `docker compose version` checks fail because the
`docker` command is not installed/on PATH. WSL is currently disabled and the
C: drive has approximately 0.1 GB free.

The hosted workflow also includes synthetic mTLS and network probes, but those
steps have not executed in any recorded hosted run. Docker Desktop
installation on this host failed; `docker` and `supabase` are unavailable.
PostgreSQL CLI access is available on D:.

The CI workflow is designed to:

1. Start trusted-worker, browser-runner and egress-proxy containers.
2. Detect readiness with a bounded 30-iteration timeout.
3. Generate temporary CA and leaf certificates.
4. Verify chains and validity dates with OpenSSL.
5. Compare signing private/public key DER material.
6. Use `openssl s_client` for missing and expired certificate probes.
7. Use the browser-runner certificate for the valid HTTP 400 probe.
8. Use an intruder certificate with a valid CA chain for application HTTP 401.
9. Clean containers and temporary material on exit.

Hosted run [51733672005](https://github.com/Bavaji12/CareerTrack/actions/runs/51733672005)
failed on duplicate trigger creation. Run [51735646466](https://github.com/Bavaji12/CareerTrack/actions/runs/51735646466)
failed because `supabase start` applied migration 001 before `public.profiles`
existed. Latest run [51738985155](https://github.com/Bavaji12/CareerTrack/actions/runs/51738985155)
verified the corrected startup and migration chain, but failed later in the
Gmail PostgreSQL suite. Therefore Docker image builds, Compose validation, and
mTLS/network probes did not execute in that run.
The published four-file Supabase migration-bootstrap correction does not
mutate the checkout's historical migrations or rely on an exit trap to
restore them. It makes a disposable project under `$RUNNER_TEMP` containing
the config, schema, and functions but no migrations; starts that clean
Supabase stack; then copies the schema to a first migration and aliases the
legacy migration only inside that isolated project. It applies the resulting
ordered chain using the supported `supabase migration up --local` command,
checks the database migration history against the exact generated version
manifest, confirms `public.profiles` and the expected single resume trigger,
and removes the disposable project with an `if: always()` cleanup step. The
helper also cleans after its own setup/staging errors; runner cancellation
cannot corrupt checkout files, and GitHub's ephemeral runner discards any
remaining temporary workspace.

Hosted run [51738985155](https://github.com/Bavaji12/CareerTrack/actions/runs/51738985155)
verified that published bootstrap correction started Supabase and applied all
11 expected migrations. The run later failed in the Gmail PostgreSQL suite,
so Docker image builds, Compose validation, and runtime mTLS/network probes
did not execute. The separate two-file Gmail test/report follow-up remains
local and unpublished: `tests/integration/gmailManualReview.postgres.test.ts`
and `docs/FINAL_PRODUCTION_READINESS_REPORT.md`. No runtime isolation result
can be inferred from local unit tests.

## 7. Migration compatibility

The intended compatibility order is:

1. `20261224_careertrack_upgrade.sql`
2. `20261224000100_careertrack_upgrade.sql`
3. `20261224000200_agent_campaigns.sql`
4. `20261224000300_external_integrations.sql`
5. `20261224000400_application_execution.sql`
6. `20261224000500_scheduled_discovery_reliability.sql`
7. `20261224000600_application_execution_replay_protection.sql`
8. `20261224000700_gmail_review_and_function_hardening.sql`
9. `20261224000800_application_submission_evidence.sql`
10. `20261224000900_application_submission_attestation.sql`

Migration 009 explicitly replaces migration 008's reference-only trigger and
requires migration 004 task infrastructure and migration 006 nonce/replay
infrastructure. The hosted failure exposed a CI ordering issue: Supabase CLI
sorted the 8-digit `20261224_careertrack_upgrade.sql` after the 14-digit
timestamped migrations, so migration 001 created update triggers before the
legacy migration attempted to create the same triggers again.

The published `psql` ordering correction did not prevent Supabase startup from
auto-applying migrations first. The current correction withholds all
application migrations during startup, then stages a base-schema migration
(`00000000000000_disposable_test_base.sql`), a temporary legacy alias
(`20261223000000_careertrack_legacy.sql`), and the original timestamped
migrations 001–009 in an isolated `$RUNNER_TEMP` project. Thus base schema
precedes dependent SQL, legacy precedes migration 001, and later
timestamped migrations remain chronologically sorted. Historical source
filenames and bytes are left unchanged. The explicit Supabase CLI
`migration up --local` operation records and applies each staged version once.
Local tests verify ordering, exact-once copying, idempotent staging, future
migration ordering, source preservation, failure cleanup, and a negative
control for the prior startup workflow. Hosted run 51738985155 verifies the
corrected Supabase CLI startup and migration application; the Gmail test
failure happened after all expected migrations had been applied.

Separately, the full SQL sequence previously executed successfully in a new
disposable PostgreSQL 17 database using a Supabase-compatible auth/storage
harness. That standalone migration run does not itself verify Supabase CLI
history or container startup. Its duplicate-trigger check returned one
`trg_resume_versions_updated_at` and zero duplicate triggers; the test
database was dropped afterward. Hosted CLI verification is recorded above.

Latest local regression results: root suite 47/47; migration regression file
4/4 (three bootstrap cases and one migration 009 case); worker typecheck
passed; worker suite 27 passed, 1 Docker-dependent test skipped; and all four
PostgreSQL integration suites passed 1/1 each. YAML parsing and
`git diff --check` passed. The local results verify the helper and workflow
structure; hosted run 51738985155 verifies Supabase CLI startup and migration
application. Docker isolation, host firewall behavior, and remote production
migration history remain unverified or owner-controlled.
Remote history compatibility remains owner-verified only.

## 8. Remaining external dependencies

- Docker Engine or Docker Desktop with Compose for worker image and runtime probes.
- Fresh owner approval before publishing the current two-file Gmail test/report correction.
- A successful hosted workflow rerun with all jobs, including Docker/mTLS probes, actually executed.
- Owner-approved remote migration-history reconciliation.
- Real Vercel, Supabase, SMTP and worker secrets when deployment is authorized.

## 9. Deployment and rollback

Do not deploy or apply migrations until all required runtime checks pass.
For approved deployment:

1. Obtain owner approval for the remote project and migration sequence.
2. Back up/PITR-protect the database and export migration history.
3. Run the complete migration chain against a disposable database first.
4. Deploy the matching Edge Functions and worker build together.
5. Validate authentication, worker leases, replay protection and attestation.
6. Deploy frontend and worker infrastructure only after CI is green.
7. Roll forward with a new migration instead of rewriting applied migrations.

## 10. Published package and local follow-up state

The approved package was published as commit
`17b840cbd3f463ba52ed7664cbcfad82a7934436` on `main` (106 paths: 27 files
that were modified tracked files and 79 files that were untracked before
publishing). The two inventories below are the exact commit contents.
`.env.local` was ignored and excluded. No private-key/certificate artifacts
or credential-token patterns were found in the published package.

The published Supabase migration-bootstrap correction contains these four
approved paths and was verified for startup and migration ordering by hosted
run 51738985155:

- `.github/workflows/security-verification.yml`
- `scripts/supabase-ci-workspace.mjs`
- `tests/applicationSubmissionMigration.test.ts`
- `docs/FINAL_PRODUCTION_READINESS_REPORT.md`

The current, separate Gmail follow-up has exactly two modified files:

- `tests/integration/gmailManualReview.postgres.test.ts`
- `docs/FINAL_PRODUCTION_READINESS_REPORT.md`

These two files are not staged, committed, or pushed and require separate
owner approval before publication. No migration or application function was
changed. The test correction replaces the invalid superuser ownership
assumption with ownership-by-migration-role checks and independently asserts
the service-only execution grants.

Ignored entries reported by Git: `.env.local`, `.vercel/`, `dist/`,
`node_modules/`, `supabase/.temp/`, and
`workers/application-browser-worker/node_modules/`. `.env.local` is ignored
and untracked; all listed dependency/build/cache paths are excluded from the
follow-up publish set. The follow-up secret scan found no private-key/token
patterns.

Published paths that were modified tracked files before commit (27):

```text
.env.example
.gitignore
README.md
docs/job-automation-limitations.md
package.json
src/App.tsx
src/components/layout/AppShell.tsx
src/contexts/AuthContext.tsx
src/lib/api.ts
src/lib/supabase.ts
src/pages/ApplicationFormPage.tsx
src/pages/ApplicationsPage.tsx
src/pages/AutomationPage.tsx
src/pages/CompanyDetailsPage.tsx
src/pages/ImportExportPage.tsx
src/pages/JobsPage.tsx
src/pages/ProfilePage.tsx
src/pages/ResumeManagerPage.tsx
src/pages/auth/AuthCallbackPage.tsx
src/pages/auth/LoginPage.tsx
src/pages/auth/RegisterPage.tsx
src/pages/auth/ResetPasswordPage.tsx
src/types/database.ts
supabase/functions/parse-resume/index.ts
supabase/functions/scheduled-job-discovery/index.ts
supabase/migrations/20261224_careertrack_upgrade.sql
supabase/schema.sql
```

Published paths that were untracked before commit (79):

```text
.dockerignore
.github/workflows/security-verification.yml
docs/FINAL_PRODUCTION_READINESS_REPORT.md
docs/migration-reconciliation.md
docs/production-deployment-checklist.md
docs/provider-integrations.md
src/components/applications/ApplicationExecutionPanel.tsx
src/lib/applicationSafety.ts
src/lib/authCallback.ts
src/lib/jobUrls.ts
src/lib/profileCompletion.ts
src/pages/ConnectedAccountsPage.tsx
supabase/config.toml
supabase/functions/_shared/applicationExecution.ts
supabase/functions/_shared/careerFeedDiscovery.ts
supabase/functions/_shared/gmailMatching.ts
supabase/functions/_shared/googleOAuth.ts
supabase/functions/_shared/jobMatch.ts
supabase/functions/_shared/jobPreferences.ts
supabase/functions/_shared/jobProviders.ts
supabase/functions/_shared/scheduledDiscovery.ts
supabase/functions/application-execution-control/index.ts
supabase/functions/campaign-control/index.ts
supabase/functions/campaign-worker/index.ts
supabase/functions/external-job-discovery/index.ts
supabase/functions/gmail-disconnect/index.ts
supabase/functions/gmail-oauth-callback/index.ts
supabase/functions/gmail-oauth-start/index.ts
supabase/functions/gmail-sync/index.ts
supabase/migrations/20261224000100_careertrack_upgrade.sql
supabase/migrations/20261224000200_agent_campaigns.sql
supabase/migrations/20261224000300_external_integrations.sql
supabase/migrations/20261224000400_application_execution.sql
supabase/migrations/20261224000500_scheduled_discovery_reliability.sql
supabase/migrations/20261224000600_application_execution_replay_protection.sql
supabase/migrations/20261224000700_gmail_review_and_function_hardening.sql
supabase/migrations/20261224000800_application_submission_evidence.sql
supabase/migrations/20261224000900_application_submission_attestation.sql
tests/applicationExecution.test.ts
tests/applicationSafety.test.ts
tests/applicationSubmissionMigration.test.ts
tests/authCallback.test.ts
tests/careerFeedDiscovery.test.ts
tests/gmailMatching.test.ts
tests/integration/applicationExecutionReplay.postgres.test.ts
tests/integration/applicationSubmissionAttestation.postgres.test.ts
tests/integration/gmailManualReview.postgres.test.ts
tests/integration/scheduledDiscovery.postgres.test.ts
tests/jobMatch.test.ts
tests/jobPreferences.test.ts
tests/jobProviders.test.ts
tests/profileCompletion.test.ts
tests/scheduledDiscovery.test.ts
workers/application-browser-worker/deploy/configure-egress.sh
workers/application-browser-worker/deploy/docker-compose.yml
workers/application-browser-worker/Dockerfile
workers/application-browser-worker/package-lock.json
workers/application-browser-worker/package.json
workers/application-browser-worker/src/adapters.ts
workers/application-browser-worker/src/applicationFormAdapter.ts
workers/application-browser-worker/src/browserEnvironment.ts
workers/application-browser-worker/src/browserLaunchArgs.ts
workers/application-browser-worker/src/egressProxy.ts
workers/application-browser-worker/src/egressProxyPolicy.ts
workers/application-browser-worker/src/networkPolicy.ts
workers/application-browser-worker/src/runner.ts
workers/application-browser-worker/src/runnerSecurity.ts
workers/application-browser-worker/src/taskProtocol.ts
workers/application-browser-worker/src/tlsClientHello.ts
workers/application-browser-worker/src/worker.ts
workers/application-browser-worker/tests/applicationFormAdapter.test.ts
workers/application-browser-worker/tests/browserEnvironment.test.ts
workers/application-browser-worker/tests/browserLaunchArgs.test.ts
workers/application-browser-worker/tests/composeIsolation.test.ts
workers/application-browser-worker/tests/egressProxy.test.ts
workers/application-browser-worker/tests/networkPolicy.test.ts
workers/application-browser-worker/tests/runnerSecurity.test.ts
workers/application-browser-worker/tests/taskProtocol.test.ts
workers/application-browser-worker/tsconfig.json
```

Docker Desktop installation still requires successful administrator/WSL
setup before local runtime verification.
