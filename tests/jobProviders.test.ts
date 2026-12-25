import assert from 'node:assert/strict'
import test from 'node:test'
import {
  applicationAdapters,
  canonicalizeJobUrl,
  JOB_PROVIDER_AVAILABILITY,
  parseCareerFeed,
  parseCareerFeedSources,
  unavailableJobDiscoveryAdapters,
} from '../supabase/functions/_shared/jobProviders.ts'

const source = {
  source_id: 'example-careers',
  url: 'https://careers.example.com/jobs',
  company_name: 'Example Ltd',
}

test('normalizes a public JobPosting JSON-LD record', () => {
  const jobs = parseCareerFeed(`<html><script type="application/ld+json">
    {"@context":"https://schema.org","@type":"JobPosting","identifier":{"value":"req-42"},
    "title":"Frontend Engineer","description":"<p>Build accessible apps</p>",
    "hiringOrganization":{"name":"Example Ltd"},"employmentType":"FULL_TIME",
    "jobLocation":{"address":{"addressLocality":"Pune","addressCountry":"IN"}},
    "skills":["React","TypeScript"],"jobLocationType":"TELECOMMUTE","url":"javascript:alert(1)",
    "validThrough":"2027-01-10"}
  </script></html>`, source)

  assert.equal(jobs.length, 1)
  assert.equal(jobs[0].external_job_id, 'example-careers:req-42')
  assert.equal(jobs[0].company, 'Example Ltd')
  assert.equal(jobs[0].location, 'Pune, IN')
  assert.equal(jobs[0].work_mode, 'Remote')
  assert.equal(jobs[0].job_type, 'Full-Time')
  assert.equal(jobs[0].description, 'Build accessible apps')
  assert.deepEqual(jobs[0].required_skills, ['React', 'TypeScript'])
  assert.equal(jobs[0].application_url, source.url)
})

test('parses RSS, Atom, and JSON Feed entries without inventing missing company data', () => {
  const rss = parseCareerFeed('<rss><channel><item><title>Backend Engineer</title><link>https://careers.example.com/jobs/2</link><guid>2</guid><description><![CDATA[<b>Build services</b>]]></description></item></channel></rss>', source)
  assert.equal(rss.length, 1)
  assert.equal(rss[0].title, 'Backend Engineer')
  assert.equal(rss[0].company, 'Example Ltd')
  assert.equal(rss[0].description, 'Build services')

  const atom = parseCareerFeed('<feed><entry><title>QA Engineer</title><id>qa-3</id><link href="https://careers.example.com/jobs/3"/></entry></feed>', source)
  assert.equal(atom[0].external_job_id, 'example-careers:qa-3')
  assert.equal(atom[0].application_url, 'https://careers.example.com/jobs/3')

  const jsonFeed = parseCareerFeed(JSON.stringify({
    version: 'https://jsonfeed.org/version/1.1',
    items: [{ id: 'job-4', title: 'Data Analyst', url: 'https://careers.example.com/jobs/4', content_text: 'Analyze data' }],
  }), source)
  assert.equal(jsonFeed[0].title, 'Data Analyst')
  assert.equal(jsonFeed[0].description, 'Analyze data')
})

test('validates operator-configured career sources as public HTTPS URLs', () => {
  assert.equal(parseCareerFeedSources(JSON.stringify([source])).length, 1)
  for (const url of [
    'http://careers.example.com/jobs',
    'https://localhost/jobs',
    'https://service.internal./jobs',
    'https://127.0.0.1/jobs',
    'https://careers.example.com:8443/jobs',
    'https://user:pass@careers.example.com/jobs',
  ]) {
    assert.throws(() => parseCareerFeedSources(JSON.stringify([{ ...source, url }])))
  }
  assert.throws(() => parseCareerFeedSources('{not-json'))
})

test('canonicalizes tracking-only URL differences for deduplication', () => {
  assert.equal(
    canonicalizeJobUrl('https://Careers.Example.com/jobs/42/?utm_source=feed&ref=board'),
    'https://careers.example.com/jobs/42',
  )
})

test('application adapters are explicit manual handoffs, never fake submissions', () => {
  for (const provider of JOB_PROVIDER_AVAILABILITY) {
    const handoff = applicationAdapters[provider.provider].prepareHandoff('https://example.com/apply')
    assert.equal(handoff.submissionSupported, false)
    assert.equal(handoff.userActionRequired, true)
    assert.equal(handoff.applicationUrl, 'https://example.com/apply')
  }
})

test('unavailable job boards fail explicitly instead of returning empty success results', async () => {
  for (const adapter of Object.values(unavailableJobDiscoveryAdapters)) {
    await assert.rejects(() => adapter.discoverJobs({}), /authorized|authorization|configured|partner/i)
  }
})
