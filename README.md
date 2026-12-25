# CareerTrack

Live application: https://careertrack-by-bavaji.vercel.app/login

CareerTrack is a React and Supabase personal career management application for tracking applications, interviews, assessments, reminders, resumes, discovered jobs, and transparent job matches.

## Stack

- React 19, TypeScript, Vite
- Tailwind CSS
- React Router
- Supabase Auth, PostgreSQL, Storage, Edge Functions, RLS
- Recharts
- SheetJS
- PDF.js and Mammoth for resume text extraction

## Setup

1. Install dependencies:
   ```bash
   npm install
   ```
2. Copy `.env.example` to `.env` and configure `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, and `VITE_APP_URL=https://careertrack-by-bavaji.vercel.app`.
3. For a new Supabase project, establish the base schema, then apply the
   restored legacy migration and all timestamped migrations in the order
   documented in the [production checklist](docs/production-deployment-checklist.md).
   For an existing project, do not rerun `schema.sql`; inspect remote migration
   history and follow the checklist's reconciliation steps first.
4. Run the app:
   ```bash
   npm run dev
   ```

## Supabase authentication

The application uses password authentication plus Supabase email confirmation and password-reset links. Do not mix it with OTP or magic-link flows.

Configure in Supabase **Authentication -> Providers -> Email**:

- Enable email/password.
- Enable email confirmation.
- Set the Site URL to `https://careertrack-by-bavaji.vercel.app`.
- Add `https://careertrack-by-bavaji.vercel.app/auth/callback` to allowed redirect URLs.
- Add `https://careertrack-by-bavaji.vercel.app/reset-password` as a password recovery redirect.
- For local development only, also add `http://localhost:5173/auth/callback` and `http://localhost:5173/reset-password`.
- Use custom SMTP for production email reliability.

### Resend custom SMTP

Create an API key in Resend and configure Supabase **Project Settings -> Auth -> SMTP Settings**:

| Setting | Value |
|---|---|
| Host | `smtp.resend.com` |
| Port | `465` (recommended) or `587` |
| Username | `resend` |
| Password | Resend API key |
| Sender email | A verified domain sender, for example `CareerTrack <noreply@your-domain.com>` |
| Sender name | `CareerTrack` |

Configure the Resend SMTP password only in Supabase Auth SMTP settings. Never put SMTP passwords or Supabase service-role keys in `VITE_*` variables.

## Database migrations

The upgrade migration is additive and preserves existing records. It adds resume versions, profile detail structures, jobs, matches, preferences, automation settings, run logs, application attempts, indexes, RLS policies, and the private `careertrack-resumes` storage bucket.

Apply migrations after the original schema. Existing RLS remains enabled and private user records remain separated by `auth.uid()`.

In timestamp order, migration `20261224000700_gmail_review_and_function_hardening.sql`
is followed by
`20261224000800_application_submission_evidence.sql`, which adds database-level
legacy reference checks without rewriting existing application records. Those
checks do not establish that a reference is genuine.
`20261224000900_application_submission_attestation.sql` supersedes that trust
boundary: only the trusted worker's authenticated, current task/attempt result
can set `Application Submitted`. `Applied` is a separate manual user
self-attestation, stored as such and not represented as verified by CareerTrack.

## Resume parsing

PDF and DOCX uploads are validated at 10 MB or less. Extraction runs in the browser for immediate review. A server-side Supabase Edge Function is provided for optional AI-assisted extraction:

```bash
supabase functions deploy parse-resume
supabase secrets set GEMINI_API_KEY=your_key
```

The function requires an authenticated Supabase session and only accepts resume text for extraction. It instructs the provider not to fabricate missing resume information. The frontend never receives or stores the provider key. JWT verification remains enabled; only `gmail-oauth-callback` has JWT verification disabled because it validates its own single-use OAuth state.

## Job discovery

CareerTrack has a provider registry for LinkedIn, Naukri, Unstop, Internshala,
Indeed, and company career sources. No job-seeker account API is assumed for
the job boards: those cards remain unavailable until a provider grants
authorized access. LinkedIn's documented Job Posting API is partner-restricted
and is not a job-seeker search API.

An operator may configure authorized public company RSS/Atom/JSON Feed or
JobPosting JSON-LD URLs through the backend-only `COMPANY_CAREER_SOURCES_JSON`
secret. The sync path checks `robots.txt`, rejects redirects and non-HTTPS
URLs, caps response size/time, stores normalized postings, and deduplicates
canonical URLs. It does not crawl linked pages or bypass login/bot controls.
See [provider integration setup](docs/provider-integrations.md).

The Automation page checks configured feeds before starting a campaign.
Scheduled campaigns check them at the user's chosen cadence. Results enter
`discovered_jobs` and then use the existing matching and review-only worker.

## Job matching

The deterministic matcher compares verified user skills, project technologies, and explicit location evidence. The score is a normalized weighted average over available evidence: required skills (60 weight), location (10), project relevance (15). It does not award points for missing education, experience, or certification criteria. Eligibility remains unknown unless a safe, explicit rule can be checked.

The default threshold is 75%. Missing evidence is reported as unknown or requiring review, not fabricated eligibility.

## Application automation

Supported modes are:

- Review before submit
- Manual application with tracker prefilling
- One-time submission only through an explicitly authorized workflow

CareerTrack never claims external submission unless the platform confirms it. CAPTCHA, OTP, login, and final-consent steps return control to the user.

See `docs/job-automation-limitations.md`.

### Campaign worker deployment

The campaign UI queues work in Postgres. Apply the reviewed migrations in the order documented in the
[production checklist](docs/production-deployment-checklist.md), then deploy
the Edge Functions:

```bash
supabase functions deploy campaign-control
supabase functions deploy campaign-worker
supabase functions deploy scheduled-job-discovery
supabase functions deploy external-job-discovery
```

Configure `AUTOMATION_WORKER_SECRET` and `CRON_SECRET` as Supabase Edge Function
secrets, using different random values. Supabase provides
`SUPABASE_URL`, `SUPABASE_ANON_KEY`, and `SUPABASE_SERVICE_ROLE_KEY` to hosted
Edge Functions; do not set or copy those platform-provided values manually.
Never put the service-role key in the browser app or Vercel frontend settings.
Set `COMPANY_CAREER_SOURCES_JSON` only to operator-approved public feed/page URLs; see
[provider integration setup](docs/provider-integrations.md). Schedule
`scheduled-job-discovery` with Supabase Cron using a valid service-role bearer
token plus the `x-cron-secret` header; keep both secrets in Supabase Vault.
The worker uses normalized discovered jobs, writes deterministic
match/eligibility evidence, and creates review-only application tracker
records. It does not submit applications or automate portal forms.

For queue processing when the user closes the browser, configure Supabase Cron
to invoke `scheduled-job-discovery` every minute. Store the service-role key
and cron secret in Supabase Vault, not SQL source control. The exact Cron
request (including both required headers) is in the
[production checklist](docs/production-deployment-checklist.md). That function
checks saved preferences at the selected cadence and drains up to five due
queue tasks per invocation. Without this Cron job, campaigns only get the
immediate worker invocation and may leave larger queues pending.

### Authorized application browser worker

The browser worker runs as a separate, long-lived Node service; Playwright does
not run inside React or a short-lived Supabase Edge Function. It polls the
`application_execution_tasks` queue, reads only the owning user's profile and
selected resume, and uses a disposable browser context. It supports an
operator-approved company-career form only. LinkedIn, Naukri, Unstop,
Internshala, and Indeed remain manual handoffs until CareerTrack has documented
provider authorization and a real authorized test workflow.

Apply `20261224000400_application_execution.sql` after the campaign and external
integration migrations, then apply the scheduled-discovery reliability and
application-execution replay-protection migrations in timestamp order. Deploy `application-execution-control` as a normal
authenticated Edge Function. In the Supabase Edge Function secret and the
Compose configuration for the browser runner and egress proxy, configure the same
`APPLICATION_AUTOMATION_SITES_JSON` allowlist. Submission requires the site
owner/provider's explicit permission, an explicit per-application user
approval, no unresolved required fields, and a verified post-submit
confirmation. Unknown outcomes are never retried automatically.

Test the worker from its directory:

```bash
cd workers/application-browser-worker
npm ci
npm run typecheck
npm test
```

Build three separate service images from the repository root:

```bash
docker build --file workers/application-browser-worker/Dockerfile --target trusted-worker --tag careertrack-trusted-worker:local .
docker build --file workers/application-browser-worker/Dockerfile --target browser-runner --tag careertrack-browser-runner:local .
docker build --file workers/application-browser-worker/Dockerfile --target egress-proxy --tag careertrack-egress-proxy:local .
```

The trusted worker is the only service with the Supabase service-role key. It
validates queued tasks and sends short-lived Ed25519-signed instructions to a
separate mTLS-authenticated browser runner. The runner receives only the
verification key, task-scoped profile/resume data, and its mTLS identity; a
one-time callback is required before any submit action. The browser runner has
no direct external network, disables Chromium HTTP/2 and QUIC, and its CONNECT proxy enforces exact approved
CONNECT hostnames, matching initial TLS SNI, public IPv4 resolution, and
HTTPS/443. The proxy also rejects ECH ClientHello extensions and HTTP/2 ALPN;
Playwright routing blocks cross-origin requests. It does not inspect encrypted
HTTP authority headers, so neither the proxy nor destination-IP firewall can
prove hostname isolation for a compromised browser or shared destination IP.
The actual Chromium/proxy behavior and target-host network boundary still
require runtime verification. Signed
instruction nonces are claimed through an mTLS callback and atomically stored
in Supabase before browser navigation; the browser runner has no database
credentials. Compose uses
service-scoped secret mounts, internal control/proxy networks, non-root
containers, read-only roots, and resource limits. The Linux host firewall
script further restricts forwarded traffic and blocks runner/proxy traffic
to host services. These controls still require Docker/Linux runtime validation
before use; see [the production checklist](docs/production-deployment-checklist.md)
for certificate generation, secret permissions, firewall ordering, and
known limitations. Keep production automation disabled, the production site
allowlist empty, and worker services stopped until the documented Linux,
mTLS, firewall, and disposable-PostgreSQL checks pass. Never put the
service-role key in Vercel, the browser runner, the egress proxy, or frontend
configuration.

The `CareerTrack security verification` GitHub Actions workflow builds all
three images, validates the Compose configuration, and runs repository,
worker, and opt-in PostgreSQL integration checks against a fresh local
Supabase stack. It also starts the trusted worker, browser runner, and egress
proxy with synthetic credentials and probes valid, missing, expired, and
unauthorized mTLS identities plus browser-runner access to cloud metadata.
It uses no production credentials or database. These CI probes are not proof
of the Linux host firewall or the complete DNS, private-network, redirect, and
outbound-egress boundary. Those still require the runtime checks in the
[production checklist](docs/production-deployment-checklist.md).

The `Connected Accounts` page reports job-board authorization accurately,
offers operator-configured public-feed sync, and supports optional Gmail
read-only OAuth after Google setup. Portal passwords and browser cookies are
never collected.

### Gmail confirmation sync

Configure `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`,
`GOOGLE_OAUTH_REDIRECT_URL`, `APP_BASE_URL`, and a random
`OAUTH_TOKEN_ENCRYPTION_KEY` in Supabase Edge Function secrets. Enable Gmail API
and configure the Google OAuth consent screen for the read-only
`gmail.readonly` scope. Deploy all Gmail functions normally; the local
`supabase/config.toml` disables gateway JWT verification only for the callback,
which validates its single-use OAuth state itself:

```bash
supabase functions deploy gmail-oauth-start
supabase functions deploy gmail-oauth-callback
supabase functions deploy gmail-sync
supabase functions deploy gmail-disconnect
```

The server stores encrypted refresh tokens, reads a limited set of recent
messages, and stores no message body or authentication headers. Gmail's
Message API does not expose an independently verified DKIM/authentication
verdict, so raw `Authentication-Results` headers are not trusted. Distinctive
company/title text can produce a manual-review suggestion, but messages are
never automatically linked to applications and never change application
status. A database guard rejects attempts by the Gmail recording RPC to link a
message, persist a confirmation reference, or change application status. It
never sends or replies to messages.
Sync is user-triggered from Connected Accounts; Gmail push notifications or
automatic mailbox polling are not configured in this phase.
Google OAuth verification and account consent may be required before external
users can authorize Gmail. Full setup and limitations are in
[provider integration setup](docs/provider-integrations.md).

### Campaign behavior

- Start, pause, resume, and stop commands are authenticated.
- Tasks are persisted and claimed through a `FOR UPDATE SKIP LOCKED` database function.
- Worker retries are bounded and task claims are idempotent.
- Current scoring is deterministic, evidence-based, and explicitly not an AI model result.
- Eligibility remains `Unknown` when the saved job/profile do not provide structured evidence.
- The default output is an application tracker record in `Interested` status and an `Awaiting User Action` audit entry; no successful external submission is reported.
- Job-board links use manual handoffs. The generic company-career form worker is disabled until exact-site authorization and worker deployment are configured.
- Gmail monitoring is optional and requires Google OAuth configuration and user authorization.

## Environment variables

Frontend variables:

```text
VITE_SUPABASE_URL
VITE_SUPABASE_ANON_KEY
VITE_APP_URL
```

Optional/configurable Supabase Edge Function secrets:

```text
AUTOMATION_WORKER_SECRET
CRON_SECRET
GEMINI_API_KEY
COMPANY_CAREER_SOURCES_JSON
APPLICATION_AUTOMATION_SITES_JSON
GOOGLE_CLIENT_ID
GOOGLE_CLIENT_SECRET
GOOGLE_OAUTH_REDIRECT_URL
APP_BASE_URL
OAUTH_TOKEN_ENCRYPTION_KEY
```

`SUPABASE_URL`, `SUPABASE_ANON_KEY`, and `SUPABASE_SERVICE_ROLE_KEY` are
platform-provided to hosted Edge Functions and are not manually configured
there. The trusted worker needs `SUPABASE_URL` and a mounted
`SUPABASE_SERVICE_ROLE_KEY_FILE`; neither the browser runner nor the egress
proxy receives the service-role credential.
The service-role key, OAuth client secret, token encryption key, and worker/cron
secrets must never be placed in Vite or committed to source control.

## Validation

```bash
deno check supabase/functions/*/index.ts supabase/functions/_shared/*.ts
npm test
npm run build
npm run lint
cd workers/application-browser-worker
npm run typecheck
npm test
```

The PostgreSQL scheduler integration suite is opt-in and requires a disposable
Supabase local database that already has the migrations under test applied.
It refuses non-loopback hosts and the test must never be pointed at production:

```powershell
$env:CAREERTRACK_ALLOW_LOCAL_POSTGRES_INTEGRATION = "1"
$env:CAREERTRACK_TEST_DATABASE_URL = "postgresql://postgres:<local-password>@127.0.0.1:54322/postgres"
npm run test:scheduler-postgres
```

The browser-worker tests require the pinned Playwright Chromium runtime
(`npx playwright install chromium`) on the host. They use local mock pages and
do not submit real applications. The full production smoke-test sequence,
including authorized Gmail and end-to-end checks, is in the
[deployment checklist](docs/production-deployment-checklist.md).

## Test checklist

- Registration, email confirmation, login, logout, forgot password, and password reset.
- Resend countdown, loading, duplicate prevention, Supabase rate-limit messages, network errors, and expired links.
- PDF and DOCX uploads, invalid MIME types, 10 MB limit, text extraction, and manual review.
- Resume version upload/download/delete and master-profile saving.
- Job filtering, duplicate prevention, saved jobs, match calculation, and application preparation.
- Application duplicate detection, status history, failure/retry, and audit records.
- Required-field review, per-application approval, security-challenge pauses, submission confirmation, and uncertain-result recovery against mocks only.
- Gmail OAuth refresh/disconnect and manual-review candidates with spoofed, unauthenticated, ambiguous, conflicting-reference, and unmatched messages. Gmail does not supply independent authentication evidence for automatic status updates.
- RLS cross-user access checks for profiles, resumes, jobs, preferences, matches, automation runs, and attempts.
- Secret scan for service-role, SMTP, AI, and job API keys in frontend code.
