import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { chromium } from 'playwright'
import { prepareCompanyApplicationForm } from '../src/applicationFormAdapter.ts'
import type { VerifiedApplicationProfile } from '../../../supabase/functions/_shared/applicationExecution.ts'

const profile: VerifiedApplicationProfile = {
  fullName: 'Taylor Example',
  email: 'taylor@example.test',
  phone: '+1 555 0100',
  location: 'Pune',
  linkedinUrl: 'https://www.linkedin.com/in/taylor-example',
  githubUrl: 'https://github.com/taylor-example',
  portfolioUrl: '',
  degree: 'B.Tech',
  institution: 'Example Institute',
  graduationYear: '2025',
  skills: 'React, TypeScript',
  experienceCompany: 'Example Employer',
  experienceTitle: 'Software Engineer',
  certifications: 'Cloud Certificate',
}

test('prepares verified profile fields and a resume on a local mock form', async (t) => {
  const browser = await chromium.launch({ headless: true })
  t.after(() => browser.close())
  const page = await browser.newPage()
  const directory = await mkdtemp(join(tmpdir(), 'careertrack-form-test-'))
  const resumePath = join(directory, 'resume.pdf')
  await writeFile(resumePath, '%PDF-1.4 mock resume', { flag: 'wx' })
  t.after(() => rm(directory, { recursive: true, force: true }))
  await page.setContent(`
    <form>
      <label>Full name <input id="name" required></label>
      <label>Email address <input id="email" type="email" required></label>
      <label>Degree <input id="degree"></label>
      <label>Resume CV <input id="resume" name="resume" type="file" accept=".pdf,.docx" required></label>
      <button type="submit">Submit application</button>
    </form>
  `)

  const result = await prepareCompanyApplicationForm({
    page,
    profile,
    resumePath,
    action: 'prepare',
    userApprovedAt: null,
  })
  assert.equal(result.status, 'prepared')
  assert.deepEqual(result.formFields.filter(({ mapped }) => mapped).map(({ label }) => label), [
    'Full name',
    'Email address',
    'Degree',
    'Resume CV',
  ])
  assert.equal(await page.locator('#name').inputValue(), profile.fullName)
  assert.equal(await page.locator('#email').inputValue(), profile.email)
  assert.equal(await page.locator('#degree').inputValue(), profile.degree)
  assert.equal(await page.locator('#resume').evaluate((input: HTMLInputElement) => input.files?.[0]?.name), 'resume.pdf')
})

test('submits only after approval and verifies the mock application confirmation', async (t) => {
  const browser = await chromium.launch({ headless: true })
  t.after(() => browser.close())
  const page = await browser.newPage()
  await page.setContent(`
    <form id="apply">
      <label>Full name <input id="name" required></label>
      <label>Email address <input id="email" type="email" required></label>
      <button type="submit">Submit application</button>
    </form>
    <p id="message"></p>
    <script>
      document.querySelector('#apply').addEventListener('submit', (event) => {
        event.preventDefault()
        document.querySelector('#message').textContent =
          'Your application has been submitted. Confirmation reference: MOCK-1234'
      })
    </script>
  `)

  let submitStarted = false
  const result = await prepareCompanyApplicationForm({
    page,
    profile,
    resumePath: null,
    action: 'submit',
    userApprovedAt: new Date().toISOString(),
    onSubmitStarted: () => { submitStarted = true },
  })
  assert.equal(result.status, 'submitted')
  assert.equal(result.confirmationVerified, true)
  assert.equal(result.confirmationReference, 'MOCK-1234')
  assert.equal(submitStarted, true)
})

test('pauses on a mock CAPTCHA and does not click the submit button', async (t) => {
  const browser = await chromium.launch({ headless: true })
  t.after(() => browser.close())
  const page = await browser.newPage()
  await page.setContent(`
    <form>
      <label>Full name <input id="name" required></label>
      <label>Email address <input id="email" type="email" required></label>
      <div data-sitekey="mock-challenge"></div>
      <button id="submit" type="submit" onclick="window.submitted = true">Submit application</button>
    </form>
  `)

  const result = await prepareCompanyApplicationForm({
    page,
    profile,
    resumePath: null,
    action: 'submit',
    userApprovedAt: new Date().toISOString(),
  })
  assert.equal(result.status, 'awaiting_user_action')
  assert.equal(result.confirmationVerified, false)
  assert.match(result.detail, /CAPTCHA/)
  assert.equal(await page.evaluate(() => (window as Window & { submitted?: boolean }).submitted), undefined)
})

test('pauses for OTP, MFA, and required consent without starting submission', async (t) => {
  const browser = await chromium.launch({ headless: true })
  t.after(() => browser.close())
  const page = await browser.newPage()
  const input = `
    <form>
      <label>Full name <input id="name" required></label>
      <label>Email address <input id="email" type="email" required></label>
      <button id="submit" type="submit" onclick="window.submitted = true">Submit application</button>
    </form>
  `
  let authorizationRequests = 0

  for (const prompt of ['Enter your one-time password', 'Enter your multi-factor authentication code']) {
    await page.setContent(`${input}<p>${prompt}</p>`)
    const result = await prepareCompanyApplicationForm({
      page,
      profile,
      resumePath: null,
      action: 'submit',
      userApprovedAt: new Date().toISOString(),
      onSubmitStarted: () => { authorizationRequests += 1 },
    })
    assert.equal(result.status, 'awaiting_user_action')
    assert.match(result.detail, /OTP or multi-factor/)
  }

  await page.setContent(`
    <form>
      <label>Full name <input id="name" required></label>
      <label>Email address <input id="email" type="email" required></label>
      <label>I agree to the privacy terms <input id="consent" type="checkbox" required></label>
      <button id="submit" type="submit" onclick="window.submitted = true">Submit application</button>
    </form>
  `)
  const consentResult = await prepareCompanyApplicationForm({
    page,
    profile,
    resumePath: null,
    action: 'submit',
    userApprovedAt: new Date().toISOString(),
    onSubmitStarted: () => { authorizationRequests += 1 },
  })
  assert.equal(consentResult.status, 'awaiting_user_action')
  assert.equal(consentResult.unansweredFields.some(({ label }) => /privacy terms/i.test(label)), true)
  assert.equal(authorizationRequests, 0)
  assert.equal(await page.evaluate(() => (window as Window & { submitted?: boolean }).submitted), undefined)
})

test('does not submit when the trusted worker denies per-application authorization', async (t) => {
  const browser = await chromium.launch({ headless: true })
  t.after(() => browser.close())
  const page = await browser.newPage()
  await page.setContent(`
    <form>
      <label>Full name <input id="name" required></label>
      <label>Email address <input id="email" type="email" required></label>
      <button id="submit" type="submit" onclick="window.submitted = true">Submit application</button>
    </form>
  `)

  const result = await prepareCompanyApplicationForm({
    page,
    profile,
    resumePath: null,
    action: 'submit',
    userApprovedAt: new Date().toISOString(),
    onSubmitStarted: () => { throw new Error('https://careers.example.com/?token=mock-sensitive-value') },
  })
  assert.equal(result.status, 'awaiting_user_action')
  assert.match(result.detail, /No submit action was started/)
  assert.equal(result.detail.includes('mock-sensitive-value'), false)
  assert.equal(await page.evaluate(() => (window as Window & { submitted?: boolean }).submitted), undefined)
})
