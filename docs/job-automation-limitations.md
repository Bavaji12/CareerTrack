# Job automation limitations

## Permitted operation

CareerTrack may only discover or submit jobs through:

- Official APIs
- Authorized RSS or feed integrations
- Operator-approved public career feeds/JSON-LD that permit retrieval
- Official OAuth integrations
- Platform-provided application links
- User-triggered browser navigation
- Manual user entry

## Prohibited operation

CareerTrack must not:

- Scrape or automate portals against their terms
- Solve or bypass CAPTCHA
- Enter OTP codes or bypass verification
- Bypass login or access controls
- Store or replay portal passwords
- Submit applications without valid confirmation
- Automatically submit for every discovered job
- Assume publicly visible JobPosting markup grants permission to crawl a site
- Treat an account as connected before OAuth completion and server-side token storage

## User-control handoff

When a platform requires login, OTP, CAPTCHA, employer credentials, or final consent, the application remains in `Pending User Action` or `Interested` status. The user is directed to the official application link and completes the process themselves.

Current job-board connectors intentionally stop at this handoff because CareerTrack has no approved job-seeker API/partner credentials for LinkedIn, Naukri, Unstop, Internshala, or Indeed. Company feeds support only explicitly operator-configured public RSS, Atom, JSON Feed, or JobPosting JSON-LD sources. Gmail is an optional read-only OAuth integration and never sends or replies to messages.

The isolated Playwright worker is disabled for all providers by default. Its
generic company-career adapter can prepare a public application form only when
the operator has explicitly authorized the exact host and path. It can submit
only when the operator separately enables submission for that site and the
user approves that individual application. It has no persistent account
session, does not collect portal passwords, and pauses on unknown questions,
login, CAPTCHA, OTP, MFA, or consent.

## Submission verification

An external submission is only marked submitted after a platform confirmation, confirmation reference, or an authorized integration response proves success. Network or HTTP success alone is not submission confirmation.
