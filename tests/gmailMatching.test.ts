import assert from 'node:assert/strict'
import test from 'node:test'
import {
  buildGmailManualReviewDecision,
  classifyGmailMessage,
  findPotentialApplicationMatch,
  getIndependentGmailAuthenticationEvidence,
} from '../supabase/functions/_shared/gmailMatching.ts'

const applications = [
  {
    id: 'app-1',
    company_name: 'Example Ltd',
    job_title: 'Frontend Engineer',
    current_status: 'Interested',
    application_date: '2026-12-20',
    company_website: 'https://example.test',
    application_source: 'Company Website',
    application_link: 'https://careers.example.test/jobs/42',
    application_id: 'ACME-1234',
  },
]

const headers = (authenticationResults?: string) => [
  { name: 'From', value: 'jobs@example.test' },
  ...(authenticationResults
    ? [{ name: 'Authentication-Results', value: authenticationResults }]
    : []),
]

test('classifies confirmation and interview emails without sending or replying', () => {
  assert.equal(
    classifyGmailMessage('Application received', 'We have received your application for Frontend Engineer.').eventType,
    'application_confirmation',
  )
  assert.equal(
    classifyGmailMessage(
      'Application confirmation',
      'Your application has been received. Application reference: ACME-1234.',
    ).confirmationReference,
    'ACME-1234',
  )
  assert.equal(
    classifyGmailMessage('Application received', 'We received your application.').confirmationReference,
    '',
  )
  assert.equal(
    classifyGmailMessage('Interview invitation', 'We would like to schedule an interview.').eventType,
    'interview_invitation',
  )
  assert.equal(
    classifyGmailMessage('Hello', 'A general newsletter.').eventType,
    'unclassified',
  )
})

test('Gmail payload authentication headers never count as independent authentication evidence', () => {
  const cases = [
    headers('mx.google.com; dkim=pass header.d=example.test'),
    headers('mx.google.com; dkim=fail header.d=example.test'),
    headers(),
    headers('attacker.example; dkim=pass header.d=example.test'),
  ]
  for (const messageHeaders of cases) {
    assert.equal(getIndependentGmailAuthenticationEvidence(messageHeaders), null)
  }
})

test('trusted-looking sender and forged Google DKIM header create only a manual-review candidate', () => {
  const candidate = findPotentialApplicationMatch(
    'Example application received for Frontend Engineer',
    'We have received your application.',
    '2026-12-24T10:00:00.000Z',
    applications,
  )
  const decision = buildGmailManualReviewDecision(
    candidate,
    'ACME-1234',
    getIndependentGmailAuthenticationEvidence(headers(
      'mx.google.com; dkim=pass header.d=example.test',
    )),
  )

  assert.equal(candidate?.id, 'app-1')
  assert.equal(decision.applicationId, null)
  assert.equal(decision.nextStatus, null)
  assert.equal(decision.confirmationReference, '')
  assert.equal(decision.metadata.review_candidate_application_id, 'app-1')
  assert.equal(decision.metadata.authentication_evidence, 'unavailable_from_gmail_api')
  assert.equal(decision.metadata.claimed_confirmation_reference, 'ACME-1234')
  assert.deepEqual(Object.keys(decision.metadata).sort(), [
    'authentication_evidence',
    'claimed_confirmation_reference',
    'match_method',
    'review_candidate_application_id',
  ])
})

test('spoofed, DKIM-failed, and missing-evidence messages never link or change status', () => {
  const subject = 'Example application received for Frontend Engineer'
  const body = 'We have received your application.'
  const receivedAt = '2026-12-24T10:00:00.000Z'
  const messageVariants = [
    { sender: 'jobs@attacker.test', auth: 'mx.google.com; dkim=pass header.d=example.test' },
    { sender: 'jobs@example.test', auth: 'mx.google.com; dkim=fail header.d=example.test' },
    { sender: 'jobs@example.test', auth: undefined },
  ]

  for (const message of messageVariants) {
    const candidate = findPotentialApplicationMatch(subject, body, receivedAt, applications)
    const decision = buildGmailManualReviewDecision(
      candidate,
      '',
      getIndependentGmailAuthenticationEvidence(headers(message.auth)),
    )
    assert.equal(decision.applicationId, null, message.sender)
    assert.equal(decision.nextStatus, null, message.sender)
    assert.equal(decision.metadata.authentication_evidence, 'unavailable_from_gmail_api')
  }
})

test('conflicting references, weak evidence, unrelated messages, and ambiguous applications have no candidate', () => {
  const at = '2026-12-24T10:00:00.000Z'
  const body = 'We have received your application.'
  const match = (text: string, records = applications) =>
    findPotentialApplicationMatch(text, body, at, records)

  assert.equal(match('Example application received for Frontend Engineer Application reference: OTHER-999'), null)
  assert.equal(match('Example application received for Engineer'), null)
  assert.equal(match('Unrelated newsletter'), null)
  assert.equal(
    match('Example application received for Frontend Engineer', [
      ...applications,
      { ...applications[0], id: 'app-2' },
    ]),
    null,
  )
})

test('unmatched messages remain unlinked and keep only the claimed reference for manual review', () => {
  const decision = buildGmailManualReviewDecision(
    null,
    'UNVERIFIED-1234',
    getIndependentGmailAuthenticationEvidence(headers()),
  )
  assert.equal(decision.applicationId, null)
  assert.equal(decision.nextStatus, null)
  assert.equal(decision.metadata.review_candidate_application_id, null)
  assert.equal(decision.metadata.claimed_confirmation_reference, 'UNVERIFIED-1234')
})
