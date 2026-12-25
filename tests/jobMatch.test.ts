import assert from 'node:assert/strict'
import test from 'node:test'
import { evaluateJobMatch } from '../supabase/functions/_shared/jobMatch.ts'

test('scores only skills present in verified profile data', () => {
  const result = evaluateJobMatch({
    requiredSkills: ['React', 'TypeScript'],
    profileSkills: ['react'],
    profileLocation: '',
    jobLocation: '',
    projectSkills: [],
  })

  assert.equal(result.score, 50)
  assert.deepEqual(result.matchingSkills, ['React'])
  assert.deepEqual(result.missingSkills, ['TypeScript'])
  assert.equal(result.eligibilityStatus, 'Unknown')
})

test('reports zero score when job and profile have no comparable evidence', () => {
  const result = evaluateJobMatch({
    requiredSkills: [],
    profileSkills: [],
    profileLocation: '',
    jobLocation: '',
    projectSkills: [],
  })

  assert.equal(result.score, 0)
  assert.equal(result.availableWeight, 0)
})

test('includes matching project technologies in the transparent score', () => {
  const result = evaluateJobMatch({
    requiredSkills: ['Node.js', 'PostgreSQL'],
    profileSkills: [],
    profileLocation: 'Remote',
    jobLocation: 'Remote - India',
    projectSkills: ['node.js'],
  })

  assert.equal(result.score, 21)
  assert.deepEqual(result.availableWeights, { skills: 60, location: 10, projectRelevance: 15 })
})
