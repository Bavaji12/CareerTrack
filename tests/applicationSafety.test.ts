import assert from 'node:assert/strict'
import test from 'node:test'
import {
  requiresManualApplicationConfirmation,
  requiresTrustedSubmissionAttestation,
} from '../src/lib/applicationSafety.ts'

test('system submission status is distinct from manual user confirmation', () => {
  assert.equal(requiresTrustedSubmissionAttestation('Application Submitted'), true)
  assert.equal(requiresTrustedSubmissionAttestation('Applied'), false)
  assert.equal(requiresManualApplicationConfirmation('Applied'), true)
  assert.equal(requiresManualApplicationConfirmation('Application Submitted'), false)
  assert.equal(requiresManualApplicationConfirmation('Interested'), false)
})
