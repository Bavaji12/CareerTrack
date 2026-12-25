import { createClient } from 'npm:@supabase/supabase-js@2'
import { matchesJobPreferences } from '../_shared/jobPreferences.ts'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

function respond(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })
}

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
  if (request.method !== 'POST') return respond({ error: 'POST required' }, 405)

  const authorization = request.headers.get('Authorization')
  if (!authorization) return respond({ error: 'Authentication required' }, 401)

  const url = Deno.env.get('SUPABASE_URL')
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY')
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
  if (!url || !anonKey || !serviceKey) return respond({ error: 'Campaign backend is not configured' }, 503)

  const sessionClient = createClient(url, anonKey, {
    global: { headers: { Authorization: authorization } },
  })
  const { data: { user }, error: authError } = await sessionClient.auth.getUser()
  if (authError || !user) return respond({ error: 'Invalid or expired session' }, 401)

  const admin = createClient(url, serviceKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  })

  try {
    const body = await request.json()
    const operation = body.operation as string
    const campaignId = typeof body.campaign_id === 'string' ? body.campaign_id : ''

    if (operation === 'start') {
      const { data: activeCampaign, error: activeCampaignError } = await admin.from('agent_campaigns')
        .select('id').eq('user_id', user.id)
        .in('status', ['queued','running','paused','awaiting_user_action','waiting_for_jobs','waiting_for_integration']).limit(1).maybeSingle()
      if (activeCampaignError) throw activeCampaignError
      if (activeCampaign) {
        return respond({ error: 'You already have an active campaign. Pause, resume, or stop it before starting another.' }, 409)
      }

      const [
        { data: profile, error: profileError },
        { data: preferences, error: preferencesError },
        { data: settings, error: settingsError },
        { data: jobs, error: jobsError },
      ] =
        await Promise.all([
          admin.from('profiles').select('*').eq('id', user.id).maybeSingle(),
          admin.from('job_preferences').select('*').eq('user_id', user.id).maybeSingle(),
          admin.from('automation_settings').select('*').eq('user_id', user.id).maybeSingle(),
          admin.from('discovered_jobs').select('*').eq('user_id', user.id).order('discovered_at', { ascending: false }).limit(100),
        ])

      if (profileError) throw profileError
      if (preferencesError) throw preferencesError
      if (settingsError) throw settingsError
      if (jobsError) throw jobsError
      if (!profile) return respond({ error: 'Complete your profile before starting a campaign.' }, 422)
      if (!profile.full_name?.trim() || !user.email) {
        return respond({ error: 'Add your full name and verify that your account has an email before starting a campaign.' }, 422)
      }

      const dailyLimit = Number(preferences?.daily_application_limit || 5)
      const threshold = Number(preferences?.match_threshold ?? settings?.min_match_threshold ?? profile.match_threshold ?? 75)
      const candidateJobs = (jobs || []).filter((job) => matchesJobPreferences(job, preferences))
      const status = candidateJobs.length ? 'running' : 'waiting_for_jobs'
      const { data: campaign, error: campaignError } = await admin.from('agent_campaigns').insert({
        user_id: user.id,
        status,
        current_agent: candidateJobs.length ? 'Profile Analysis Agent' : '',
        total_jobs: candidateJobs.length,
        daily_application_limit: dailyLimit,
        configuration: {
          match_threshold: threshold,
          mode: settings?.mode || 'review',
          preferences: preferences || {},
          source_note: 'Campaign analyzes saved jobs and checks operator-approved public career feeds when configured. No job-board submission connector is enabled.',
        },
      }).select().single()
      if (campaignError) throw campaignError

      await admin.from('agent_execution_logs').insert({
        campaign_id: campaign.id,
        user_id: user.id,
        agent_name: 'Campaign Orchestrator',
        event: 'campaign_started',
        status,
        detail: candidateJobs.length
          ? `Campaign queued analysis for ${candidateJobs.length} saved job(s).`
          : 'No saved jobs were available. Add jobs through an authorized source or manually to continue.',
      })

      if (candidateJobs.length) {
        const { error: tasksError } = await admin.from('agent_tasks').insert(candidateJobs.map((job) => ({
          campaign_id: campaign.id,
          user_id: user.id,
          job_id: job.id,
          task_type: 'analyze_and_prepare',
          agent_name: 'Profile Analysis Agent',
          idempotency_key: `${campaign.id}:${job.id}:analyze`,
          input: { match_threshold: threshold, daily_application_limit: dailyLimit },
        })))
        if (tasksError) throw tasksError
      } else {
        await admin.from('agent_execution_logs').insert({
          campaign_id: campaign.id,
          user_id: user.id,
          agent_name: 'Job Discovery Agent',
          event: 'waiting_for_authorized_source',
          status: 'waiting_for_jobs',
          detail: 'No matching saved jobs were available. Configure an approved public career feed or save a job manually; job-board account credentials are not collected.',
        })
      }

      const workerSecret = Deno.env.get('AUTOMATION_WORKER_SECRET')
      if (candidateJobs.length && workerSecret) {
        const workerResponse = await fetch(`${url}/functions/v1/campaign-worker`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            apikey: serviceKey,
            Authorization: `Bearer ${serviceKey}`,
            'x-worker-secret': workerSecret,
          },
          body: JSON.stringify({ limit: 5 }),
        })
        if (!workerResponse.ok) {
          const workerError = await workerResponse.text()
          await admin.from('agent_campaigns').update({
            status: 'failed',
            error: `Campaign worker could not start: ${workerError.slice(0, 500)}`,
          }).eq('id', campaign.id)
          return respond({ error: 'Campaign was created, but the worker failed to start. Check the backend worker configuration.' }, 502)
        }
      }

      const { data: currentCampaign } = await admin.from('agent_campaigns')
        .select('*').eq('id', campaign.id).single()
      return respond({ campaign: currentCampaign || campaign })
    }

    if (!campaignId) return respond({ error: 'campaign_id is required' }, 400)
    const { data: campaign, error: loadError } = await admin
      .from('agent_campaigns')
      .select('*')
      .eq('id', campaignId)
      .eq('user_id', user.id)
      .maybeSingle()
    if (loadError) throw loadError
    if (!campaign) return respond({ error: 'Campaign not found' }, 404)

    if (operation === 'pause') {
      const { error } = await admin.from('agent_campaigns').update({
        status: 'paused', paused_at: new Date().toISOString(), current_agent: '',
      }).eq('id', campaignId).eq('user_id', user.id)
      if (error) throw error
    } else if (operation === 'resume') {
      if (campaign.status === 'waiting_for_jobs') {
        const [
          { data: preferences, error: preferencesError },
          { data: savedJobs, error: savedJobsError },
        ] = await Promise.all([
          admin.from('job_preferences').select('*').eq('user_id', user.id).maybeSingle(),
          admin.from('discovered_jobs').select('*').eq('user_id', user.id).order('discovered_at', { ascending: false }).limit(100),
        ])
        if (preferencesError) throw preferencesError
        if (savedJobsError) throw savedJobsError
        const candidates = (savedJobs || []).filter((job) => matchesJobPreferences(job, preferences))
        if (!candidates.length) {
          return respond({ error: 'No saved jobs match your preferences yet. Add jobs or adjust preferences, then resume.' }, 409)
        }
        const { data: existingTasks, error: existingTasksError } = await admin.from('agent_tasks')
          .select('job_id').eq('campaign_id', campaignId)
        if (existingTasksError) throw existingTasksError
        const queuedJobIds = new Set((existingTasks || []).map((task) => task.job_id))
        const newCandidates = candidates.filter((job) => !queuedJobIds.has(job.id))
        if (newCandidates.length) {
          const { error: enqueueError } = await admin.from('agent_tasks').insert(newCandidates.map((job) => ({
            campaign_id: campaignId,
            user_id: user.id,
            job_id: job.id,
            task_type: 'analyze_and_prepare',
            agent_name: 'Profile Analysis Agent',
            idempotency_key: `${campaignId}:${job.id}:resume`,
            input: { match_threshold: preferences?.match_threshold ?? 75 },
          })))
          if (enqueueError) throw enqueueError
        }
        const { error: waitingUpdateError } = await admin.from('agent_campaigns').update({
          status: 'running',
          total_jobs: queuedJobIds.size + newCandidates.length,
          current_agent: 'Profile Analysis Agent',
          error: '',
        }).eq('id', campaignId).eq('user_id', user.id)
        if (waitingUpdateError) throw waitingUpdateError
      } else {
      const { error } = await admin.from('agent_campaigns').update({
        status: 'running', paused_at: null, current_agent: 'Campaign Orchestrator',
      }).eq('id', campaignId).eq('user_id', user.id)
      if (error) throw error
      }
    } else if (operation === 'stop') {
      const { error: taskError } = await admin.from('agent_tasks').update({
        status: 'cancelled', completed_at: new Date().toISOString(),
      }).eq('campaign_id', campaignId).eq('user_id', user.id).in('status', ['queued','running'])
      if (taskError) throw taskError
      const { error } = await admin.from('agent_campaigns').update({
        status: 'stopped', current_agent: '', completed_at: new Date().toISOString(),
      }).eq('id', campaignId).eq('user_id', user.id)
      if (error) throw error
    } else if (operation === 'retry') {
      const { data: failedTasks, error: failedTasksError } = await admin.from('agent_tasks')
        .select('id').eq('campaign_id', campaignId).eq('user_id', user.id).eq('status', 'failed')
      if (failedTasksError) throw failedTasksError
      if (!failedTasks?.length) return respond({ error: 'This campaign has no failed tasks to retry.' }, 409)
      const { error: retryError } = await admin.from('agent_tasks').update({
        status: 'queued',
        attempts: 0,
        error: '',
        available_at: new Date().toISOString(),
        locked_by: null,
        locked_at: null,
        completed_at: null,
      }).eq('campaign_id', campaignId).eq('user_id', user.id).eq('status', 'failed')
      if (retryError) throw retryError
      const { error: campaignError } = await admin.from('agent_campaigns').update({
        status: 'running', error: '', completed_at: null, current_agent: 'Campaign Orchestrator',
      }).eq('id', campaignId).eq('user_id', user.id)
      if (campaignError) throw campaignError
    } else {
      return respond({ error: 'Unsupported operation' }, 400)
    }

    await admin.from('agent_execution_logs').insert({
      campaign_id: campaignId,
      user_id: user.id,
      agent_name: 'Campaign Orchestrator',
      event: operation === 'retry' ? 'failed_tasks_retried' : `campaign_${operation}`,
      status: operation,
      detail: `Campaign ${operation} requested by the authenticated user.`,
    })

    if (operation === 'resume' || operation === 'retry') {
      const workerSecret = Deno.env.get('AUTOMATION_WORKER_SECRET')
      if (!workerSecret) return respond({ error: 'Campaign resumed but AUTOMATION_WORKER_SECRET is not configured.' }, 503)
      const workerResponse = await fetch(`${url}/functions/v1/campaign-worker`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          apikey: serviceKey,
          Authorization: `Bearer ${serviceKey}`,
          'x-worker-secret': workerSecret,
        },
        body: JSON.stringify({ limit: 5 }),
      })
      if (!workerResponse.ok) {
        return respond({ error: 'Campaign resumed, but the worker could not be started. Check worker deployment and secrets.' }, 502)
      }
    }

    const { data: updated, error: updatedError } = await admin.from('agent_campaigns')
      .select('*').eq('id', campaignId).single()
    if (updatedError) throw updatedError
    return respond({ campaign: updated })
  } catch (error) {
    return respond({ error: error instanceof Error ? error.message : 'Campaign operation failed' }, 500)
  }
})
