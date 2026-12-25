import assert from 'node:assert/strict'
import test from 'node:test'
import {
  authorizeApplicationUrl,
  detectHumanVerification,
  evaluateApplicationForm,
  isOwnedResumeStoragePath,
  isPermittedWebSocketUrl,
  parseAuthorizedApplicationSites,
  verifySubmissionConfirmation,
  type FormFieldDescriptor,
  type VerifiedApplicationProfile,
} from '../supabase/functions/_shared/applicationExecution.ts'

const configuredSite = {
  host: 'careers.acme.com',
  provider: 'company_careers',
  automation_permitted: true,
  submission_permitted: true,
  path_prefixes: ['/jobs/'],
}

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

function field(
  partial: Partial<FormFieldDescriptor> & Pick<FormFieldDescriptor, 'id' | 'type' | 'label'>,
): FormFieldDescriptor {
  return {
    name: '',
    placeholder: '',
    autocomplete: '',
    required: false,
    visible: true,
    ...partial,
  }
}

test('only allows exact, explicitly approved company career host and path', () => {
  const sites = parseAuthorizedApplicationSites(JSON.stringify([configuredSite]))
  assert.equal(authorizeApplicationUrl('https://careers.acme.com/jobs/123', sites, 'submit').host, 'careers.acme.com')
  assert.throws(() => authorizeApplicationUrl('https://sub.careers.acme.com/jobs/123', sites, 'prepare'), /not explicitly approved/)
  assert.throws(() => authorizeApplicationUrl('https://careers.acme.com/account/login', sites, 'prepare'), /path prefixes/)
  const jobsPrefix = parseAuthorizedApplicationSites(JSON.stringify([{ ...configuredSite, path_prefixes: ['/jobs'] }]))
  assert.throws(() => authorizeApplicationUrl('https://careers.acme.com/jobs-extra/apply', jobsPrefix, 'prepare'), /path prefixes/)
  assert.throws(() => authorizeApplicationUrl('https://careers.acme.com/jobs/123', [
    { ...sites[0], submission_permitted: false },
  ], 'submit'), /preparation only/)
})

test('rejects wildcards, provider adapters without authorization, and unsafe site settings', () => {
  assert.throws(() => parseAuthorizedApplicationSites(JSON.stringify([{ ...configuredSite, host: '*.acme.test' }])))
  assert.throws(() => parseAuthorizedApplicationSites(JSON.stringify([{ ...configuredSite, host: '127.0.0.1' }])))
  assert.throws(() => parseAuthorizedApplicationSites(JSON.stringify([{ ...configuredSite, provider: 'linkedin' }])))
  assert.throws(() => parseAuthorizedApplicationSites(JSON.stringify([{ ...configuredSite, automation_permitted: false }])))
  assert.throws(() => parseAuthorizedApplicationSites(JSON.stringify([{ ...configuredSite, path_prefixes: [] }])))
  assert.throws(() => parseAuthorizedApplicationSites(JSON.stringify([{ ...configuredSite, submission_permitted: 'yes' }])))
  assert.throws(() => parseAuthorizedApplicationSites(JSON.stringify([{ ...configuredSite, path_prefixes: ['/jobs/../login'] }])))
})

test('only resolves resume objects under the owning user storage folder', () => {
  const userId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
  assert.equal(isOwnedResumeStoragePath(`${userId}/resume.pdf`, userId), true)
  assert.equal(isOwnedResumeStoragePath('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb/resume.pdf', userId), false)
  assert.equal(isOwnedResumeStoragePath(`${userId}/../other-user/resume.pdf`, userId), false)
})

test('only permits secure WebSockets to the exact approved career host', () => {
  assert.equal(isPermittedWebSocketUrl('wss://careers.acme.com/socket', 'careers.acme.com'), true)
  assert.equal(isPermittedWebSocketUrl('wss://attacker.example/socket', 'careers.acme.com'), false)
  assert.equal(isPermittedWebSocketUrl('ws://careers.acme.com/socket', 'careers.acme.com'), false)
  assert.equal(isPermittedWebSocketUrl('wss://careers.acme.com:8443/socket', 'careers.acme.com'), false)
})

test('maps only verified profile fields and blocks unanswered required or sensitive inputs', () => {
  const result = evaluateApplicationForm([
    field({ id: 'email', type: 'email', label: 'Email address', required: true }),
    field({ id: 'name', type: 'text', label: 'Full name', required: true }),
    field({ id: 'degree', type: 'text', label: 'Degree', required: true }),
    field({ id: 'employer', type: 'text', label: 'Previous employer' }),
    field({ id: 'certifications', type: 'text', label: 'Certifications' }),
    field({ id: 'work-auth', type: 'text', label: 'Are you legally authorized to work here?', required: true }),
    field({ id: 'question', type: 'textarea', label: 'Why do you want this role?' }),
    field({ id: 'unknown', type: 'text', label: 'Employee referral code', required: true }),
  ], profile, true)

  assert.deepEqual(result.mappings.map(({ fieldId }) => fieldId), ['email', 'name', 'degree', 'employer', 'certifications'])
  assert.equal(result.unanswered.length, 3)
  assert.equal(result.canSubmit, false)
  assert.ok(result.blockers.some((blocker) => blocker.includes('legally authorized')))
})

test('pauses on a required resume without a resume and on mandatory consent', () => {
  const missingResume = evaluateApplicationForm([
    field({ id: 'cv', type: 'file', label: 'Upload resume', required: true }),
  ], profile, false)
  assert.equal(missingResume.canSubmit, false)
  assert.ok(missingResume.blockers.some((blocker) => blocker.includes('no verified resume')))

  const consent = evaluateApplicationForm([
    field({ id: 'agree', type: 'checkbox', label: 'I agree to the terms and certify the information is accurate', required: true }),
  ], profile, true)
  assert.equal(consent.canSubmit, false)
  assert.ok(consent.blockers.length > 0)
})

test('does not authorize submission when a form has no verified fillable fields', () => {
  const empty = evaluateApplicationForm([], profile, true)
  const unsupportedOptional = evaluateApplicationForm([
    field({ id: 'optional', type: 'text', label: 'Optional referral code' }),
  ], profile, true)

  assert.equal(empty.canSubmit, false)
  assert.equal(unsupportedOptional.canSubmit, false)
  assert.ok(unsupportedOptional.blockers.some((blocker) => blocker.includes('No supported application fields')))
})

test('detects login and human-verification pages without attempting to solve them', () => {
  assert.match(detectHumanVerification('Please complete the reCAPTCHA challenge', 'https://careers.acme.com/jobs/1') || '', /CAPTCHA/)
  assert.match(detectHumanVerification('Enter the one-time verification code', 'https://careers.acme.com/jobs/1') || '', /OTP/)
  assert.match(detectHumanVerification('Sign in with your password', 'https://careers.acme.com/jobs/1') || '', /login/)
  assert.equal(detectHumanVerification('Application form', 'https://careers.acme.com/jobs/1'), null)
})

test('requires affirmative confirmation language and extracts only labeled references', () => {
  assert.deepEqual(verifySubmissionConfirmation('Your application has been submitted. Reference ID: ACME-1234'), {
    verified: true,
    reference: 'ACME-1234',
  })
  assert.deepEqual(verifySubmissionConfirmation('HTTP 200 OK'), { verified: false, reference: '' })
  assert.deepEqual(verifySubmissionConfirmation('Thank you for applying'), { verified: true, reference: '' })
  assert.deepEqual(verifySubmissionConfirmation('Your application has not been submitted.'), { verified: false, reference: '' })
  assert.deepEqual(verifySubmissionConfirmation(
    'Your application has been submitted.',
    'Your application has been submitted.',
  ), { verified: false, reference: '' })
})
