import { createClient } from 'npm:@supabase/supabase-js@2'
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2'
import { evaluateJobMatch } from '../_shared/jobMatch.ts'
import { applicationAdapters, type JobProviderId } from '../_shared/jobProviders.ts'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-worker-secret',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })
}

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
  if (request.method !== 'POST') return jsonResponse({ error: 'POST required' }, 405)

  const workerSecret = Deno.env.get('AUTOMATION_WORKER_SECRET')
  if (!workerSecret || request.headers.get('x-worker-secret') !== workerSecret) {
    return jsonResponse({ error: 'Worker authentication failed' }, 401)
  }

  const url = Deno.env.get('SUPABASE_URL')
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
  if (!url || !serviceKey) return jsonResponse({ error: 'Worker backend is not configured' }, 503)
  const supabase = createClient(url, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } })
  const workerId = `edge-${crypto.randomUUID()}`

  try {
    const { data: tasks, error: claimError } = await supabase.rpc('claim_agent_tasks', {
      p_worker_id: workerId,
      p_limit: 5,
    })
    if (claimError) throw claimError

    let completed = 0
    let failed = 0
    for (const task of tasks || []) {
      try {
        const [
          campaignResult,
          jobResult,
          profileResult,
          skillsResult,
          educationResult,
          projectsResult,
          experiencesResult,
          certificationsResult,
          codingProfilesResult,
        ] = await Promise.all([
            supabase.from('agent_campaigns').select('*').eq('id', task.campaign_id).single(),
            supabase.from('discovered_jobs').select('*').eq('id', task.job_id).eq('user_id', task.user_id).single(),
            supabase.from('profiles').select('*').eq('id', task.user_id).single(),
            supabase.from('user_skills').select('name').eq('user_id', task.user_id),
            supabase.from('user_education').select('*').eq('user_id', task.user_id),
            supabase.from('user_projects').select('technologies').eq('user_id', task.user_id),
            supabase.from('user_experiences').select('*').eq('user_id', task.user_id),
            supabase.from('user_certifications').select('*').eq('user_id', task.user_id),
            supabase.from('coding_profiles').select('platform,profile_url,public_stats').eq('user_id', task.user_id),
          ])
        const loadError = [
          campaignResult.error,
          jobResult.error,
          profileResult.error,
          skillsResult.error,
          educationResult.error,
          projectsResult.error,
          experiencesResult.error,
          certificationsResult.error,
          codingProfilesResult.error,
        ].find(Boolean)
        if (loadError) throw loadError
        const campaign = campaignResult.data
        const job = jobResult.data
        const profile = profileResult.data
        const skills = skillsResult.data
        const education = educationResult.data
        const projects = projectsResult.data
        const experiences = experiencesResult.data
        const certifications = certificationsResult.data
        const codingProfiles = codingProfilesResult.data

        if (!campaign || !job || !profile) throw new Error('Campaign, job, or profile data is missing.')
        if (campaign.status !== 'running') {
          await supabase.from('agent_tasks').update({ status: 'queued', locked_by: null, locked_at: null }).eq('id', task.id)
          continue
        }

        const jobSkills = Array.isArray(job.required_skills) ? job.required_skills as string[] : []
        const match = evaluateJobMatch({
          requiredSkills: jobSkills,
          profileSkills: (skills || []).map((skill) => skill.name),
          profileLocation: profile.location || '',
          jobLocation: job.location || '',
          projectSkills: (projects || []).flatMap((project) => project.technologies || []),
        })
        const { score, matchingSkills: matched, missingSkills: missing, eligibilityStatus, availableWeights: weights, availableWeight } = match
        const reasons = [
          jobSkills.length
            ? `${matched.length} of ${jobSkills.length} listed required skills match the saved skill profile.`
            : 'The job has no structured required-skill list; skill match cannot be determined.',
          'Eligibility is unknown because education, graduation-year, and experience requirements are not structured for reliable verification.',
        ]
        if (!profile.location || !job.location) reasons.push('Location preference compatibility is unknown.')

        const { error: matchError } = await supabase.from('job_match_results').upsert({
          user_id: task.user_id,
          job_id: job.id,
          score,
          matching_skills: matched,
          missing_skills: missing,
          eligibility_status: eligibilityStatus,
          reasons,
          preparation_topics: missing,
          transparent_breakdown: { method: 'deterministic evidence-based scoring', available_weights: weights, eligible_weight_total: availableWeight },
        }, { onConflict: 'user_id,job_id' })
        if (matchError) throw matchError

        await supabase.from('agent_execution_logs').insert([
          { campaign_id: task.campaign_id, user_id: task.user_id, task_id: task.id, agent_name: 'Profile Analysis Agent', event: 'profile_analyzed', status: 'completed', detail: `Loaded saved profile, ${skills?.length || 0} skills, ${education?.length || 0} education records, ${projects?.length || 0} projects, ${experiences?.length || 0} experiences, ${certifications?.length || 0} certifications, and ${codingProfiles?.length || 0} coding profiles.` },
          { campaign_id: task.campaign_id, user_id: task.user_id, task_id: task.id, agent_name: 'Eligibility Agent', event: 'eligibility_checked', status: 'unknown', detail: reasons[1] },
          { campaign_id: task.campaign_id, user_id: task.user_id, task_id: task.id, agent_name: 'Job Matching Agent', event: 'match_calculated', status: 'completed', detail: `Evidence-based match score: ${score}%. This is deterministic matching, not an AI model result.`, metadata: { score, matched_skills: matched.length, required_skills: jobSkills.length, method: 'deterministic' } },
        ])

        const threshold = Number(campaign.configuration?.match_threshold ?? 75)
        const providerId = resolveProviderId(job.source_platform)
        const applicationHandoff = providerId
          ? applicationAdapters[providerId].prepareHandoff(job.application_url)
          : null
        const { data: existingApplication, error: existingApplicationError } = await supabase.from('applications')
          .select('id').eq('user_id', task.user_id).eq('job_id', job.external_job_id).limit(1).maybeSingle()
        if (existingApplicationError) throw existingApplicationError
        const today = new Date()
        today.setUTCHours(0, 0, 0, 0)
        const { count: dailyCount, error: dailyCountError } = await supabase.from('application_attempts')
          .select('id', { count: 'exact', head: true })
          .eq('user_id', task.user_id)
          .gte('attempted_at', today.toISOString())
        if (dailyCountError) throw dailyCountError

        let prepared = false
        let duplicateDetected = Boolean(existingApplication)
        let attemptStatus = 'Below Match Threshold'
        let applicationId: string | null = existingApplication?.id || null
        let resumeId: string | null = null

        if (existingApplication) {
          attemptStatus = 'Duplicate Prevented'
        } else if (score >= threshold && (dailyCount || 0) < Number(campaign.daily_application_limit)) {
          const { data: masterResume, error: masterResumeError } = await supabase.from('resume_versions')
            .select('id,name').eq('user_id', task.user_id).eq('is_master', true).maybeSingle()
          if (masterResumeError) throw masterResumeError
          resumeId = masterResume?.id || null

          const normalizedWorkMode = job.work_mode === 'On-site' ? 'Onsite' : ['Remote', 'Hybrid', 'Onsite'].includes(job.work_mode) ? job.work_mode : ''
          const normalizedEmploymentType = ['Full-Time', 'Internship', 'Contract'].includes(job.job_type) ? job.job_type : ''
          const { data: application, error: applicationError } = await supabase.from('applications').insert({
            user_id: task.user_id,
            company_name: job.company,
            job_title: job.title,
            job_id: job.external_job_id,
            location: job.location || '',
            work_mode: normalizedWorkMode,
            employment_type: normalizedEmploymentType,
            job_description: job.description || '',
            required_skills: jobSkills.join(', '),
            application_date: new Date().toISOString().slice(0, 10),
            application_source: job.source_platform,
            application_link: job.application_url,
            resume_version: masterResume?.name || '',
            current_status: 'Interested',
            eligibility_criteria: 'Unknown: review eligibility manually before applying.',
            notes: 'Prepared by CareerTrack campaign. No external submission was made.',
            next_action: 'Review application details and complete the official employer application.',
          }).select('id').single()
          if (applicationError?.code === '23505') {
            duplicateDetected = true
            attemptStatus = 'Duplicate Prevented'
            const { data: concurrentApplication } = await supabase.from('applications')
              .select('id').eq('user_id', task.user_id).eq('job_id', job.external_job_id).maybeSingle()
            applicationId = concurrentApplication?.id || null
          } else if (applicationError) {
            throw applicationError
          } else {
            applicationId = application.id
            const { error: historyError } = await supabase.from('application_status_history').insert({
              application_id: application.id,
              user_id: task.user_id,
              previous_status: null,
              new_status: 'Interested',
              note: 'Application prepared by CareerTrack campaign; external submission not performed.',
            })
            if (historyError) throw historyError
            attemptStatus = 'Awaiting User Action'
            prepared = true
            await supabase.from('agent_execution_logs').insert([
              { campaign_id: task.campaign_id, user_id: task.user_id, task_id: task.id, agent_name: 'Resume Agent', event: 'resume_selected', status: masterResume ? 'completed' : 'awaiting_user_action', detail: masterResume ? `Selected verified master resume "${masterResume.name}".` : 'No master resume is configured; user must select or upload a resume.' },
              { campaign_id: task.campaign_id, user_id: task.user_id, task_id: task.id, agent_name: 'Application Form Agent', event: 'application_prepared', status: 'awaiting_user_action', detail: applicationHandoff ? `${applicationHandoff.provider} adapter prepared a manual handoff. ${applicationHandoff.reason}` : 'Prepared an application tracker record. No authorized platform-specific form adapter is configured.' },
              { campaign_id: task.campaign_id, user_id: task.user_id, task_id: task.id, agent_name: 'Application Submission Agent', event: 'submission_paused', status: 'awaiting_user_action', detail: applicationHandoff?.reason || 'No authorized submission connector is configured. User must review and complete the employer application.' },
            ])
          }
        } else if (score >= threshold) {
          attemptStatus = 'Daily Limit Reached'
        }

        if (prepared || duplicateDetected || attemptStatus === 'Daily Limit Reached') {
          const { error: attemptError } = await supabase.from('application_attempts').insert({
            campaign_id: task.campaign_id,
            user_id: task.user_id,
            application_id: applicationId,
            job_id: job.id,
            status: attemptStatus,
            mode: 'review',
            resume_id: resumeId,
            error_details: attemptStatus === 'Daily Limit Reached' ? 'Configured daily application preparation limit has been reached.' : '',
            audit_history: [{ event: 'campaign_analysis', at: new Date().toISOString(), external_submission: false }],
          })
          if (attemptError) throw attemptError
        }

        const { error: taskError } = await supabase.from('agent_tasks').update({
          status: prepared ? 'awaiting_user_action' : 'completed',
          output: { score, eligibility_status: eligibilityStatus, prepared, attempt_status: attemptStatus },
          locked_by: null,
          locked_at: null,
          completed_at: new Date().toISOString(),
        }).eq('id', task.id)
        if (taskError) throw taskError

        await updateCampaignCounts(supabase, task.campaign_id)
        completed += 1
      } catch (error) {
        failed += 1
        const message = error instanceof Error ? error.message : 'Task failed'
        const isFinalFailure = task.attempts >= task.max_attempts
        await supabase.from('agent_tasks').update({
          status: isFinalFailure ? 'failed' : 'queued',
          error: message,
          locked_by: null,
          locked_at: null,
          available_at: new Date(Date.now() + Math.min(task.attempts * 60_000, 900_000)).toISOString(),
        }).eq('id', task.id)
        await supabase.from('agent_execution_logs').insert({
          campaign_id: task.campaign_id,
          user_id: task.user_id,
          task_id: task.id,
          agent_name: task.agent_name,
          event: 'task_failed',
          status: isFinalFailure ? 'failed' : 'retry_scheduled',
          detail: message,
        })
        await updateCampaignCounts(supabase, task.campaign_id)
      }
    }
    return jsonResponse({ claimed: (tasks || []).length, completed, failed })
  } catch (error) {
    return jsonResponse({ error: error instanceof Error ? error.message : 'Worker execution failed' }, 500)
  }
})

async function updateCampaignCounts(supabase: SupabaseClient<any>, campaignId: string) {
  const [{ data: tasks }, { data: attempts }, { data: campaign }] = await Promise.all([
    supabase.from('agent_tasks').select('status,output').eq('campaign_id', campaignId),
    supabase.from('application_attempts').select('status').eq('campaign_id', campaignId),
    supabase.from('agent_campaigns').select('status').eq('id', campaignId).single(),
  ])
  if (!campaign || campaign.status === 'paused' || campaign.status === 'stopped') return

  const taskRows = tasks || []
  const attemptRows = attempts || []
  const pending = taskRows.some((task) => ['queued','running'].includes(task.status))
  const failed = taskRows.filter((task) => task.status === 'failed').length
  const awaiting = attemptRows.filter((attempt) => attempt.status === 'Awaiting User Action').length
  const prepared = attemptRows.filter((attempt) => attempt.status === 'Awaiting User Action').length
  const analyzed = taskRows.filter((task) => ['completed','awaiting_user_action','failed'].includes(task.status)).length
  const terminalStatus = pending ? 'running' : failed ? 'failed' : awaiting ? 'awaiting_user_action' : 'completed'

  await supabase.from('agent_campaigns').update({
    status: terminalStatus,
    current_agent: pending ? 'Profile Analysis Agent' : '',
    jobs_analyzed: analyzed,
    jobs_eligible: 0,
    applications_prepared: prepared,
    applications_submitted: 0,
    applications_awaiting_user: awaiting,
    applications_failed: failed,
    completed_at: pending ? null : new Date().toISOString(),
  }).eq('id', campaignId)
}

function resolveProviderId(sourcePlatform: string): JobProviderId | null {
  switch (sourcePlatform.trim().toLowerCase()) {
    case 'linkedin': return 'linkedin'
    case 'naukri': return 'naukri'
    case 'unstop': return 'unstop'
    case 'internshala': return 'internshala'
    case 'indeed': return 'indeed'
    case 'company website': return 'company_careers'
    default: return null
  }
}
