import { createClient } from 'npm:@supabase/supabase-js@2'
import { authorizeApplicationUrl, parseAuthorizedApplicationSites } from '../_shared/applicationExecution.ts'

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
  if (!authorization) return respond({ error: 'Authentication required.' }, 401)

  const projectUrl = Deno.env.get('SUPABASE_URL')
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY')
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
  if (!projectUrl || !anonKey || !serviceKey) return respond({ error: 'Application execution backend is not configured.' }, 503)

  const sessionClient = createClient(projectUrl, anonKey, {
    global: { headers: { Authorization: authorization } },
    auth: { autoRefreshToken: false, persistSession: false },
  })
  const { data: { user }, error: authError } = await sessionClient.auth.getUser()
  if (authError || !user) return respond({ error: 'Invalid or expired session.' }, 401)
  const admin = createClient(projectUrl, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } })

  try {
    const body = await request.json()
    const operation = body.operation
    const applicationId = typeof body.application_id === 'string' ? body.application_id : ''
    if (!['prepare', 'submit'].includes(operation)) return respond({ error: 'Operation must be prepare or submit.' }, 400)
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(applicationId)) {
      return respond({ error: 'A valid application_id is required.' }, 400)
    }

    const { data: application, error: applicationError } = await admin.from('applications')
      .select('id,user_id,job_id,application_source,application_link,current_status')
      .eq('id', applicationId)
      .eq('user_id', user.id)
      .maybeSingle()
    if (applicationError) throw applicationError
    if (!application) return respond({ error: 'Application not found.' }, 404)
    if (application.current_status !== 'Interested') {
      return respond({ error: 'Only applications in Interested status may enter browser preparation. Set the correct status after verifying application history.' }, 409)
    }
    if (!isCompanyCareerApplication(application.application_source)) {
      return respond({ error: 'Automated application execution is unavailable for this job-board provider. Continue on its official site.' }, 409)
    }
    const siteConfiguration = Deno.env.get('APPLICATION_AUTOMATION_SITES_JSON')
    if (!siteConfiguration?.trim()) {
      return respond({ error: 'No authorized company application sites are configured.' }, 503)
    }
    const configuredSites = parseAuthorizedApplicationSites(siteConfiguration)
    const site = authorizeApplicationUrl(application.application_link, configuredSites, 'prepare')
    if (operation === 'submit' && !site.submission_permitted) {
      return respond({ error: 'This site is authorized for form preparation only, not automated submission.' }, 409)
    }

    if (operation === 'prepare') {
      const [{ data: profile, error: profileError }, { data: settings, error: settingsError }] = await Promise.all([
        admin.from('profiles').select('full_name,email').eq('id', user.id).maybeSingle(),
        admin.from('automation_settings').select('default_resume_id').eq('user_id', user.id).maybeSingle(),
      ])
      if (profileError) throw profileError
      if (settingsError) throw settingsError
      if (!profile?.full_name?.trim() || !user.email || !profile.email?.trim()) {
        return respond({ error: 'Complete the master profile with your verified full name and email before preparing an application.' }, 422)
      }

      let resumeQuery = admin.from('resume_versions').select('id,file_name,file_type,file_size')
        .eq('user_id', user.id)
      if (settings?.default_resume_id) resumeQuery = resumeQuery.eq('id', settings.default_resume_id)
      else resumeQuery = resumeQuery.eq('is_master', true)
      const { data: resume, error: resumeError } = await resumeQuery.maybeSingle()
      if (resumeError) throw resumeError
      if (!resume) return respond({ error: 'Set a verified master resume or a default resume before preparing an application.' }, 422)

      const { data: job, error: jobError } = application.job_id
        ? await admin.from('discovered_jobs').select('id').eq('user_id', user.id).eq('external_job_id', application.job_id).maybeSingle()
        : { data: null, error: null }
      if (jobError) throw jobError

      const { data: existing, error: existingError } = await admin.from('application_execution_tasks')
        .select('*').eq('user_id', user.id).eq('application_id', application.id).maybeSingle()
      if (existingError) throw existingError
      if (existing) return respond({ task: existing, site_host: site.host, already_queued: true })

      const { data: taskId, error: requestError } = await admin.rpc('request_application_execution', {
        p_user_id: user.id,
        p_application_id: application.id,
        p_discovered_job_id: job?.id || null,
        p_resume_id: resume.id,
        p_submission_permitted: site.submission_permitted,
        p_idempotency_key: `${user.id}:${application.id}:execution`,
      })
      if (requestError) throw requestError
      const { data: task, error: loadTaskError } = await admin.from('application_execution_tasks')
        .select('*').eq('id', taskId).eq('user_id', user.id).single()
      if (loadTaskError) throw loadTaskError
      return respond({ task, site_host: site.host, already_queued: task.status !== 'queued' }, 202)
    }

    const { data: task, error: taskError } = await admin.from('application_execution_tasks')
      .select('*')
      .eq('user_id', user.id)
      .eq('application_id', application.id)
      .maybeSingle()
    if (taskError) throw taskError
    if (!task || task.status !== 'prepared' || task.action !== 'prepare') {
      return respond({ error: 'The application must finish preparation and show no blocking questions before you can approve submission.' }, 409)
    }
    if (!task.resume_id) return respond({ error: 'The prepared task has no verified resume selected.' }, 409)
    const { data: approved, error: approveError } = await admin.rpc('approve_application_execution', {
      p_task_id: task.id,
      p_user_id: user.id,
    })
    if (approveError) throw approveError
    if (approved === 'daily_limit') {
      return respond({ error: 'Your configured daily application submission limit has been reached.' }, 429)
    }
    if (approved !== 'approved') {
      return respond({ error: 'Submission approval was already used or the task changed. Refresh the application status.' }, 409)
    }
    const { data: approvedTask, error: approvedTaskError } = await admin.from('application_execution_tasks')
      .select('*').eq('id', task.id).eq('user_id', user.id).single()
    if (approvedTaskError) throw approvedTaskError
    return respond({ task: approvedTask, site_host: site.host }, 202)
  } catch (error) {
    return respond({ error: error instanceof Error ? error.message : 'Application execution request failed.' }, 500)
  }
})

function isCompanyCareerApplication(source: string): boolean {
  return ['company website', 'company_careers'].includes(source.trim().toLowerCase())
}
