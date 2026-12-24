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
3. In Supabase SQL Editor, run `supabase/schema.sql`, then run `supabase/migrations/20261224_careertrack_upgrade.sql`.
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

Never put `RESEND_API_KEY`, Supabase service-role keys, or SMTP passwords in `VITE_*` variables.

## Database migrations

The upgrade migration is additive and preserves existing records. It adds resume versions, profile detail structures, jobs, matches, preferences, automation settings, run logs, application attempts, indexes, RLS policies, and the private `careertrack-resumes` storage bucket.

Apply migrations after the original schema. Existing RLS remains enabled and private user records remain separated by `auth.uid()`.

## Resume parsing

PDF and DOCX uploads are validated at 10 MB or less. Extraction runs in the browser for immediate review. A server-side Supabase Edge Function is provided for optional AI-assisted extraction:

```bash
supabase functions deploy parse-resume --no-verify-jwt
supabase secrets set GEMINI_API_KEY=your_key
```

The function requires an authenticated Supabase session and only accepts resume text for extraction. It instructs the provider not to fabricate missing resume information. The frontend never receives or stores the provider key.

## Job discovery

The app provides authorized source links and permits users to add externally discovered jobs manually. The UI does not scrape portals or bypass login, CAPTCHA, anti-bot controls, or user consent. LinkedIn, Naukri, Indeed, Internshala, and Unstop integrations require the platform's own approved API/feed or OAuth integration.

Set `JOB_DISCOVERY_API_KEY` only in Edge Function secrets. Add a scheduling policy with Supabase cron or `pg_cron` for the provided `scheduled-job-discovery` function.

## Job matching

The transparent local matcher compares verified user skills with required job skills and location evidence. It calculates:

- 70 points for the required-skill ratio
- 20 points for location compatibility
- 10 points for jobs with an explicit requirements section

The default threshold is 75%. Missing evidence is reported as unknown or requiring review, not fabricated eligibility.

## Application automation

Supported modes are:

- Review before submit
- Manual application with tracker prefilling
- Automatic submission only through an explicitly authorized integration

CareerTrack never claims external submission unless the platform confirms it. CAPTCHA, OTP, login, and final-consent steps return control to the user.

See `docs/job-automation-limitations.md`.

## Environment variables

Frontend variables:

```text
VITE_SUPABASE_URL
VITE_SUPABASE_ANON_KEY
```

Backend Edge Function secrets:

```text
SUPABASE_URL
SUPABASE_ANON_KEY
SUPABASE_SERVICE_ROLE_KEY
GEMINI_API_KEY
RESEND_API_KEY
JOB_DISCOVERY_API_KEY
CRON_SECRET
```

The service-role key must never be placed in Vite or committed to source control.

## Validation

```bash
npm run build
npm run lint
npm run dev
```

## Test checklist

- Registration, email confirmation, login, logout, forgot password, and password reset.
- Resend countdown, loading, duplicate prevention, Supabase rate-limit messages, network errors, and expired links.
- PDF and DOCX uploads, invalid MIME types, 10 MB limit, text extraction, and manual review.
- Resume version upload/download/delete and master-profile saving.
- Job filtering, duplicate prevention, saved jobs, match calculation, and application preparation.
- Application duplicate detection, status history, failure/retry, and audit records.
- RLS cross-user access checks for profiles, resumes, jobs, preferences, matches, automation runs, and attempts.
- Secret scan for service-role, SMTP, AI, and job API keys in frontend code.
