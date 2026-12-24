# Job automation limitations

## Permitted operation

CareerTrack may only discover or submit jobs through:

- Official APIs
- Authorized RSS or feed integrations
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

## User-control handoff

When a platform requires login, OTP, CAPTCHA, employer credentials, or final consent, the application remains in `Pending User Action` or `Interested` status. The user is directed to the official application link and completes the process themselves.

## Submission verification

An external submission is only marked submitted after a platform confirmation, confirmation reference, or an authorized integration response proves success. Network or HTTP success alone is not submission confirmation.
