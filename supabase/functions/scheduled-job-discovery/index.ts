// Schedules bounded review campaigns from saved/discovered jobs. It does not
// submit applications or access unsupported job-board APIs.

import { createClient } from 'npm:@supabase/supabase-js@2'
import { syncCompanyCareerSources } from '../_shared/careerFeedDiscovery.ts'
import { parseCareerFeedSources } from '../_shared/jobProviders.ts'
import {
  runScheduledDiscovery,
  type ScheduledPreference,
  type ScheduledJob,
} from '../_shared/scheduledDiscovery.ts'

const MAX_CANDIDATES = 50
const MAX_USERS_PER_RUN = 5

Deno.serve(async (request) => {
  const cronSecret = Deno.env.get('CRON_SECRET')
  if (!cronSecret || request.headers.get('x-cron-secret') !== cronSecret) {
    return new Response('Unauthorized', { status: 401 })
  }

  const projectUrl = Deno.env.get('SUPABASE_URL')
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
  const workerSecret = Deno.env.get('AUTOMATION_WORKER_SECRET')
  if (!projectUrl || !serviceKey || !workerSecret) {
    return jsonResponse({ error: 'Scheduler secrets are not configured' }, 503)
  }

  let careerSources
  try {
    careerSources = parseCareerFeedSources(Deno.env.get('COMPANY_CAREER_SOURCES_JSON'))
  } catch (error) {
    return jsonResponse({ error: error instanceof Error ? error.message : 'Career source configuration is invalid.' }, 503)
  }

  const supabase = createClient(
    projectUrl,
    serviceKey,
    {
      global: { fetch: fetchWithTimeout(10_000) },
      auth: { autoRefreshToken: false, persistSession: false },
    },
  )
  const { data: candidates, error: candidatesError } = await supabase
    .from('job_preferences')
    .select('user_id,search_frequency,daily_application_limit,match_threshold')
    .eq('enabled', true)
    .neq('search_frequency', 'Manual campaign')
    .order('last_scheduled_at', { ascending: true, nullsFirst: true })
    .limit(MAX_CANDIDATES)
  if (candidatesError) return jsonResponse({ error: candidatesError.message }, 500)

  const summary = await runScheduledDiscovery(
    (candidates || []) as ScheduledPreference[],
    {
      claim: async (userId, claimId) => {
        const { data, error } = await supabase.rpc('claim_scheduled_job_discovery', {
          p_user_id: userId,
          p_claim_id: claimId,
          p_lease_seconds: 180,
        })
        if (error) throw error
        return data === true
      },
      hasActiveCampaign: async (userId) => {
        const { data, error } = await supabase.from('agent_campaigns')
          .select('id')
          .eq('user_id', userId)
          .in('status', ['queued', 'running', 'paused', 'awaiting_user_action', 'waiting_for_jobs', 'waiting_for_integration'])
          .limit(1)
          .maybeSingle()
        if (error) throw error
        return Boolean(data)
      },
      completeClaim: async (userId, claimId, completed) => {
        const { data, error } = await supabase.rpc('complete_scheduled_job_discovery', {
          p_user_id: userId,
          p_claim_id: claimId,
          p_completed: completed,
        })
        if (error) throw error
        return data === true
      },
      discover: (userId, preference) => syncCompanyCareerSources(
        supabase,
        userId,
        careerSources,
        preference,
      ),
      getMatchThreshold: async (userId) => {
        const { data, error } = await supabase.from('profiles').select('match_threshold')
          .eq('id', userId)
          .maybeSingle()
        if (error) throw error
        return data?.match_threshold ?? null
      },
      getJobs: async (userId) => {
        const { data, error } = await supabase.from('discovered_jobs')
          .select('*')
          .eq('user_id', userId)
          .order('discovered_at', { ascending: false })
          .limit(100)
        if (error) throw error
        return (data || []) as ScheduledJob[]
      },
      createCampaign: async (input) => {
        const { data, error } = await supabase.rpc('create_scheduled_campaign', {
          p_user_id: input.userId,
          p_claim_id: input.claimId,
          p_job_ids: input.jobIds,
          p_daily_application_limit: input.dailyApplicationLimit,
          p_match_threshold: input.matchThreshold,
          p_source_note: input.sourceNote,
          p_discovery_errors: input.discoveryErrors,
        })
        if (error) throw error
        if (typeof data !== 'string' || !data) {
          throw new Error('Scheduled campaign transaction returned no campaign id.')
        }
      },
    },
    { maxUsers: MAX_USERS_PER_RUN },
  )

  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 10_000)
  let worker: unknown
  let workerError: string | null = null
  try {
    const workerResponse = await fetch(`${projectUrl}/functions/v1/campaign-worker`, {
      method: 'POST',
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        apikey: serviceKey,
        Authorization: `Bearer ${serviceKey}`,
        'x-worker-secret': workerSecret,
      },
      body: JSON.stringify({ limit: 5 }),
    })
    const body = await workerResponse.text()
    try {
      worker = body ? JSON.parse(body) : null
    } catch {
      worker = { response_text: body.slice(0, 500) }
    }
    if (!workerResponse.ok) workerError = `Campaign worker returned HTTP ${workerResponse.status}.`
  } catch (error) {
    workerError = error instanceof Error ? error.message : 'Campaign worker request failed.'
  } finally {
    clearTimeout(timeout)
  }

  const hasErrors = summary.errors.length > 0 || workerError !== null
  return jsonResponse({
    scheduled_campaigns: summary.scheduledCampaigns,
    users_processed: summary.processed,
    errors: summary.errors,
    worker,
    worker_error: workerError,
  }, hasErrors ? 500 : 200)
})

function jsonResponse(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

function fetchWithTimeout(timeoutMs: number): typeof fetch {
  return async (input, init = {}) => {
    const callerSignal = init.signal || (input instanceof Request ? input.signal : undefined)
    const timeoutSignal = AbortSignal.timeout(timeoutMs)
    const signal = callerSignal
      ? AbortSignal.any([callerSignal, timeoutSignal])
      : timeoutSignal
    return fetch(input, { ...init, signal })
  }
}
