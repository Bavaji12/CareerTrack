import type { SupabaseClient } from 'npm:@supabase/supabase-js@2'
import {
  canonicalizeJobUrl,
  parseCareerFeed,
  unavailableJobDiscoveryAdapters,
  type CareerFeedSource,
  type JobDiscoveryAdapter,
  type JobProviderId,
} from './jobProviders.ts'
import { matchesJobPreferences } from './jobPreferences.ts'

const FETCH_TIMEOUT_MS = 8_000
const MAX_FEED_BYTES = 1_500_000
const MAX_ROBOTS_BYTES = 100_000
const MAX_CONCURRENT_SOURCES = 4
const ROBOTS_USER_AGENT = 'careertrackjobdiscovery/1.0'

export const companyCareerFeedAdapter: JobDiscoveryAdapter = {
  provider: 'company_careers',
  async discoverJobs({ source, fetcher = fetch, checkRobots }) {
    if (!source) throw new Error('A configured career feed source is required.')
    const url = new URL(source.url)
    const allowed = checkRobots
      ? await checkRobots(url)
      : isAllowedByRobots(
        `${url.pathname}${url.search}`,
        await loadRobotsRules(url.origin, fetcher),
      )
    if (!allowed) throw new Error('robots.txt disallows this career source.')
    return parseCareerFeed(await fetchLimited(source.url, MAX_FEED_BYTES, fetcher), source)
  },
}

export const jobDiscoveryAdapters = {
  ...unavailableJobDiscoveryAdapters,
  company_careers: companyCareerFeedAdapter,
} satisfies Record<JobProviderId, JobDiscoveryAdapter>

export interface DiscoverySyncResult {
  sources_configured: boolean
  sources_checked: number
  sources_failed: number
  discovered: number
  duplicates: number
  errors: string[]
}

export async function syncCompanyCareerSources(
  supabase: SupabaseClient,
  userId: string,
  sources: CareerFeedSource[],
  preferences: Record<string, unknown> | null,
  fetcher: typeof fetch = fetch,
): Promise<DiscoverySyncResult> {
  const result: DiscoverySyncResult = {
    sources_configured: sources.length > 0,
    sources_checked: 0,
    sources_failed: 0,
    discovered: 0,
    duplicates: 0,
    errors: [],
  }
  if (!sources.length) return result

  const robotsCache = new Map<string, Promise<RobotsRule[]>>()
  const checkRobots = async (url: URL) => {
    let rules = robotsCache.get(url.origin)
    if (!rules) {
      rules = loadRobotsRules(url.origin, fetcher)
      robotsCache.set(url.origin, rules)
    }
    return isAllowedByRobots(`${url.pathname}${url.search}`, await rules)
  }
  let nextSourceIndex = 0
  const sourceWorkers = Array.from(
    { length: Math.min(MAX_CONCURRENT_SOURCES, sources.length) },
    async () => {
      while (nextSourceIndex < sources.length) {
        const source = sources[nextSourceIndex++]
        result.sources_checked += 1
        try {
          const postings = await jobDiscoveryAdapters.company_careers.discoverJobs({
            source,
            fetcher,
            checkRobots,
          })
          let sourceDiscovered = 0
          let sourceDuplicates = 0
          for (const job of postings) {
            if (!matchesJobPreferences(job, preferences)) continue
            const canonicalUrl = canonicalizeJobUrl(job.application_url)
            const { data: existingByUrl, error: lookupError } = await supabase
              .from('discovered_jobs')
              .select('id')
              .eq('user_id', userId)
              .eq('canonical_url', canonicalUrl)
              .maybeSingle()
            if (lookupError) throw lookupError
            if (existingByUrl) {
              sourceDuplicates += 1
              continue
            }
            const { data: legacyExactUrl, error: legacyLookupError } = await supabase
              .from('discovered_jobs')
              .select('id')
              .eq('user_id', userId)
              .eq('application_url', job.application_url)
              .maybeSingle()
            if (legacyLookupError) throw legacyLookupError
            if (legacyExactUrl) {
              sourceDuplicates += 1
              continue
            }

            const { data: existingBySourceId, error: sourceLookupError } = await supabase
              .from('discovered_jobs')
              .select('id')
              .eq('user_id', userId)
              .eq('source_platform', job.source_platform)
              .eq('external_job_id', job.external_job_id)
              .maybeSingle()
            if (sourceLookupError) throw sourceLookupError
            if (existingBySourceId) {
              sourceDuplicates += 1
              continue
            }

            const { error: insertError } = await supabase.from('discovered_jobs').insert({
              user_id: userId,
              ...job,
              canonical_url: canonicalUrl,
              saved: false,
            })
            if (insertError?.code === '23505') {
              sourceDuplicates += 1
              continue
            }
            if (insertError) throw insertError
            sourceDiscovered += 1
          }
          result.discovered += sourceDiscovered
          result.duplicates += sourceDuplicates
        } catch (error) {
          result.sources_failed += 1
          const message = error instanceof Error
            ? error.message
            : error && typeof error === 'object' && 'message' in error
              ? String(error.message)
              : 'Unknown source error'
          result.errors.push(`${source.source_id}: ${message}`)
        }
      }
    }
  )
  await Promise.all(sourceWorkers)
  const healthySources = result.sources_checked - result.sources_failed
  const { error: statusError } = await supabase.from('connected_accounts').upsert({
    user_id: userId,
    provider: 'company_careers',
    account_identifier: sources.map(({ source_id }) => source_id).join(', ').slice(0, 500),
    connection_method: 'public_feed',
    connection_status: healthySources ? 'connected' : 'error',
    integration_available: true,
    last_attempted_at: new Date().toISOString(),
    ...(healthySources ? { last_synced_at: new Date().toISOString() } : {}),
    health_message: healthySources
      ? `Checked ${healthySources} public feed(s); added ${result.discovered} job(s), skipped ${result.duplicates} duplicate(s).`
      : '',
    error_status: result.errors.join('; ').slice(0, 500),
  }, { onConflict: 'user_id,provider' })
  if (statusError) throw statusError
  return result
}

interface RobotsRule {
  path: string
  allow: boolean
}

function isAllowedByRobots(path: string, rules: RobotsRule[]): boolean {
  const matching = rules
    .map((rule) => ({ ...rule, specificity: rule.path.replace(/[*$]/g, '').length }))
    .filter((rule) => {
      const anchored = rule.path.endsWith('$')
      const rawPath = anchored ? rule.path.slice(0, -1) : rule.path
      const pattern = rawPath
        .replace(/[.+?^${}()|[\]\\]/g, '\\$&')
        .replace(/\*/g, '.*')
      return new RegExp(`^${pattern}${anchored ? '$' : ''}`).test(path)
    })
    .sort((a, b) => b.specificity - a.specificity || Number(b.allow) - Number(a.allow))[0]
  return !matching || matching.allow
}

async function loadRobotsRules(origin: string, fetcher: typeof fetch): Promise<RobotsRule[]> {
  const { status, body } = await fetchText(`${origin}/robots.txt`, MAX_ROBOTS_BYTES, fetcher)
  if (status === 404) return []
  if (status < 200 || status >= 300) throw new Error(`robots.txt returned HTTP ${status}.`)
  const groups: Array<{ agents: string[]; rules: RobotsRule[] }> = []
  let agents: string[] = []
  let groupRules: RobotsRule[] = []
  const saveGroup = () => {
    if (agents.length) groups.push({ agents, rules: groupRules })
    agents = []
    groupRules = []
  }
  for (const rawLine of body.split(/\r?\n/)) {
    const line = rawLine.split('#', 1)[0].trim()
    const separator = line.indexOf(':')
    if (separator < 0) continue
    const key = line.slice(0, separator).trim().toLowerCase()
    const value = line.slice(separator + 1).trim()
    if (key === 'user-agent') {
      if (groupRules.length) {
        saveGroup()
      }
      agents.push(value.toLowerCase())
    } else if ((key === 'disallow' || key === 'allow') && agents.length && value) {
      groupRules.push({ path: value, allow: key === 'allow' })
    }
  }
  saveGroup()
  const matchingSpecificGroups = groups.filter(({ agents: groupAgents }) =>
    groupAgents.some((agent) => agent !== '*' && ROBOTS_USER_AGENT.includes(agent)),
  )
  if (matchingSpecificGroups.length) {
    const mostSpecificLength = Math.max(
      ...matchingSpecificGroups.flatMap(({ agents: groupAgents }) =>
        groupAgents.filter((agent) => agent !== '*' && ROBOTS_USER_AGENT.includes(agent)).map((agent) => agent.length),
      ),
    )
    return matchingSpecificGroups
      .filter(({ agents: groupAgents }) =>
        groupAgents.some((agent) => agent !== '*' && agent.length === mostSpecificLength && ROBOTS_USER_AGENT.includes(agent)),
      )
      .flatMap(({ rules }) => rules)
  }
  return groups.filter(({ agents: groupAgents }) => groupAgents.includes('*')).flatMap(({ rules }) => rules)
}

async function fetchLimited(url: string, maxBytes: number, fetcher: typeof fetch): Promise<string> {
  const { status, body } = await fetchText(url, maxBytes, fetcher)
  if (status < 200 || status >= 300) throw new Error(`Source returned HTTP ${status}.`)
  return body
}

async function fetchText(
  url: string,
  maxBytes: number,
  fetcher: typeof fetch,
): Promise<{ status: number; body: string }> {
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS)
  try {
    const response = await fetcher(url, {
      method: 'GET',
      redirect: 'error',
      signal: controller.signal,
      headers: {
        Accept: 'application/rss+xml, application/atom+xml, application/feed+json, application/json, text/html, application/xml, text/xml',
        'User-Agent': 'CareerTrackJobDiscovery/1.0 (+https://careertrack-by-bavaji.vercel.app)',
      },
    })
    if (response.status === 404) return { status: response.status, body: '' }
    if (!response.ok) return { status: response.status, body: '' }
    const contentLength = Number(response.headers.get('content-length') || 0)
    if (contentLength > maxBytes) throw new Error('Source response exceeds the configured size limit.')
    return { status: response.status, body: await readLimited(response, maxBytes) }
  } finally {
    clearTimeout(timeout)
  }
}

async function readLimited(response: Response, maxBytes: number): Promise<string> {
  if (!response.body) return ''
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.byteLength
    if (total > maxBytes) {
      await reader.cancel()
      throw new Error('Source response exceeds the configured size limit.')
    }
    chunks.push(value)
  }
  const combined = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    combined.set(chunk, offset)
    offset += chunk.byteLength
  }
  return new TextDecoder().decode(combined)
}
