# Production deployment checklist

This is a procedure, not a record of a completed deployment. No migration,
function, worker, Gmail client, or Vercel project is verified as deployed by
this document. Do not paste secrets into source control, tickets, or chat.

## Execution order

1. Review and push the intended tested Git revision to the production branch.
2. Verify backup/PITR and remote migration history; dry-run, then apply the
   ordered database migrations.
3. Configure backend secrets in Supabase; deploy the Edge Functions.
4. Configure and verify Cron, if scheduled discovery/queue processing is
   enabled.
5. Build and deploy the isolated browser worker only after its container,
   seccomp, and egress controls have been reviewed.
6. Configure Vercel frontend variables and deploy the production frontend.
7. Run the smoke tests below with test accounts and approved mock targets.

## 1. Preflight and migration order

The versioned migration chain is:

1. `20261224_careertrack_upgrade.sql` — the restored legacy migration; requires
   base objects from `supabase/schema.sql`, including
   `public.set_updated_at()`. Its dynamic policy-drop identifier formatting
   was corrected locally without changing the intended schema or policy names.
   If this version is already recorded remotely, it will not be rerun; reconcile
   history before applying any pending migration.
2. `20261224000100_careertrack_upgrade.sql` — the previously authored,
   replay-safe replacement/hardening migration. It intentionally overlaps
   the legacy migration to preserve the timestamped migration version.
3. `20261224000200_agent_campaigns.sql` — campaign queues and control.
4. `20261224000300_external_integrations.sql` — discovery and connected
   integrations, including Gmail.
5. `20261224000400_application_execution.sql` — application execution queue,
   approvals, and audit events.
6. `20261224000500_scheduled_discovery_reliability.sql` — leased scheduled
   discovery claims and atomic campaign/task creation.
7. `20261224000600_application_execution_replay_protection.sql` — durable,
   service-role-only single-use execution nonce claims.
8. `20261224000700_gmail_review_and_function_hardening.sql` — Gmail
   manual-review enforcement, stricter nonce authorization, least-privilege
   nonce access, and hardened privileged-function search paths.
9. `20261224000800_application_submission_evidence.sql` — forward-only trigger
   protection requiring a confirmation/reference of 3–120 characters when an
   application is inserted or changed to `Applied` or `Application Submitted`.
   It intentionally does not backfill or modify existing application rows.
10. `20261224000900_application_submission_attestation.sql` — replaces the
    reference-string trust boundary with worker/task/attempt-bound execution
    attestations, preserves legacy rows, and records manual confirmation in a
    separate user-self-attestation table and RPC.

`schema.sql` is not in the migration chain. For an existing installation, do
not rerun it over production data. For a new project, establish and verify the
base schema before applying migration 001. Do not skip, reorder, or mark a
migration applied unless the remote schema has been independently reconciled.
Migration 009 changes the worker result RPC signature. Before applying it,
drain the execution queue and stop old trusted-worker processes; deploy the
matching worker build before restarting the queue consumer.
The CLI commands below use the current `--remote` flag; see the official
[migration list](https://supabase.com/docs/reference/cli/supabase-migration-list)
and [database push](https://supabase.com/docs/reference/cli/supabase-db-push)
references.

1. Identify the intended Supabase project and production branch. Confirm
   database backup/PITR coverage and that a restore procedure is available.
2. Install/login to the Supabase CLI and link the local repository:

   ```powershell
   $env:SUPABASE_PROJECT_REF = "<project-ref>"
   supabase login
   supabase link --project-ref $env:SUPABASE_PROJECT_REF
   supabase migration list --remote
   supabase db push --remote --dry-run
   ```

3. Reconcile the legacy/timestamped migration history before applying anything:

   - If the remote lists `20261224` as applied and `20261224000100` as pending,
     keep both local files. Confirm that the pending migration is the
     replay-safe replacement reviewed in source, then inspect the dry-run SQL
     for destructive table/data operations.
   - If both versions are applied, confirm that the remaining pending list
     starts with the first genuinely unapplied migration. Do not edit either
     historical migration to make the list appear clean.
   - If the remote lists `20261224000100` but not `20261224`, or lists neither
     while corresponding tables already exist, stop. Compare the remote
     history and schema catalog to the exact SQL before choosing a forward-only
     reconciliation.
   - If history is missing, duplicated, or inconsistent, do not run
     `supabase migration repair` or `db push` yet. Have the database owner
     review the migration-history rows and schema/data evidence, then approve a
     written reconciliation. Never infer migration state from the repository.

   These cases cannot be verified without access to the intended remote
   project. Never reset, truncate, or overwrite production data.
4. Stop if the migration list is unexpected, the dry run proposes an
   unexpected change, or the live schema does not satisfy the base-schema
   prerequisite. Resolve drift in a reviewed forward migration.
5. After approving the backup, migration history, and dry run, apply the
   ordered migrations:

   ```powershell
   supabase db push --remote
   supabase migration list --remote
   ```

6. Verify in the linked database that the ten migration versions are recorded
   and that RLS is enabled on the execution queue/event tables. Verify users
   can read only their own data and that queue mutation/claim/approval RPC
   grants match the migrations. Use two dedicated test accounts; never use
   customer data to test cross-user access.

## 2. Edge Function secrets and deployments

`supabase/config.toml` keeps JWT verification enabled by default and disables
it only for `gmail-oauth-callback`, which validates a single-use OAuth state
server-side. Do not pass `--no-verify-jwt` for `parse-resume` or other
user-authenticated functions.

Set only the optional/configurable Edge Function secrets that are actually
used. Enter values from an approved secret manager; do not commit a populated
env file:

```powershell
supabase secrets set --remote=$env:SUPABASE_PROJECT_REF `
  AUTOMATION_WORKER_SECRET="<unique-random-value>" `
  CRON_SECRET="<different-unique-random-value>" `
  COMPANY_CAREER_SOURCES_JSON="[]" `
  APPLICATION_AUTOMATION_SITES_JSON="[]" `
  GOOGLE_CLIENT_ID="<google-client-id>" `
  GOOGLE_CLIENT_SECRET="<google-client-secret>" `
  GOOGLE_OAUTH_REDIRECT_URL="https://<project-ref>.supabase.co/functions/v1/gmail-oauth-callback" `
  APP_BASE_URL="https://<production-app-host>" `
  OAUTH_TOKEN_ENCRYPTION_KEY="<base64-encoded-random-32-byte-key>"
```

Omit Gmail variables if Gmail is not configured. Set `GEMINI_API_KEY` only if
the optional resume extraction function is deployed. Replace empty feed/site
arrays only with authorized configuration. Supabase supplies
`SUPABASE_URL`, `SUPABASE_ANON_KEY`, and `SUPABASE_SERVICE_ROLE_KEY` to hosted
Edge Functions; do not manually set those platform values there. Never put
the service-role key in a Vercel `VITE_*` variable.
Supabase's [Edge Function secrets documentation](https://supabase.com/docs/guides/functions/secrets)
describes the Dashboard and CLI options.

If AI-assisted resume parsing is enabled, configure its key separately:

```powershell
supabase secrets set --remote=$env:SUPABASE_PROJECT_REF GEMINI_API_KEY="<gemini-api-key>"
```

Deploy functions after migrations and required secrets, from the linked
repository:

```powershell
supabase functions deploy campaign-control
supabase functions deploy campaign-worker
supabase functions deploy scheduled-job-discovery
supabase functions deploy external-job-discovery
supabase functions deploy application-execution-control
supabase functions deploy gmail-oauth-start
supabase functions deploy gmail-oauth-callback
supabase functions deploy gmail-sync
supabase functions deploy gmail-disconnect
```

If AI-assisted resume extraction is enabled, deploy it with normal JWT
verification:

```powershell
supabase functions deploy parse-resume
```

### Scheduled queue processing

If scheduled campaigns and continued queue processing are enabled, store the
project service-role key and `CRON_SECRET` as two secrets in Supabase Vault
using the Dashboard. Do not put their values in SQL, a migration, or a checked
in script. Enable `pg_cron` and `pg_net` if not already enabled, then run this
SQL in the Supabase SQL Editor after substituting only the project ref:

```sql
select cron.schedule(
  'careertrack-scheduled-discovery',
  '* * * * *',
  $cron$
  select net.http_post(
    url := 'https://<project-ref>.supabase.co/functions/v1/scheduled-job-discovery',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'apikey', (
        select decrypted_secret
        from vault.decrypted_secrets
        where name = 'careertrack_service_role_key'
      ),
      'Authorization', 'Bearer ' || (
        select decrypted_secret
        from vault.decrypted_secrets
        where name = 'careertrack_service_role_key'
      ),
      'x-cron-secret', (
        select decrypted_secret
        from vault.decrypted_secrets
        where name = 'careertrack_cron_secret'
      )
    ),
    body := '{}'::jsonb
  );
  $cron$
);
```

Use those exact Vault secret names or update the query to match the names you
created. Confirm the schedule exists and inspect Edge Function/Cron logs after
the first run. The scheduler reads at most 50 ordered candidates and claims at
most five users per invocation. A database lease prevents overlapping runs
for a user; campaign, task, audit-log, run-history, and schedule-completion
writes commit atomically. Career-feed sources are processed in batches of at
most four, with an eight-second timeout per request. Failed writes release the
claim for retry and are returned as an explicit function error. Do not create
duplicate schedules. See Supabase's [Cron](https://supabase.com/docs/guides/cron) and
[Vault](https://supabase.com/docs/guides/database/vault) documentation.

The PostgreSQL integration harness is
`tests/integration/scheduledDiscovery.postgres.test.ts`. It exercises
concurrent lease claims, expired-lease takeover, stale-worker rejection,
transaction rollback after an injected audit-log write failure, retry,
duplicate-job rejection, and the active-campaign unique constraint. Run it
only against an already-provisioned disposable Supabase local database on
`127.0.0.1:54322`. Set
`CAREERTRACK_ALLOW_LOCAL_POSTGRES_INTEGRATION=1`,
`CAREERTRACK_REQUIRE_POSTGRES_INTEGRATION=1`, and
`CAREERTRACK_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres`;
required mode fails rather than skips if `psql` or the database is unavailable.
The suites do not apply migrations.
The current environment does not have `psql`, Docker, or a local Postgres
server, so this integration suite has not been executed here. The existing
mock scheduler tests are not a substitute for that database verification.

The durable browser-task replay integration harness is
`tests/integration/applicationExecutionReplay.postgres.test.ts`. It verifies
atomic concurrent nonce claims from separate PostgreSQL sessions, duplicate
rejection on a fresh connection (runner-restart persistence), expiry, worker
lease binding, and fail-closed behavior plus transaction retry after an
injected nonce-table write failure. It also checks user-facing role grants,
service-role direct table access, and rejection of unapproved submit-task
claims.

`tests/integration/gmailManualReview.postgres.test.ts` verifies the database
Gmail RPC rejects application links, confirmation references, and status
updates; checks the app status and confirmation table remain unchanged; and
ensures arbitrary body/header fields are not persisted in the review metadata.
It checks the privileged function search paths, ownership, service-only grants,
and that user-facing roles cannot execute Gmail or replay-claim RPCs.

### Reproducible disposable Linux/PostgreSQL workflow

The GitHub Actions workflow
`.github/workflows/security-verification.yml` runs on a fresh
`ubuntu-latest` hosted runner with no production secrets. It copies
`supabase/schema.sql` to a temporary initial migration inside that ephemeral
checkout, starts a new local Supabase stack, applies the migration chain only
to that local database, and runs the scheduler, replay-protection, and Gmail
PostgreSQL integration tests. It also builds the three worker images and
validates Compose configuration with test-only placeholder files. No remote
project is linked, and no migration is applied to production.

Run it in GitHub Actions using **CareerTrack security verification** ->
**Run workflow**. Its local `db reset` runs only in that fresh hosted job;
never change the command to target a linked or remote project. The integration
harnesses create and delete only uniquely named test users and related rows.
The current environment does not have `psql`, Docker, Supabase CLI, or a local
PostgreSQL server, so the database integration checks remain **NOT VERIFIED**
here. Mock tests are not a substitute for PostgreSQL verification.

## 3. Gmail OAuth setup and confirmation workflow

1. Enable Gmail API in the intended Google Cloud project and create an OAuth
   web client.
2. Configure the consent screen for only
   `https://www.googleapis.com/auth/gmail.readonly`; use a test mailbox while
   the consent screen is in testing and complete Google's verification before
   broad external use.
3. Add this exact redirect URI to the Google OAuth client and set it as
   `GOOGLE_OAUTH_REDIRECT_URL`:
   `https://<project-ref>.supabase.co/functions/v1/gmail-oauth-callback`.
4. Set `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `APP_BASE_URL`, and a
   cryptographically random base64-encoded 32-byte
   `OAUTH_TOKEN_ENCRYPTION_KEY` in Supabase secrets. Back up the encryption key
   securely; losing it requires reconnecting accounts.
5. Test OAuth connect, token refresh, disconnect, and user-triggered read-only
   sync with an approved test mailbox. Gmail's
   [Message resource](https://developers.google.com/workspace/gmail/api/reference/rest/v1/users.messages)
   exposes the message's payload headers but does not provide an independently verified
   DKIM/authentication verdict. Raw `Authentication-Results` headers therefore
   cannot authorize a match, even when they claim `mx.google.com` or
   `dkim=pass`. Matches based on distinctive company/title text and a unique
   time-window are stored only as manual-review suggestions; application
   records and confirmation references are not automatically linked, and no
   status changes are made. The Gmail API's `internalDate` is also not
   authentication evidence because API-migrated messages may use a client
   supplied date. Confirm message bodies and authentication headers are not
   persisted.

The matcher has local regression tests for forged Google-looking headers,
DKIM failure, missing evidence, untrusted senders, conflicting references,
ambiguous matches, and manual-review-only decisions. No independent positive
authentication-evidence source exists in the Gmail API integration, so such a
case cannot currently authorize automatic updates.
No Google credentials, production OAuth exchange, refresh, mailbox, or Gmail
quota behavior has been verified in this environment.

## 4. Browser worker isolation and deployment

The deployment has three separate services. Only `trusted-worker` has the
Supabase service-role key. It checks task ownership, application state, site
permission and user approval, then signs a task valid for at most three
minutes. `browser-runner` receives only that signed task, a verification
public key, its own mTLS identity, and task-scoped profile/resume data. It has
no Supabase SDK credentials, OAuth refresh tokens, or unrelated user secrets.
The runner must call a single-use mTLS callback before submitting. The
`egress-proxy` has no application or Supabase credentials.

```mermaid
flowchart LR
  DB[(Supabase)] <-->|HTTPS, service-role only here| W[Trusted worker]
  W -->|Short-lived Ed25519 task + mTLS| R[Isolated browser runner]
  R -->|One-time approval callback + mTLS| W
  R -->|HTTPS CONNECT, exact host + SNI| P[Egress proxy]
  P -->|TCP 443 to pinned public IPv4| S[Approved career site]
  R -. no Supabase key, OAuth tokens, or direct egress .-> X[(Blocked)]
```

Docker is not a security boundary against a compromised host or Docker
daemon. Run on a dedicated, patched Linux Docker host and review the upstream
[Playwright container guidance](https://playwright.dev/docs/docker). The
Compose definition uses internal control/proxy networks, IPv4-only networks,
no published ports, service-scoped file secrets, non-root users, read-only
root filesystems, and resource limits. The host firewall adds a second layer:
runner forwarding is limited to the trusted-worker callback and proxy ports;
runner/proxy traffic to host-local services is dropped; trusted-worker and
proxy external forwarding is limited to configured public IPv4 address sets.

The proxy allows only exact operator-configured DNS hostnames on HTTPS port
443. It resolves each name immediately before connection, rejects the entire
answer if any IPv4 is non-public, connects to a selected pinned address, and
requires the TLS ClientHello SNI to equal the CONNECT hostname. It rejects
ClientHello ECH and HTTP/2 ALPN; Chromium also launches with
`--disable-http2` and `--disable-quic`. Playwright routing independently
rejects cross-host requests and redirects. Unit tests cover the parser and
policy, but the effective Chromium flags, redirects, and real connection
behavior still require tests on the supported Linux image. IPv6, non-TLS
protocols, and non-443 ports are not supported.

Limitations are material: the proxy does not decrypt TLS or validate encrypted
HTTP `Host` headers. It checks CONNECT authority and initial TLS SNI, not every
HTTP authority inside an encrypted connection. Rejecting ECH and HTTP/2 closes
those protocol-specific hostname/coalescing paths at the proxy, while browser
request routing is an additional control; this still does **not** prove a
compromised browser cannot send arbitrary HTTP/1.1 authority data to a shared
destination IP or otherwise tunnel data to an allowed host. Destination-IP
firewall filtering alone is not hostname enforcement. A compromised browser
process, proxy, Docker daemon, or host administrator can bypass these controls.
Docker `DOCKER-USER` and host
`INPUT` behavior, mTLS identities, Compose network isolation, Chromium
sandboxing, and firewall rules have not been verified on a Linux Docker host
in this environment. Do not call the egress boundary production-verified
until the negative connectivity checks below pass on the actual host.

Signed task nonces are claimed before browser navigation through an mTLS-only
callback to the trusted worker. That worker calls
`claim_application_execution_nonce`, whose PostgreSQL primary key provides
atomic shared replay protection; a DB failure denies execution. The function
also requires a user-owned resume and eligible application, and rejects submit
tasks without explicit per-application approval. The service role has no
direct nonce-table write grant; only the `SECURITY DEFINER` RPC inserts claims.
Privileged functions use the hardened `pg_catalog, pg_temp` search path while
qualifying application objects. The browser runner receives no database
credentials. Its in-memory nonce map is only defense in depth; durable
uniqueness is the required replay boundary. These guarantees require migration
`20261224000700_gmail_review_and_function_hardening.sql` and remain unverified
until the disposable PostgreSQL integration tests pass.

The Gmail database RPC now records unlinked manual-review metadata only. It
rejects application IDs, confirmation references, and requested status
changes, and persists only the allowlisted review metadata fields. Gmail does
not automatically confirm or update application status.

### Host prerequisites and credentials

1. Use a dedicated Linux host with Docker Engine/Compose v2, `iptables`
   `DOCKER-USER` support, `ipset`, Python 3, OpenSSL, and a host firewall
   policy reviewed by its operator. Ensure `172.30.61.0/24` through
   `172.30.64.0/24` do not overlap host, VPN, or existing Docker networks.
   Do not publish any of the three service ports.
2. Create a root-owned secret directory outside the repository. Add the
   service-role key as a file named `supabase_service_role_key`; create an
   Ed25519 task-signing keypair and the two mTLS identities, each with the
   exact DNS SAN and CN shown below. Keep the CA private key offline and do
   not copy it into the Compose secret directory. Both leaf identities need
   `serverAuth` and `clientAuth` usage:

   - `application_task_signing_private.pem` and
     `application_task_verify_public.pem`
   - `trusted-worker.crt` and `trusted-worker.key` (CN/SAN:
     `trusted-worker`)
   - `browser-runner.crt` and `browser-runner.key` (CN/SAN:
     `browser-runner`)
   - `internal-ca.crt` (public CA certificate only)

   Example task-signing key generation:

   ```bash
   openssl genpkey -algorithm ED25519 -out application_task_signing_private.pem
   openssl pkey -in application_task_signing_private.pem -pubout \
     -out application_task_verify_public.pem
   ```

   Issue the TLS certificates from the host's approved internal CA. Verify
   both chain and SANs before use. Do not reuse certificates for public
   services. Restrict the secret directory to the container's `pwuser` UID
   (UID 1000 in the pinned image), mode `0500`, with individual files mode
   `0400` and owner UID 1000. Root-managed secret delivery is required;
   Compose file-backed secret mounts are read-only but do not provide a
   per-secret Linux user inside the image.
3. Create `/etc/careertrack/browser-worker.env` with only non-secret
   configuration, owned by root and readable by the deployment operator:

   ```dotenv
   CAREERTRACK_SECRET_DIR=/etc/careertrack/secrets
   SUPABASE_URL=https://<project-ref>.supabase.co
   APPLICATION_AUTOMATION_SITES_JSON=[]
   ```

   Keep the same exact allowlist in the authenticated
   `application-execution-control` Edge Function secret. Start with `[]`.
   Add a host only after confirming written site-owner/provider permission
   for that exact application workflow. Do not add LinkedIn, Naukri, Unstop,
   Internshala, or Indeed without documented authorization and a permitted
   test workflow. An empty allowlist makes the trusted worker, browser runner,
   and proxy fail closed at startup; do not expect healthy worker containers
   with `[]`. Runtime testing requires an operator-controlled, authorized mock
   HTTPS host configured with submission disabled. Never use a real employer
   application as a test target. Production automation must remain disabled
   (keep the Edge Function allowlist empty and do not start the worker services)
   until all Linux runtime, mTLS, firewall, and disposable PostgreSQL checks
   below are recorded as passing. A test allowlist is for an isolated test
   host only, never a production deployment.

### Secret and certificate rotation

All listed files are mounted read-only; rotate them from a root-managed secret
store outside the repository and never bake credentials into image layers.
Keep a dated rotation record with key/certificate fingerprints, owner, and
replacement deadline; do not log key material.

- **mTLS CA/leaves:** use a planned worker outage. First install a trust bundle
  containing both old and new CA certificates as `internal-ca.crt` in all
  services, then issue/install new leaf cert/key pairs with the exact service
  CN/SAN and client/server usages. Verify expiry, SANs, and chain offline.
  Restart runner, proxy if changed, then worker; perform only an authorized
  mock mTLS/prepare check. Remove the old CA from the trust bundle after every
  peer uses the new leaves, then restart and repeat the negative certificate
  tests. If compromise is suspected, stop the services and revoke/replace
  immediately rather than using an overlap period.
- **Task-signing keypair:** stop task intake and worker execution. Replace the
  Ed25519 private/public pair together, restart runner and worker, and verify a
  mock signed task plus tamper rejection before any authorized test activity.
  The current runner supports one verification key only, so there is no
  zero-downtime key overlap. On compromise, keep automation stopped until the
  compromised public key is no longer trusted by every runner.
- **Supabase service-role key:** rotate through the Supabase project controls,
  update only the trusted-worker secret file, then restart that worker. Never
  put it in runner/proxy mounts or environment. Verify backend access with a
  non-production test project before restoring worker activity.
- **Site allowlist or proxy changes:** keep production automation disabled;
  re-resolve and review the exact host set, refresh firewall IP sets
  fail-closed, rebuild/restart the proxy and runner, then repeat negative DNS,
  redirect, protocol, and host-boundary tests. A host allowlist change is a
  security-policy change and requires renewed site-owner authorization.

### Build, firewall, and start

Run from the repository root on the Linux host (or a trusted CI builder).
The firewall must be configured before starting any container:

```powershell
docker compose --env-file /etc/careertrack/browser-worker.env `
  --file workers/application-browser-worker/deploy/docker-compose.yml config --quiet
docker compose --env-file /etc/careertrack/browser-worker.env `
  --file workers/application-browser-worker/deploy/docker-compose.yml build
```

Create networks and containers without starting them, then install egress
rules using the same non-secret environment values:

```bash
set -a
source /etc/careertrack/browser-worker.env
set +a
docker compose --env-file /etc/careertrack/browser-worker.env \
  --file workers/application-browser-worker/deploy/docker-compose.yml create
sudo --preserve-env=SUPABASE_URL,APPLICATION_AUTOMATION_SITES_JSON \
  bash workers/application-browser-worker/deploy/configure-egress.sh
sudo iptables -nvL CAREERTRACK_TRUSTED_WORKER_EGRESS
sudo iptables -nvL CAREERTRACK_BROWSER_RUNNER
sudo iptables -nvL CAREERTRACK_EGRESS_PROXY
sudo ipset list careertrack_worker_supabase
sudo ipset list careertrack_proxy_sites

# Start only after firewall and secret mounts have been reviewed.
docker compose --env-file /etc/careertrack/browser-worker.env \
  --file workers/application-browser-worker/deploy/docker-compose.yml start
docker compose --env-file /etc/careertrack/browser-worker.env \
  --file workers/application-browser-worker/deploy/docker-compose.yml ps
```

The host script resolves the configured Supabase hostname and exact site
allowlist to public IPv4 addresses, rejects private/mixed answers, atomically
updates IP sets, and installs default-drop rules. The proxy independently
resolves each destination for every CONNECT and pins its socket to the
validated IP, mitigating DNS rebinding between proxy lookup and connection.
Destination-IP filtering alone is not hostname enforcement; exact hostname
and SNI checks are performed by the proxy. Shared IPs may exist, and the
proxy does not inspect encrypted HTTP headers. If DNS changes to an address
not in the host set, the connection fails closed until the reviewed firewall
refresh is run.

Persist firewall-before-container ordering in the host's service manager.
Compose services use `restart: "no"` intentionally. On reboot or recovery,
reapply the host firewall, inspect its chain/set contents, then start the
services. Do not use `docker compose up` as a boot-time restart mechanism.
For a controlled stop:

```bash
docker compose --env-file /etc/careertrack/browser-worker.env \
  --file workers/application-browser-worker/deploy/docker-compose.yml stop
```

### Isolation verification before enabling any site

Use only a disposable test host and mock endpoints; never submit real
applications. Confirm all of the following from the host and from a temporary
diagnostic container attached to each runner network:

- Browser runner cannot resolve/connect to Supabase, arbitrary public hosts,
  `127.0.0.1`, host gateway addresses, RFC1918, link-local, IPv6, or cloud
  metadata endpoints. Its only permitted connections are the trusted worker
  callback and proxy listener.
- Runner cannot access service-role/private signing-key/OAuth files; the only
  task key material it can read is its public verifier. Confirm the service
  role is mounted only to `trusted-worker` and never appears in runner/proxy
  process environments, image layers, logs, or browser context.
- Proxy rejects unapproved CONNECT hostnames, non-443 CONNECT, IP-literal
  targets, private/mixed DNS answers, mismatched SNI, and unapproved redirects;
  approved mock HTTPS targets work. Test DNS changes between requests and
  confirm the firewall fails closed for an address not in its active set.
  Explicitly test HTTP/2 cross-origin connection coalescing; the current proxy
  does not inspect encrypted HTTP authority headers.
- Verify an approved mTLS client certificate succeeds; missing, untrusted,
  and expired client certificates fail at the TLS handshake. Unauthenticated
  or incorrectly signed, expired, replayed, cross-site, wrong-task-ID,
  malformed, oversized, or unapproved instructions/results fail closed.
  Preparation tasks cannot submit; submit tasks require the one-time callback
  and per-application approval. CAPTCHA, OTP, MFA, uncertain results, and
  mandatory consent pause.
- Confirm worker and runner shutdown/restart recovery, temporary-resume cleanup,
  secret-free logs, resource limits, read-only mounts, no published ports, and
  the actual Linux `iptables`, network and mTLS behavior.

Do not enable an application site until this complete target-host verification,
provider permission, and an authorized mock/sandbox workflow are documented.

## 5. Vercel frontend

In the intended Vercel project, configure only these frontend build variables:

- `VITE_SUPABASE_URL`
- `VITE_SUPABASE_ANON_KEY` (public/anon key only)
- `VITE_APP_URL` (the production application origin)

Do not configure a service-role key, Google client secret, OAuth encryption
key, cron secret, worker secret, or backend feed/site configuration in Vercel.
After verifying the linked repository, production branch, and variable names:

```powershell
vercel link
vercel env add VITE_SUPABASE_URL production
vercel env add VITE_SUPABASE_ANON_KEY production
vercel env add VITE_APP_URL production
vercel env ls production
npm ci
npm run build
vercel deploy --prod
```

Review environment variable names and targets without copying values into
logs/chat. Verify the deployment URL, SPA routes, Supabase auth redirects, and
browser console/network errors after deployment. Do not claim deployment
success based on a successful local build.

## 6. Production smoke tests

Use a dedicated test user and approved test mailbox. Do not submit a real job
application. For any submit-path test, use only a mock endpoint or a
provider/site-owner-approved sandbox that is explicitly authorized for
testing. If no such target exists, verify the approval gate and stop before
the submit action.

- [ ] Register, confirm email, log in, log out, and verify password reset and
      allowed redirect URLs.
- [ ] Save and reload master-profile data; confirm a second test account
      cannot read it.
- [ ] Upload/download a test resume; verify private storage, ownership, size
      and content-type limits, and removal of temporary worker files.
- [ ] Sync one authorized test feed; verify normalized job fields,
      canonical-URL deduplication, and matching/eligibility evidence.
- [ ] Start/pause/resume/stop a test campaign; verify durable queue state,
      audit history, and scheduler logs.
- [ ] Prepare an application using the verified profile and selected resume.
      Confirm unknown required questions, CAPTCHA, OTP, MFA, security
      challenges, and mandatory consent pause for user intervention.
- [ ] Verify per-application approval is required, duplicate submission is
      prevented, and an uncertain post-submit response is never retried or
      marked successful. On an approved mock target only, verify the actual
      confirmation reference/status is recorded.
- [ ] Connect the approved test Gmail mailbox; test refresh, disconnect,
      authenticated trusted sender matching, spoofed/untrusted senders,
      ambiguous/conflicting-reference/weak/unrelated messages. Confirm
      mailbox content remains private and no outgoing message is sent.
- [ ] Verify application history and status transitions for the test user;
      confirm the second test account cannot read them.
- [ ] Inspect service logs for secrets, tokens, cookies, resume content, or
      application field values; none should be present.

## 7. Rollback and recovery

Database changes are forward-only for production rollback. Do not run
`db reset`, drop tables, delete application records, or blindly restore a
backup over live data.

1. Pause the browser worker and scheduled Cron trigger to stop new work; do not
   delete queued tasks. Record the deployed Git SHA, Vercel deployment, and
   Supabase migration list.
2. For a frontend regression, use the Vercel Dashboard to promote the last
   known-good production deployment. Verify it against the currently deployed
   backend/schema before routing traffic.
3. For an Edge Function regression, redeploy the reviewed function source
   from the last known-good Git SHA, one function at a time. For example:

   ```powershell
   git worktree add ..\CareerTrack-rollback <known-good-git-sha>
   Push-Location ..\CareerTrack-rollback
   supabase link --project-ref $env:SUPABASE_PROJECT_REF
   supabase functions deploy <function-name>
   Pop-Location
   ```

   Keep JWT settings aligned with that revision's `supabase/config.toml`.
4. Do not roll back SQL by deleting migration effects. If code/schema are
   incompatible, keep automation paused and prepare a reviewed, additive
   forward migration. Use PITR/backup restoration only under the database
   incident procedure and owner approval, after assessing data loss.
5. Resume Cron and the worker only after health, queue ownership, and smoke
   tests pass. Treat any task that may have submitted externally as
   `verification_unknown`; never replay it blindly.

## 8. GitHub push readiness

Before pushing, inspect `git status`, the full staged/unstaged diff, migration
order, generated files, and secret scanning results. Run all repository
checks. Stage only intended source/docs, then review exactly what will be
committed:

```powershell
git status --short
git diff --check
git add <reviewed-files>
git diff --cached --check
git diff --cached
git commit -m "<reviewed-message>"
git push origin <reviewed-branch>
```

Push to `Bavaji12/CareerTrack` and verify CI/deployment checks. No commit or
push is implied by completing this checklist.
