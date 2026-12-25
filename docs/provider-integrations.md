# Provider integrations

## Provider access assessment

This assessment separates published workflow capability from CareerTrack's
actual authorization. As of this review, the repository has no provider-issued
job-seeker credentials, partner contract, or test account for any job board.
The absence of public documentation is not treated as permission to automate a
site.

| Provider | Discovery in this build | Account authorization | Application submission |
| --- | --- | --- | --- |
| LinkedIn Jobs | Its documented Job Posting API is for employers/ATS/job distributors. LinkedIn says it is not accepting new partnerships and directs access requests to Apply Connect. Apply Connect is an ATS integration that receives applications from LinkedIn members; it is not a job-seeker API for submitting applications to LinkedIn jobs. | Requires LinkedIn partner/ATS access, approved applications, and partner certification; no CareerTrack client or partner access exists. | Manual handoff only. No LinkedIn browser automation adapter is enabled. |
| Naukri | No official public job-seeker API or approved application endpoint was found in the published material reviewed. Naukri's candidate-facing website is available for manual application. | No provider authorization, API credentials, or test account is available to CareerTrack. | Manual handoff only. |
| Unstop | Official employer materials describe recruiter/hiring products; they do not document a job-seeker submission API for third-party applications. | No provider authorization, API credentials, or test account is available to CareerTrack. | Manual handoff only. |
| Internshala | Official employer materials describe hiring and job-posting products; the published terms distinguish applicants from employers but do not grant third-party automated applicant submission. | No provider authorization, API credentials, or test account is available to CareerTrack. | Manual handoff only. |
| Indeed | Indeed's developer documentation is integration/partner oriented. Indeed Apply API access is governed by the Indeed Developer Portal/API documentation; no CareerTrack job-seeker application client or approval is configured. | Requires the applicable Indeed API integration approval and credentials; the public developer documentation endpoint may require partner access. | Manual handoff only. No Indeed browser automation adapter is enabled. |
| Company career pages | Public feed discovery supports RSS, Atom, JSON Feed, and JobPosting JSON-LD. A separate form workflow is available only for exact operator-approved hosts and paths. | Operator must document authorization to automate the named application workflow and configure an exact hostname. No account password or browser login session is stored. | A generic public-form worker can prepare and submit only when the operator explicitly configures submission permission and the user separately approves that individual submission. |
| Gmail | Optional OAuth integration with read-only Gmail scope, when configured and authorized by Google. | Backend OAuth; refresh token encrypted at rest. | Reads confirmation messages only; never sends/replies. |

Provider documentation reviewed:

- [LinkedIn Job Posting API overview](https://learn.microsoft.com/en-us/linkedin/talent/job-postings/api/overview)
- [LinkedIn Apply Connect overview](https://learn.microsoft.com/en-us/linkedin/talent/apply-connect/apply-connect-overview)
- [Indeed developer documentation](https://docs.indeed.com/)
- [Indeed Developer Portal](https://developer.indeed.com/)
- [Indeed Terms of Service](https://www.indeed.com/legal?hl=en)
- [Naukri candidate portal](https://www.naukri.com/)
- [Unstop employer platform](https://unstop.com/employers)
- [Unstop Terms and Conditions](https://unstop.com/terms-and-conditions)
- [Internshala employer platform](https://internshala.com/employer/)
- [Internshala Terms and Conditions](https://internshala.com/terms/)
- [Google JobPosting structured data](https://developers.google.com/search/docs/appearance/structured-data/job-posting)
- [Google OAuth web-server flow](https://developers.google.com/identity/protocols/oauth2/web-server)
- [Gmail API overview](https://developers.google.com/workspace/gmail/api/guides)
- [Gmail messages.list](https://developers.google.com/workspace/gmail/api/reference/rest/v1/users.messages/list)

Google's JobPosting documentation describes markup that employers publish on
their own pages; it is not an API grant or permission to crawl an arbitrary
site. Configure only feeds/pages the installation operator is authorized to
retrieve. CareerTrack refuses redirects, non-HTTPS URLs, private/IP-literal
hosts, oversized responses, and sources disallowed by `robots.txt`. These
technical checks do not replace provider terms or legal authorization.

## Company career feed configuration

Set `COMPANY_CAREER_SOURCES_JSON` as a **Supabase Edge Function secret**, not a
Vite variable. The value must be an array of up to eight explicitly approved
HTTPS URLs:

```json
[
  {
    "source_id": "example-careers",
    "url": "https://careers.example.com/jobs/feed.xml",
    "company_name": "Example Ltd"
  },
  {
    "source_id": "another-company-jsonld",
    "url": "https://jobs.example.org/open-roles",
    "company_name": "Another Company"
  }
]
```

Supported formats are RSS, Atom, JSON Feed, and HTML containing
`schema.org/JobPosting` JSON-LD (including `@graph`). The `company_name` is a
fallback for feeds without a company field. Discovery only reads the
configured URL; it does not follow pagination, crawl linked pages, sign in, or
solve bot challenges. Each source is limited to 1.5 MB and an 8-second request.
Configured feeds are shared by this installation; per-user preferences filter
which results are stored for each account.

Run `external-job-discovery` from Connected Accounts or when a campaign starts.
Scheduled campaigns also check configured feeds at the user's chosen cadence.
Jobs are normalized into `discovered_jobs`; canonical application URLs and
provider identifiers are used for deduplication. Newly discovered jobs then
enter the existing deterministic matching and review-only campaign pipeline.

## Gmail OAuth setup

1. Enable Gmail API in the Google Cloud project and create OAuth credentials
   for a web application.
2. Configure the OAuth consent screen and complete any Google verification
   required for `https://www.googleapis.com/auth/gmail.readonly`. Use test users
   while the consent screen is in testing.
3. Set the exact callback URL in Google's OAuth client and in the Supabase
   secret `GOOGLE_OAUTH_REDIRECT_URL`, for example:
   `https://<project-ref>.supabase.co/functions/v1/gmail-oauth-callback`.
4. Set `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, and `APP_BASE_URL`.
5. Generate `OAUTH_TOKEN_ENCRYPTION_KEY` as a random base64-encoded 32-byte
   key. Back it up securely; losing it requires users to reconnect Gmail.
6. Apply `20261224000300_external_integrations.sql` after the upgrade and
   campaign migrations, then deploy
   `gmail-oauth-start`, `gmail-oauth-callback`, `gmail-sync`, and
   `gmail-disconnect`. The repository's `supabase/config.toml` disables JWT
   verification only for `gmail-oauth-callback`; its single-use, expiring OAuth
   state is verified server-side. Keep JWT verification enabled for the other
   Gmail functions.

The refresh token is encrypted using AES-GCM and never returned to React. The
sync function requests at most 50 recent matching messages, stores only
message metadata (not message bodies), and links an email only if both company
and a distinctive job-title term match exactly one recent application. It
updates application status only for classified messages with that match.
Gmail API quota, consent-screen status, Google verification, and user
authorization remain deployment prerequisites. Sync is user-triggered; Gmail
push notifications and automatic mailbox polling are not configured. The
workflow has local mock coverage only until an approved Google test client and
test mailbox are configured; no production OAuth or mailbox sync has been
verified.

## Application handoff and future adapters

`supabase/functions/_shared/jobProviders.ts` keeps the five job-board
connectors at explicit manual handoff. `workers/application-browser-worker`
contains provider-specific adapter slots that fail closed for those boards;
only `company_careers` has a generic form adapter. That adapter is not a claim
of integration with any job board or ATS. It only runs against an exact
operator-approved company host and URL path. The operator must have the right
to automate the actual page and configure both automation and submission
permission. Every submission also needs a fresh user approval in CareerTrack.

The worker uses a disposable Playwright context, public-DNS checks and a pinned
IPv4 resolution for the approved host, same-host request routing, HTTPS only,
no saved cookies, and no portal credentials. It fills only verified profile
fields and the selected PDF/DOCX resume. It does not answer unknown, legal,
salary, demographic, work-authorization, OTP, CAPTCHA, or consent fields.
Unknown required fields or security steps pause the task. A successful status
requires an affirmative confirmation visible after the submit action; HTTP
success alone is insufficient. If the response is uncertain, the task is
`verification_unknown` and is never automatically retried.

### Authorized browser worker configuration

Configure `APPLICATION_AUTOMATION_SITES_JSON` in both the Supabase Edge
Function environment and the isolated worker environment. Keep the two values
identical. Only exact public DNS hostnames are accepted; wildcards, IP
addresses, custom ports, and board providers are rejected.

```json
[
  {
    "host": "careers.acme.com",
    "provider": "company_careers",
    "automation_permitted": true,
    "submission_permitted": false,
    "path_prefixes": ["/jobs/"]
  }
]
```

Set `submission_permitted` to `true` only after the site owner/provider has
authorized automated submission for that precise workflow. Public visibility,
JobPosting markup, robots.txt, or an application URL alone is not permission.
Do not configure a site that requires login, a CAPTCHA, OTP, MFA, or
unautomated final consent. The browser container must run as a non-root user
with an outbound firewall that allows HTTPS only to approved hosts; the
application worker is not a Supabase Edge Function and must be run as a
separate long-lived service.

### Gmail confirmation matching

Use the Gmail OAuth setup above with the `gmail.readonly` scope only. The
confirmation matcher requires both company evidence and at least one
distinctive job-title term, a message date within the application window, and
exactly one matching application. Ambiguous or incomplete matches are kept
unlinked for user review. An explicitly labeled employer reference is stored
when found; otherwise the reference is the local `Gmail:<message-id>` marker,
not an employer-issued application number. Email messages are never sent or
replied to. Sync remains user-triggered; no Gmail push subscription or
background mailbox polling is configured.

Do not add portal passwords, browser cookies, or guessed API endpoints.
