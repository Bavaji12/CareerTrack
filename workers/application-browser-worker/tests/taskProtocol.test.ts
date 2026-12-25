import assert from 'node:assert/strict'
import { generateKeyPairSync, randomUUID } from 'node:crypto'
import test from 'node:test'
import type { AuthorizedApplicationSite, VerifiedApplicationProfile } from '../../../supabase/functions/_shared/applicationExecution.ts'
import {
  claimBrowserTaskNonce,
  isBrowserTaskResult,
  requireBrowserExecutionClaim,
  signBrowserTask,
  validateBrowserTaskResult,
  verifyBrowserTask,
  type BrowserTaskInstruction,
} from '../src/taskProtocol.ts'

const { privateKey, publicKey } = generateKeyPairSync('ed25519')
const site: AuthorizedApplicationSite = {
  host: 'careers.example.com',
  provider: 'company_careers',
  automation_permitted: true,
  submission_permitted: true,
  path_prefixes: ['/jobs'],
}
const profile: VerifiedApplicationProfile = {
  fullName: 'Taylor Example',
  email: 'taylor@example.test',
  phone: '',
  location: '',
  linkedinUrl: '',
  githubUrl: '',
  portfolioUrl: '',
  degree: '',
  institution: '',
  graduationYear: '',
  skills: '',
  experienceCompany: '',
  experienceTitle: '',
  certifications: '',
}

function instruction(overrides: Partial<BrowserTaskInstruction> = {}): BrowserTaskInstruction {
  const now = Date.now()
  return {
    version: 1,
    taskId: randomUUID(),
    userId: randomUUID(),
    nonce: randomUUID(),
    issuedAt: now,
    expiresAt: now + 60_000,
    applicationUrl: 'https://careers.example.com/jobs/42',
    site,
    action: 'prepare',
    userApprovedAt: null,
    executionToken: 'c'.repeat(64),
    submissionToken: null,
    callbackUrl: 'https://trusted-worker:3002/authorize-submit',
    profile,
    resume: {
      fileName: 'resume.pdf',
      fileType: 'application/pdf',
      base64: Buffer.from('%PDF-1.4 test').toString('base64'),
    },
    ...overrides,
  }
}

test('accepts a signed, scoped preparation instruction and rejects tampering', () => {
  const task = instruction()
  const signed = signBrowserTask(task, privateKey)
  assert.equal(verifyBrowserTask(signed, publicKey, [site]).taskId, task.taskId)

  assert.throws(
    () => verifyBrowserTask({ ...signed, instruction: { ...task, applicationUrl: 'https://evil.example/jobs/1' } }, publicKey, [site]),
    /signature is invalid/,
  )
})

test('rejects unsigned, expired, replay-ready unauthorized destinations, and injected secrets', () => {
  const task = instruction()
  assert.throws(() => verifyBrowserTask({ instruction: task, signature: 'invalid' }, publicKey, [site]), /signature/)
  assert.throws(
    () => verifyBrowserTask(signBrowserTask(instruction({ expiresAt: Date.now() - 1 }), privateKey), publicKey, [site]),
    /expired/,
  )
  assert.throws(
    () => verifyBrowserTask(signBrowserTask(instruction({ applicationUrl: 'https://evil.example/jobs/1' }), privateKey), publicKey, [site]),
    /not explicitly approved/,
  )
  assert.throws(
    () => verifyBrowserTask(signBrowserTask(instruction({ executionToken: 'short' }), privateKey), publicKey, [site]),
    /one-time execution credential/,
  )
  const withSecret = { ...task, refreshToken: 'must-not-be-present' }
  assert.throws(
    () => verifyBrowserTask({
      instruction: withSecret,
      signature: signBrowserTask(withSecret, privateKey).signature,
    }, publicKey, [site]),
    /unexpected field/,
  )
})

test('submission instructions require site permission, user approval, and a task-scoped token', () => {
  const approved = instruction({
    action: 'submit',
    userApprovedAt: new Date().toISOString(),
    submissionToken: 'a'.repeat(64),
  })
  assert.equal(verifyBrowserTask(signBrowserTask(approved, privateKey), publicKey, [site]).action, 'submit')

  assert.throws(
    () => verifyBrowserTask(signBrowserTask(instruction({
      action: 'submit',
      userApprovedAt: null,
      submissionToken: null,
    }), privateKey), publicKey, [site]),
    /per-application submission approval/,
  )
  assert.throws(
    () => verifyBrowserTask(signBrowserTask(approved, privateKey), publicKey, [{
      ...site,
      submission_permitted: false,
    }]),
    /not in the runner allowlist/,
  )
})

test('preparation instructions cannot carry a submission token or extra credential fields', () => {
  const task = instruction({ submissionToken: 'b'.repeat(64) })
  assert.throws(
    () => verifyBrowserTask(signBrowserTask(task, privateKey), publicKey, [site]),
    /cannot carry submission credentials/,
  )
})

test('execution nonces are single-use and expired nonces are pruned', () => {
  const replayed = new Map<string, number>()
  assert.equal(claimBrowserTaskNonce(replayed, 'nonce-1', 2_000, 1_000), true)
  assert.equal(claimBrowserTaskNonce(replayed, 'nonce-1', 3_000, 1_000), false)
  assert.equal(claimBrowserTaskNonce(replayed, 'nonce-2', 3_000, 2_000), true)
  assert.equal(replayed.has('nonce-1'), false)
})

test('replay protection fails closed when the durable claim is denied or unavailable', async () => {
  await assert.rejects(
    requireBrowserExecutionClaim(async () => false),
    /replay claim was rejected/,
  )
  await assert.rejects(
    requireBrowserExecutionClaim(async () => { throw new Error('database unavailable') }),
    /replay protection is unavailable/,
  )
  await assert.doesNotReject(requireBrowserExecutionClaim(async () => true))
})

test('accepts bounded runner results and rejects injected fields or oversized page content', () => {
  const result = {
    taskId: randomUUID(),
    status: 'awaiting_user_action',
    confirmationVerified: false,
    formFields: [{ id: 'email', label: 'Email address', required: true, mapped: true }],
    unansweredFields: [{ fieldId: 'question', label: 'Work authorization', required: true }],
    confirmationReference: '',
    detail: 'The application needs user review.',
  }
  assert.equal(isBrowserTaskResult(result), true)
  assert.equal(validateBrowserTaskResult(result, result.taskId), result)
  assert.throws(() => validateBrowserTaskResult(result, randomUUID()), /different task/)
  assert.equal(isBrowserTaskResult({
    ...result,
    status: 'submitted',
    confirmationVerified: false,
  }), false)
  assert.equal(isBrowserTaskResult({
    ...result,
    status: 'submitted',
    confirmationVerified: true,
  }), true)
  assert.equal(isBrowserTaskResult({
    ...result,
    formFields: [{ ...result.formFields[0], accessToken: 'unexpected' }],
  }), false)
  assert.equal(isBrowserTaskResult({
    ...result,
    unansweredFields: [{ ...result.unansweredFields[0], label: 'x'.repeat(501) }],
  }), false)
  assert.equal(isBrowserTaskResult({ ...result, confirmationReference: 'not a safe ref' }), false)
  assert.equal(isBrowserTaskResult({
    ...result,
    formFields: Array.from({ length: 201 }, (_, index) => ({
      id: `field-${index}`,
      label: 'Field',
      required: false,
      mapped: false,
    })),
  }), false)
})
