import assert from 'node:assert/strict'
import test from 'node:test'
import { syncCompanyCareerSources } from '../supabase/functions/_shared/careerFeedDiscovery.ts'

const source = {
  source_id: 'example-careers',
  url: 'https://careers.example.com/jobs.xml',
  company_name: 'Example Ltd',
}
const rss = '<rss><channel><item><title>Frontend Engineer</title><link>https://careers.example.com/jobs/42?utm_source=feed</link><guid>job-42</guid><description>Join our team</description></item></channel></rss>'

class MockSupabase {
  jobs: Array<Record<string, unknown>> = []
  connections: Record<string, unknown>[] = []
  failInsertForSourceId: string | null = null

  from(table: string) {
    if (table === 'discovered_jobs') {
      return {
        select: () => {
          const filters: Record<string, unknown> = {}
          const query = {
            eq: (column: string, value: unknown) => {
              filters[column] = value
              return query
            },
            maybeSingle: async () => ({
              data: this.jobs.find((job) => Object.entries(filters).every(([key, value]) => job[key] === value)) || null,
              error: null,
            }),
          }
          return query
        },
        insert: async (job: Record<string, unknown>) => {
          if (this.failInsertForSourceId && String(job.external_job_id).startsWith(`${this.failInsertForSourceId}:`)) {
            return { error: { code: 'XX000', message: 'simulated database write failure' } }
          }
          this.jobs.push(job)
          return { error: null }
        },
      }
    }
    return {
      upsert: async (connection: Record<string, unknown>) => {
        this.connections.push(connection)
        return { error: null }
      },
    }
  }
}

function mockFetch(disallow = ''): typeof fetch {
  return async (input) => {
    const url = String(input)
    if (url.endsWith('/robots.txt')) {
      return new Response(`User-agent: *\n${disallow}`, { status: 200 })
    }
    return new Response(rss, { status: 200, headers: { 'Content-Type': 'application/rss+xml' } })
  }
}

test('sync stores normalized jobs and skips canonical duplicates on later runs', async () => {
  const db = new MockSupabase()
  const first = await syncCompanyCareerSources(
    db as never,
    'user-1',
    [source],
    { preferred_locations: ['Pune'], preferred_skills: ['TypeScript'] },
    mockFetch(),
  )
  assert.equal(first.discovered, 1)
  assert.equal(first.sources_failed, 0)
  assert.equal(db.jobs[0].canonical_url, 'https://careers.example.com/jobs/42')
  assert.deepEqual(db.jobs[0].required_skills, [])

  const second = await syncCompanyCareerSources(db as never, 'user-1', [source], null, mockFetch())
  assert.equal(second.discovered, 0)
  assert.equal(second.duplicates, 1)
  assert.equal(db.jobs.length, 1)
  assert.equal(db.connections.at(-1)?.connection_status, 'connected')
})

test('sync refuses a source path disallowed by robots.txt', async () => {
  const db = new MockSupabase()
  const blocked = { ...source, url: 'https://careers.example.com/private/jobs.xml' }
  const result = await syncCompanyCareerSources(
    db as never,
    'user-1',
    [blocked],
    null,
    mockFetch('Disallow: /private/'),
  )
  assert.equal(result.sources_failed, 1)
  assert.match(result.errors[0], /robots\.txt disallows/)
  assert.equal(db.jobs.length, 0)
  assert.equal(db.connections[0].connection_status, 'error')
})

test('sync applies a provider-specific robots rule ahead of the wildcard group', async () => {
  const db = new MockSupabase()
  const result = await syncCompanyCareerSources(
    db as never,
    'user-1',
    [source],
    null,
    mockFetch('Allow: /\nUser-agent: CareerTrackJobDiscovery\nDisallow: /jobs.xml'),
  )
  assert.equal(result.sources_failed, 1)
  assert.match(result.errors[0], /robots\.txt disallows/)
  assert.equal(db.jobs.length, 0)
})

test('sync does not follow redirects or accept a failed source response', async () => {
  const db = new MockSupabase()
  const fetcher: typeof fetch = async () => new Response(null, { status: 302, headers: { Location: 'https://other.example/jobs' } })
  const result = await syncCompanyCareerSources(db as never, 'user-1', [source], null, fetcher)
  assert.equal(result.sources_failed, 1)
  assert.match(result.errors[0], /robots\.txt returned HTTP 302/)
})

test('processes a bounded number of feeds concurrently and retains successful feeds after a partial failure', async () => {
  const db = new MockSupabase()
  const sources = Array.from({ length: 9 }, (_, index) => ({
    source_id: `company-${index}`,
    url: `https://careers-${index}.example.com/jobs.xml`,
    company_name: `Company ${index}`,
  }))
  let activeRequests = 0
  let maximumConcurrentRequests = 0
  const fetcher: typeof fetch = async (input) => {
    const url = new URL(String(input))
    activeRequests += 1
    maximumConcurrentRequests = Math.max(maximumConcurrentRequests, activeRequests)
    await new Promise((resolve) => setTimeout(resolve, 2))
    activeRequests -= 1
    if (url.pathname === '/robots.txt') return new Response('User-agent: *\n', { status: 200 })
    if (url.hostname === 'careers-3.example.com') return new Response('unavailable', { status: 503 })
    return new Response(
      `<rss><channel><item><title>Frontend Engineer</title><link>https://${url.hostname}/jobs/${url.hostname}</link><guid>${url.hostname}</guid></item></channel></rss>`,
      { status: 200, headers: { 'Content-Type': 'application/rss+xml' } },
    )
  }

  const result = await syncCompanyCareerSources(db as never, 'user-1', sources, null, fetcher)

  assert.equal(result.sources_checked, 9)
  assert.equal(result.sources_failed, 1)
  assert.equal(result.discovered, 8)
  assert.equal(db.jobs.length, 8)
  assert.ok(maximumConcurrentRequests <= 4)
  assert.ok(maximumConcurrentRequests > 1)
})

test('reports a database insert failure while keeping other source writes and health status intact', async () => {
  const db = new MockSupabase()
  db.failInsertForSourceId = 'failed-write'
  const sources = [
    { ...source, source_id: 'failed-write' },
    { ...source, source_id: 'successful-write' },
  ]
  const result = await syncCompanyCareerSources(
    db as never,
    'user-1',
    sources,
    null,
    mockFetch(),
  )

  assert.equal(result.sources_checked, 2)
  assert.equal(result.sources_failed, 1)
  assert.equal(result.discovered, 1)
  assert.equal(db.jobs.length, 1)
  assert.match(result.errors[0], /simulated database write failure/)
  assert.equal(db.connections[0].connection_status, 'connected')
})
