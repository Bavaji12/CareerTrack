import { matchesJobPreferences } from './jobPreferences.ts'

export interface ScheduledPreference extends Record<string, unknown> {
  user_id: string
  search_frequency: string
  daily_application_limit: number
  match_threshold?: number | null
}

export interface ScheduledDiscoveryResult {
  sources_configured: boolean
  sources_checked: number
  sources_failed: number
  discovered: number
  duplicates: number
  errors: string[]
}

export interface ScheduledJob extends Record<string, unknown> {
  id: string
}

export interface ScheduledCampaignInput {
  userId: string
  claimId: string
  jobIds: string[]
  dailyApplicationLimit: number
  matchThreshold: number
  sourceNote: string
  discoveryErrors: string
}

export interface ScheduledDiscoveryDependencies {
  claim(userId: string, claimId: string): Promise<boolean>
  hasActiveCampaign(userId: string): Promise<boolean>
  completeClaim(userId: string, claimId: string, completed: boolean): Promise<boolean>
  discover(userId: string, preference: ScheduledPreference): Promise<ScheduledDiscoveryResult>
  getMatchThreshold(userId: string): Promise<number | null>
  getJobs(userId: string): Promise<ScheduledJob[]>
  createCampaign(input: ScheduledCampaignInput): Promise<void>
}

export interface ScheduledDiscoverySummary {
  processed: number
  scheduledCampaigns: number
  errors: string[]
}

export async function runScheduledDiscovery(
  candidates: ScheduledPreference[],
  dependencies: ScheduledDiscoveryDependencies,
  options: { maxUsers?: number } = {},
): Promise<ScheduledDiscoverySummary> {
  const maxUsers = Math.max(1, Math.min(options.maxUsers ?? 5, 25))
  const summary: ScheduledDiscoverySummary = { processed: 0, scheduledCampaigns: 0, errors: [] }

  for (const preference of candidates) {
    if (summary.processed >= maxUsers) break
    if (preference.search_frequency === 'Manual campaign') continue
    const claimId = crypto.randomUUID()
    let claimed = false
    try {
      claimed = await dependencies.claim(preference.user_id, claimId)
      if (!claimed) continue
      summary.processed += 1

      if (await dependencies.hasActiveCampaign(preference.user_id)) {
        if (!await dependencies.completeClaim(preference.user_id, claimId, true)) {
          throw new Error('Could not complete the scheduled discovery claim for the active campaign.')
        }
        continue
      }

      const discovery = await dependencies.discover(preference.user_id, preference)
      const [profileThreshold, allJobs] = await Promise.all([
        dependencies.getMatchThreshold(preference.user_id),
        dependencies.getJobs(preference.user_id),
      ])
      const matchThreshold = preference.match_threshold ?? profileThreshold ?? 75
      const jobs = allJobs.filter((job) => matchesJobPreferences(job, preference))
      const sourceNote = discovery.sources_configured
        ? `Scheduled campaign checked ${discovery.sources_checked} company career feed(s); discovered ${discovery.discovered} new posting(s).`
        : 'Scheduled campaign analyzes saved jobs only. No operator-approved external source is configured.'

      await dependencies.createCampaign({
        userId: preference.user_id,
        claimId,
        jobIds: jobs.map((job) => job.id),
        dailyApplicationLimit: preference.daily_application_limit,
        matchThreshold,
        sourceNote,
        discoveryErrors: discovery.errors.join('; ').slice(0, 1500),
      })
      summary.scheduledCampaigns += 1
    } catch (error) {
      const detail = errorMessage(error, 'Scheduled discovery failed.')
      summary.errors.push(`${preference.user_id}: ${detail}`)
      if (claimed) {
        try {
          if (!await dependencies.completeClaim(preference.user_id, claimId, false)) {
            summary.errors.push(`${preference.user_id}: scheduled discovery claim could not be released.`)
          }
        } catch (releaseError) {
          const releaseDetail = errorMessage(releaseError, 'Unknown claim release error.')
          summary.errors.push(`${preference.user_id}: claim release failed: ${releaseDetail}`)
        }
      }
    }
  }

  return summary
}

function errorMessage(error: unknown, fallback: string): string {
  if (error instanceof Error) return error.message
  if (error && typeof error === 'object' && 'message' in error) return String(error.message)
  return fallback
}
