import assert from 'node:assert/strict'
import test from 'node:test'
import {
  runScheduledDiscovery,
  type ScheduledCampaignInput,
  type ScheduledDiscoveryDependencies,
  type ScheduledPreference,
} from '../supabase/functions/_shared/scheduledDiscovery.ts'

function preference(userId: string): ScheduledPreference {
  return {
    user_id: userId,
    search_frequency: 'Daily',
    daily_application_limit: 5,
    match_threshold: 75,
    preferred_locations: [],
    preferred_companies: [],
    job_titles: [],
    preferred_categories: [],
    employment_types: [],
    work_modes: [],
    preferred_skills: [],
  }
}

function dependencies(
  overrides: Partial<ScheduledDiscoveryDependencies> = {},
  created: ScheduledCampaignInput[] = [],
): ScheduledDiscoveryDependencies {
  return {
    claim: async () => true,
    hasActiveCampaign: async () => false,
    completeClaim: async () => true,
    discover: async () => ({
      sources_configured: false,
      sources_checked: 0,
      sources_failed: 0,
      discovered: 0,
      duplicates: 0,
      errors: [],
    }),
    getMatchThreshold: async () => null,
    getJobs: async () => [{ id: 'job-1', title: 'Frontend Engineer' }],
    createCampaign: async (input) => { created.push(input) },
    ...overrides,
  }
}

test('bounds large preference populations and continues after per-user partial failure', async () => {
  const candidates = Array.from({ length: 1_000 }, (_, index) => preference(`user-${index}`))
  const claimedUsers: string[] = []
  const released: Array<{ userId: string; completed: boolean }> = []
  const created: ScheduledCampaignInput[] = []
  const deps = dependencies({
    claim: async (userId) => {
      claimedUsers.push(userId)
      return true
    },
    completeClaim: async (userId, _claimId, completed) => {
      released.push({ userId, completed })
      return true
    },
    createCampaign: async (input) => {
      if (input.userId === 'user-0') throw new Error('simulated atomic campaign write failure')
      created.push(input)
    },
  }, created)

  const result = await runScheduledDiscovery(candidates, deps, { maxUsers: 5 })

  assert.equal(claimedUsers.length, 5)
  assert.equal(result.processed, 5)
  assert.equal(result.scheduledCampaigns, 4)
  assert.equal(created.length, 4)
  assert.deepEqual(released, [{ userId: 'user-0', completed: false }])
  assert.match(result.errors[0], /simulated atomic campaign write failure/)
  assert.deepEqual(created[0].jobIds, ['job-1'])
})

test('does not create duplicate campaigns when a claim is already held or a campaign is active', async () => {
  let creates = 0
  let completedClaims = 0
  const result = await runScheduledDiscovery(
    [preference('claimed'), preference('active')],
    dependencies({
      claim: async (userId) => userId !== 'claimed',
      hasActiveCampaign: async () => true,
      completeClaim: async (_userId, _claimId, completed) => {
        assert.equal(completed, true)
        completedClaims += 1
        return true
      },
      createCampaign: async () => { creates += 1 },
    }),
  )

  assert.equal(result.processed, 1)
  assert.equal(result.scheduledCampaigns, 0)
  assert.equal(completedClaims, 1)
  assert.equal(creates, 0)
})

test('continues past already claimed candidates to fill the bounded user batch', async () => {
  const attempted: string[] = []
  const scheduled: string[] = []
  const result = await runScheduledDiscovery(
    Array.from({ length: 8 }, (_, index) => preference(`user-${index}`)),
    dependencies({
      claim: async (userId) => {
        attempted.push(userId)
        return userId !== 'user-0' && userId !== 'user-1' && userId !== 'user-2'
      },
      createCampaign: async (input) => { scheduled.push(input.userId) },
    }),
    { maxUsers: 3 },
  )

  assert.equal(result.processed, 3)
  assert.deepEqual(attempted, ['user-0', 'user-1', 'user-2', 'user-3', 'user-4', 'user-5'])
  assert.deepEqual(scheduled, ['user-3', 'user-4', 'user-5'])
})

test('ignores manual campaigns and reports claim-release failures without aborting the batch', async () => {
  const result = await runScheduledDiscovery(
    [{ ...preference('manual'), search_frequency: 'Manual campaign' }, preference('broken'), preference('next')],
    dependencies({
      claim: async () => true,
      getJobs: async (userId) => {
        if (userId === 'broken') throw new Error('job query failed')
        return []
      },
      completeClaim: async (_userId, _claimId, completed) => completed,
    }),
  )

  assert.equal(result.processed, 2)
  assert.equal(result.scheduledCampaigns, 1)
  assert.match(result.errors.join('\n'), /broken: job query failed/)
  assert.match(result.errors.join('\n'), /claim could not be released/)
})
