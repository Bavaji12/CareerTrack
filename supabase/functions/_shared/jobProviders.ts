export type JobProviderId =
  | 'linkedin'
  | 'naukri'
  | 'unstop'
  | 'internshala'
  | 'indeed'
  | 'company_careers'

export interface CareerFeedSource {
  source_id: string
  url: string
  company_name?: string
}

export interface JobDiscoveryAdapter {
  provider: JobProviderId
  discoverJobs(input: {
    source?: CareerFeedSource
    fetcher?: typeof fetch
    checkRobots?: (url: URL) => Promise<boolean>
  }): Promise<NormalizedExternalJob[]>
}

function safeApplicationUrl(candidate: string, fallback: string): string {
  try {
    const url = new URL(candidate || fallback)
    if (
      url.protocol !== 'https:'
      || url.username
      || url.password
      || url.port
      || isUnroutableHostname(url.hostname)
    ) return fallback
    return url.toString()
  } catch {
    return fallback
  }
}

function stringList(value: unknown): string[] {
  const values = Array.isArray(value)
    ? value
    : typeof value === 'string'
      ? value.split(/[,;\n]/)
      : []
  return [...new Set(values.map(text).filter(Boolean))].slice(0, 100)
}

export interface NormalizedExternalJob {
  external_job_id: string
  title: string
  company: string
  location: string
  work_mode: string
  job_type: string
  required_skills: string[]
  description: string
  application_url: string
  source_platform: 'Company Website'
  deadline: string | null
}

export interface JobProviderAvailability {
  provider: JobProviderId
  name: string
  discovery: 'available' | 'partner_required' | 'not_configured'
  application: 'manual_handoff' | 'authorized_integration_required'
  detail: string
}

export interface ApplicationHandoff {
  provider: JobProviderId
  applicationUrl: string
  mode: 'manual'
  submissionSupported: false
  userActionRequired: true
  reason: string
}

export interface ApplicationAdapter {
  provider: JobProviderId
  prepareHandoff(applicationUrl: string): ApplicationHandoff
}

export const JOB_PROVIDER_AVAILABILITY: JobProviderAvailability[] = [
  {
    provider: 'linkedin',
    name: 'LinkedIn Jobs',
    discovery: 'partner_required',
    application: 'authorized_integration_required',
    detail: 'LinkedIn documents partner-restricted Talent Solutions APIs; this app has no approved partner access.',
  },
  {
    provider: 'naukri',
    name: 'Naukri',
    discovery: 'not_configured',
    application: 'authorized_integration_required',
    detail: 'No authorized job-seeker discovery or application API is configured.',
  },
  {
    provider: 'unstop',
    name: 'Unstop',
    discovery: 'not_configured',
    application: 'authorized_integration_required',
    detail: 'No public job-seeker API or authorized integration is configured.',
  },
  {
    provider: 'internshala',
    name: 'Internshala',
    discovery: 'not_configured',
    application: 'authorized_integration_required',
    detail: 'No public job-seeker API or authorized integration is configured.',
  },
  {
    provider: 'indeed',
    name: 'Indeed',
    discovery: 'partner_required',
    application: 'authorized_integration_required',
    detail: 'Indeed integrations require provider authorization; this app has no approved job-seeker feed/API.',
  },
  {
    provider: 'company_careers',
    name: 'Company career pages',
    discovery: 'available',
    application: 'manual_handoff',
    detail: 'Public, operator-approved RSS/Atom/JSON Feed or JobPosting JSON-LD sources are supported. Applications remain a manual handoff.',
  },
]

function unavailableDiscoveryAdapter(provider: Exclude<JobProviderId, 'company_careers'>): JobDiscoveryAdapter {
  const availability = JOB_PROVIDER_AVAILABILITY.find((item) => item.provider === provider)
  return {
    provider,
    async discoverJobs() {
      throw new Error(availability?.detail || `${provider} has no authorized discovery adapter configured.`)
    },
  }
}

export const unavailableJobDiscoveryAdapters = {
  linkedin: unavailableDiscoveryAdapter('linkedin'),
  naukri: unavailableDiscoveryAdapter('naukri'),
  unstop: unavailableDiscoveryAdapter('unstop'),
  internshala: unavailableDiscoveryAdapter('internshala'),
  indeed: unavailableDiscoveryAdapter('indeed'),
} satisfies Record<Exclude<JobProviderId, 'company_careers'>, JobDiscoveryAdapter>

export const applicationAdapters: Record<JobProviderId, ApplicationAdapter> =
  Object.fromEntries(JOB_PROVIDER_AVAILABILITY.map(({ provider }) => [
    provider,
    {
      provider,
      prepareHandoff(applicationUrl: string): ApplicationHandoff {
        return {
          provider,
          applicationUrl,
          mode: 'manual',
          submissionSupported: false,
          userActionRequired: true,
          reason: 'No authorized platform-specific submission integration is configured. Complete and confirm the application on the official site.',
        }
      },
    },
  ])) as Record<JobProviderId, ApplicationAdapter>

export function parseCareerFeedSources(raw: string | undefined): CareerFeedSource[] {
  if (!raw?.trim()) return []
  let value: unknown
  try {
    value = JSON.parse(raw)
  } catch {
    throw new Error('COMPANY_CAREER_SOURCES_JSON must be a valid JSON array.')
  }
  if (!Array.isArray(value)) throw new Error('COMPANY_CAREER_SOURCES_JSON must be a JSON array.')
  if (value.length > 8) throw new Error('At most 8 company career sources may be configured per installation.')

  return value.map((entry, index) => {
    if (!entry || typeof entry !== 'object') throw new Error(`Company career source ${index + 1} is invalid.`)
    const source = entry as Record<string, unknown>
    const sourceId = typeof source.source_id === 'string' ? source.source_id.trim() : ''
    const sourceUrl = typeof source.url === 'string' ? source.url.trim() : ''
    if (!sourceId || sourceId.length > 120) throw new Error(`Company career source ${index + 1} needs a source_id (max 120 characters).`)

    let parsedUrl: URL
    try {
      parsedUrl = new URL(sourceUrl)
    } catch {
      throw new Error(`Company career source ${index + 1} has an invalid URL.`)
    }
    if (
      parsedUrl.protocol !== 'https:'
      || parsedUrl.username
      || parsedUrl.password
      || parsedUrl.port
      || isUnroutableHostname(parsedUrl.hostname)
    ) {
      throw new Error(`Company career source ${index + 1} must be a public HTTPS URL without credentials or a custom port.`)
    }

    return {
      source_id: sourceId,
      url: parsedUrl.toString(),
      ...(typeof source.company_name === 'string' && source.company_name.trim()
        ? { company_name: source.company_name.trim().slice(0, 200) }
        : {}),
    }
  })
}

export function parseCareerFeed(body: string, source: CareerFeedSource): NormalizedExternalJob[] {
  const trimmed = body.trim()
  if (!trimmed) return []

  const json = parseJson(trimmed)
  if (json !== null) {
    const feedJobs = collectJsonFeedJobs(json, source)
    if (feedJobs.length) return feedJobs
    const postings = collectJsonPostings(json)
    return postings.map((posting, index) => normalizeJobPosting(posting, source, index)).filter(isNormalizedJob)
  }

  const jsonLd = [...body.matchAll(/<script\b[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script\s*>/gi)]
  const structuredJobs: NormalizedExternalJob[] = []
  for (const [, rawJson] of jsonLd) {
    const parsed = parseJson(decodeHtml(rawJson.trim()))
    if (parsed === null) continue
    for (const posting of collectJsonPostings(parsed)) {
      const normalized = normalizeJobPosting(posting, source, structuredJobs.length)
      if (isNormalizedJob(normalized)) structuredJobs.push(normalized)
    }
  }
  if (structuredJobs.length) return structuredJobs

  const items = [
    ...body.matchAll(/<(item|entry)\b[^>]*>([\s\S]*?)<\/\1\s*>/gi),
  ]
  return items.map(([, , xml], index) => normalizeFeedEntry(xml, source, index)).filter(isNormalizedJob)
}

export function canonicalizeJobUrl(value: string): string {
  try {
    const url = new URL(value)
    url.hash = ''
    for (const key of [...url.searchParams.keys()]) {
      if (/^(utm_|fbclid$|gclid$|ref$|source$)/i.test(key)) url.searchParams.delete(key)
    }
    url.hostname = url.hostname.toLowerCase()
    if (url.pathname.length > 1) url.pathname = url.pathname.replace(/\/+$/, '')
    return url.toString()
  } catch {
    return value.trim()
  }
}

function parseJson(value: string): unknown | null {
  try {
    return JSON.parse(value)
  } catch {
    return null
  }
}

function collectJsonPostings(value: unknown): Record<string, unknown>[] {
  const results: Record<string, unknown>[] = []
  const visit = (candidate: unknown) => {
    if (Array.isArray(candidate)) {
      candidate.forEach(visit)
      return
    }
    if (!candidate || typeof candidate !== 'object') return
    const object = candidate as Record<string, unknown>
    if (Array.isArray(object['@graph'])) object['@graph'].forEach(visit)
    const type = object['@type']
    const types = Array.isArray(type) ? type : [type]
    if (types.includes('JobPosting')) results.push(object)
    if (object.item && typeof object.item === 'object') visit(object.item)
    if (object.items) visit(object.items)
    if (object.data) visit(object.data)
    if (object.itemListElement && Array.isArray(object.itemListElement)) {
      object.itemListElement.forEach((item) => {
        if (item && typeof item === 'object') {
          const row = item as Record<string, unknown>
          visit(row.item || row)
        }
      })
    }
  }
  visit(value)
  return results
}

function collectJsonFeedJobs(value: unknown, source: CareerFeedSource): NormalizedExternalJob[] {
  if (!value || typeof value !== 'object' || !Array.isArray((value as Record<string, unknown>).items)) return []
  const items = (value as { items: unknown[] }).items
  return items.map((entry, index): Partial<NormalizedExternalJob> => {
    if (!entry || typeof entry !== 'object') return {}
    const item = entry as Record<string, unknown>
    const url = safeApplicationUrl(text(item.url) || text(item.external_url), source.url)
    return {
      external_job_id: prefixedJobId(source.source_id, text(item.id), url, index),
      title: text(item.title),
      company: source.company_name || text(item.company),
      location: text(item.location),
      work_mode: '',
      job_type: normalizeEmploymentType(text(item.employment_type) || text(item.employmentType)),
      required_skills: [],
      description: stripHtml(text(item.content_text) || text(item.content_html) || text(item.content)).slice(0, 20_000),
      application_url: url,
      source_platform: 'Company Website' as const,
      deadline: validDate(item.validThrough || item.deadline),
    }
  }).filter(isNormalizedJob)
}

function normalizeJobPosting(
  job: Record<string, unknown>,
  source: CareerFeedSource,
  index: number,
): Partial<NormalizedExternalJob> {
  const title = text(job.title)
  const companyObject = job.hiringOrganization
  const company = typeof companyObject === 'object' && companyObject
    ? text((companyObject as Record<string, unknown>).name)
    : ''
  const location = formatLocation(job.jobLocation)
  const type = Array.isArray(job.employmentType) ? job.employmentType.join(', ') : text(job.employmentType)
  const identifier = typeof job.identifier === 'object' && job.identifier
    ? text((job.identifier as Record<string, unknown>).value)
    : text(job.identifier)
  const url = safeApplicationUrl(text(job.url), source.url)
  return {
    external_job_id: prefixedJobId(source.source_id, identifier, url, index),
    title,
    company: company || source.company_name || '',
    location,
    work_mode: text(job.jobLocationType).toUpperCase() === 'TELECOMMUTE' ? 'Remote' : '',
    job_type: normalizeEmploymentType(type),
    required_skills: stringList(job.skills),
    description: stripHtml(text(job.description)).slice(0, 20_000),
    application_url: url,
    source_platform: 'Company Website',
    deadline: validDate(job.validThrough),
  }
}

function normalizeFeedEntry(xml: string, source: CareerFeedSource, index: number): Partial<NormalizedExternalJob> {
  const title = xmlTag(xml, 'title')
  const rawLink = xmlTag(xml, 'link') || xml.match(/<link\b[^>]*href=["']([^"']+)["']/i)?.[1] || ''
  const link = safeApplicationUrl(decodeHtml(rawLink), source.url)
  const id = xmlTag(xml, 'guid') || xmlTag(xml, 'id') || link
  const description = xmlTag(xml, 'content:encoded') || xmlTag(xml, 'content') || xmlTag(xml, 'description') || xmlTag(xml, 'summary')
  return {
    external_job_id: prefixedJobId(source.source_id, decodeHtml(id), link || source.url, index),
    title: decodeHtml(title),
    company: source.company_name || '',
    location: '',
    work_mode: '',
    job_type: '',
    required_skills: [],
    description: stripHtml(decodeHtml(description)).slice(0, 20_000),
    application_url: link,
    source_platform: 'Company Website',
    deadline: null,
  }
}

function xmlTag(xml: string, tag: string): string {
  const escaped = tag.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return xml.match(new RegExp(`<${escaped}\\b[^>]*>([\\s\\S]*?)<\\/${escaped}\\s*>`, 'i'))?.[1]?.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').trim() || ''
}

function formatLocation(value: unknown): string {
  const locations = Array.isArray(value) ? value : value ? [value] : []
  const parts: string[] = []
  for (const entry of locations) {
    if (!entry || typeof entry !== 'object') continue
    const location = entry as Record<string, unknown>
    const address = location.address && typeof location.address === 'object'
      ? location.address as Record<string, unknown>
      : location
    const textValue = [address.addressLocality, address.addressRegion, address.addressCountry]
      .map(text)
      .filter(Boolean)
      .join(', ')
    if (textValue && !parts.includes(textValue)) parts.push(textValue)
  }
  return parts.join(' / ')
}

function normalizeEmploymentType(value: string): string {
  const normalized = value.toLowerCase()
  if (normalized.includes('intern')) return 'Internship'
  if (normalized.includes('contract') || normalized.includes('temporary')) return 'Contract'
  if (normalized.includes('full')) return 'Full-Time'
  if (normalized.includes('part')) return 'Part-time'
  return ''
}

function validDate(value: unknown): string | null {
  const candidate = text(value)
  if (!candidate) return null
  const date = new Date(candidate)
  return Number.isNaN(date.valueOf()) ? null : date.toISOString()
}

function text(value: unknown): string {
  if (typeof value === 'string' || typeof value === 'number') return String(value).trim()
  if (value && typeof value === 'object' && '@value' in value) return text((value as { '@value': unknown })['@value'])
  return ''
}

function stripHtml(value: string): string {
  return decodeHtml(value.replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim()
}

function decodeHtml(value: string): string {
  return value
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/&#(\d+);/g, (_match, code: string) => String.fromCodePoint(Number(code)))
    .replace(/&#x([\da-f]+);/gi, (_match, code: string) => String.fromCodePoint(Number.parseInt(code, 16)))
}

function prefixedJobId(sourceId: string, identifier: string, url: string, index: number): string {
  return `${sourceId}:${identifier || canonicalizeJobUrl(url) || index}`.slice(0, 500)
}

function isNormalizedJob(job: Partial<NormalizedExternalJob>): job is NormalizedExternalJob {
  return Boolean(job.title && job.company && job.application_url && job.external_job_id)
}

function isIpAddress(hostname: string): boolean {
  return /^\d{1,3}(?:\.\d{1,3}){3}$/.test(hostname) || hostname.includes(':')
}

function isUnroutableHostname(hostname: string): boolean {
  const normalized = hostname.toLowerCase().replace(/\.$/, '')
  return isIpAddress(normalized)
    || ['localhost','local','internal','test','invalid','example','home','lan']
      .some((suffix) => normalized === suffix || normalized.endsWith(`.${suffix}`))
}
