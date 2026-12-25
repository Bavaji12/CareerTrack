import assert from 'node:assert/strict'
import test from 'node:test'
import { calculateProfileCompletion } from '../src/lib/profileCompletion.ts'

test('profile completion uses only genuinely populated fields', () => {
  assert.equal(calculateProfileCompletion({}).percentage, 0)
  assert.equal(calculateProfileCompletion({
    full_name: 'N/A',
    email: 'unknown',
  }).percentage, 0)
  assert.deepEqual(calculateProfileCompletion({
    full_name: 'Taylor Example',
    email: 'taylor@example.test',
  }), { completed: 2, total: 11, percentage: 18 })
  assert.equal(calculateProfileCompletion({
    full_name: 'Taylor',
    email: 'taylor@example.test',
    phone: '+91 99999',
    college: 'Example University',
    graduation_batch: '2027',
    target_role: 'SDE',
    headline: 'Engineer',
    location: 'India',
    linkedin_url: 'https://linkedin.com/in/taylor',
    github_url: 'https://github.com/taylor',
    portfolio_url: 'https://example.test',
  }).percentage, 100)
})
