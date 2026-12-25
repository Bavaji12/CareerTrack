import * as React from 'react'
import { Bot, CalendarClock, Save, Play, Pause, CircleStop, RefreshCw, Activity } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/Button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/Card'
import { Input, Label, Select } from '@/components/ui/FormControls'
import { EmptyState, LoadingSpinner } from '@/components/ui/Feedback'
import { useAuth } from '@/contexts/AuthContext'
import { supabase } from '@/lib/supabase'
import { getErrorMessage } from '@/lib/utils'
import type { AgentCampaign, AgentExecutionLog, AutomationRun, AutomationSetting, JobPreference, ResumeVersion } from '@/types/database'

export function AutomationPage() {
  const { user, profile } = useAuth()
  const [loading, setLoading] = React.useState(true)
  const [runs, setRuns] = React.useState<AutomationRun[]>([])
  const [campaigns, setCampaigns] = React.useState<AgentCampaign[]>([])
  const [logs, setLogs] = React.useState<AgentExecutionLog[]>([])
  const [connectedPlatforms, setConnectedPlatforms] = React.useState<string[]>([])
  const [confirmationCount, setConfirmationCount] = React.useState(0)
  const [campaignBusy, setCampaignBusy] = React.useState(false)
  const [resumes, setResumes] = React.useState<ResumeVersion[]>([])
  const [settings, setSettings] = React.useState<AutomationSetting | null>(null)
  const [locations, setLocations] = React.useState('')
  const [skills, setSkills] = React.useState('')
  const [categories, setCategories] = React.useState('')
  const [companies, setCompanies] = React.useState('')
  const [jobTitles, setJobTitles] = React.useState('')
  const [graduationYear, setGraduationYear] = React.useState('')
  const [experienceLevel, setExperienceLevel] = React.useState('')
  const [dailyLimit, setDailyLimit] = React.useState(5)
  const [employmentTypes, setEmploymentTypes] = React.useState('Full-Time, Internship')
  const [workModes, setWorkModes] = React.useState('Remote, Hybrid, On-site')
  const [salary, setSalary] = React.useState('')
  const [schedule, setSchedule] = React.useState<'Daily' | 'Twice daily' | 'Weekly' | 'Manual campaign'>('Weekly')
  const [mode, setMode] = React.useState<'automatic' | 'review' | 'manual'>('review')
  const [enabled, setEnabled] = React.useState(false)
  const [threshold, setThreshold] = React.useState(profile?.match_threshold ?? 75)

  const load = React.useCallback(async (showLoading = true) => {
    if (!user) return
    if (showLoading) setLoading(true)
    const [runsResult, resumesResult, settingsResult, preferencesResult, campaignsResult, accountsResult, confirmationsResult] = await Promise.all([
      supabase.from('automation_runs').select('*').eq('user_id', user.id).order('started_at', { ascending: false }).limit(20),
      supabase.from('resume_versions').select('*').eq('user_id', user.id).order('created_at', { ascending: false }),
      supabase.from('automation_settings').select('*').eq('user_id', user.id).maybeSingle(),
      supabase.from('job_preferences').select('*').eq('user_id', user.id).maybeSingle(),
      supabase.from('agent_campaigns').select('*').eq('user_id', user.id).order('created_at', { ascending: false }).limit(5),
      supabase.from('connected_accounts').select('provider,connection_status').eq('user_id', user.id),
      supabase.from('application_confirmations').select('id', { count: 'exact', head: true }).eq('user_id', user.id),
    ])
    setRuns((runsResult.data || []) as AutomationRun[])
    setCampaigns((campaignsResult.data || []) as AgentCampaign[])
    setConnectedPlatforms((accountsResult.data || [])
      .filter((account) => account.connection_status === 'connected')
      .map((account) => account.provider))
    setConfirmationCount(confirmationsResult.count || 0)
    const latestCampaign = campaignsResult.data?.[0] as AgentCampaign | undefined
    if (latestCampaign) {
      const { data: logRows } = await supabase.from('agent_execution_logs')
        .select('*').eq('user_id', user.id).eq('campaign_id', latestCampaign.id)
        .order('created_at', { ascending: false }).limit(30)
      setLogs((logRows || []) as AgentExecutionLog[])
    } else {
      setLogs([])
    }
    setResumes((resumesResult.data || []) as ResumeVersion[])
    if (settingsResult.data) {
      const value = settingsResult.data as AutomationSetting
      setSettings(value); setMode(value.mode); setEnabled(value.enabled); setThreshold(value.min_match_threshold)
    }
    if (preferencesResult.data) {
      const value = preferencesResult.data as JobPreference
      setLocations(value.preferred_locations.join(', '))
      setSkills(value.preferred_skills.join(', '))
      setCategories(value.preferred_categories.join(', '))
      setCompanies(value.preferred_companies.join(', '))
      setJobTitles(value.job_titles.join(', '))
      setGraduationYear(value.graduation_year)
      setExperienceLevel(value.experience_level)
      setDailyLimit(value.daily_application_limit)
      setEmploymentTypes(value.employment_types.join(', '))
      setWorkModes(value.work_modes.join(', '))
      setSalary(value.salary_expectation)
      setSchedule(value.search_frequency || value.schedule)
      setThreshold(value.match_threshold)
    }
    setLoading(false)
  }, [user])

  React.useEffect(() => { void load() }, [load])

  React.useEffect(() => {
    const channel = supabase
      .channel(`campaign-progress-${user?.id}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'agent_campaigns', filter: `user_id=eq.${user?.id}` }, () => { void load(false) })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'agent_execution_logs', filter: `user_id=eq.${user?.id}` }, () => { void load(false) })
      .subscribe()
    const timer = window.setInterval(() => { void load(false) }, 30000)
    return () => {
      window.clearInterval(timer)
      void supabase.removeChannel(channel)
    }
  }, [load, user?.id])

  const startCampaign = async () => {
    setCampaignBusy(true)
    let discoveryMessage = ''
    const discovery = await supabase.functions.invoke('external-job-discovery', {
      body: {},
    })
    if (discovery.error || discovery.data?.error) {
      discoveryMessage = 'External discovery was unavailable; saved jobs can still be processed.'
    } else if (discovery.data?.sources_configured) {
      discoveryMessage = `Checked ${discovery.data.sources_checked} company feed(s); found ${discovery.data.discovered} new job(s).${discovery.data.sources_failed ? ` ${discovery.data.sources_failed} feed(s) failed: ${discovery.data.errors?.join('; ') || 'see Connected Accounts for details.'}` : ''}`
    } else {
      discoveryMessage = 'No authorized external feeds are configured; saved jobs can still be processed.'
    }
    const { data, error } = await supabase.functions.invoke('campaign-control', {
      body: { operation: 'start' },
    })
    setCampaignBusy(false)
    if (error || data?.error) {
      toast.error(data?.error || getErrorMessage(error, 'Campaign backend is unavailable. Deploy the campaign-control Edge Function and apply its migration.'))
      return
    }
    toast.success(data.campaign.status === 'waiting_for_jobs'
      ? 'Campaign created. Add matching jobs before continuing.'
      : 'Campaign queued. Analysis begins when the secure worker processes the queue.')
    if (discoveryMessage) {
      if (discovery.error || discovery.data?.sources_failed) toast.warning(discoveryMessage)
      else toast.info(discoveryMessage)
    }
    await load()
  }

  const controlCampaign = async (operation: 'pause' | 'resume' | 'stop', campaignId: string) => {
    setCampaignBusy(true)
    const { data, error } = await supabase.functions.invoke('campaign-control', {
      body: { operation, campaign_id: campaignId },
    })
    setCampaignBusy(false)
    if (error || data?.error) {
      toast.error(data?.error || getErrorMessage(error, 'Campaign control request failed'))
      return
    }
    toast.success(`Campaign ${operation}d.`)
    await load()
  }

  const retryFailedTasks = async (campaignId: string) => {
    setCampaignBusy(true)
    const { data, error } = await supabase.functions.invoke('campaign-control', {
      body: { operation: 'retry', campaign_id: campaignId },
    })
    setCampaignBusy(false)
    if (error || data?.error) {
      toast.error(data?.error || getErrorMessage(error, 'Retry request failed'))
      return
    }
    toast.success('Failed tasks have been queued for retry.')
    await load()
  }

  const currentCampaign = campaigns[0]

  const save = async () => {
    if (!user) return
    if (!Number.isInteger(dailyLimit) || dailyLimit < 1 || dailyLimit > 100) {
      toast.error('Daily application preparation limit must be an integer from 1 to 100.')
      return
    }
    if (!Number.isInteger(threshold) || threshold < 0 || threshold > 100) {
      toast.error('Minimum match score must be an integer from 0 to 100.')
      return
    }
    const preferencePayload = {
      user_id: user.id,
      preferred_locations: locations.split(',').map((item) => item.trim()).filter(Boolean),
      preferred_categories: categories.split(',').map((item) => item.trim()).filter(Boolean),
      preferred_companies: companies.split(',').map((item) => item.trim()).filter(Boolean),
      job_titles: jobTitles.split(',').map((item) => item.trim()).filter(Boolean),
      preferred_skills: skills.split(',').map((item) => item.trim()).filter(Boolean),
      employment_types: employmentTypes.split(',').map((item) => item.trim()).filter(Boolean),
      work_modes: workModes.split(',').map((item) => item.trim()).filter(Boolean),
      graduation_year: graduationYear,
      experience_level: experienceLevel,
      daily_application_limit: dailyLimit,
      salary_expectation: salary,
      match_threshold: threshold,
      schedule: schedule === 'Manual campaign' ? 'Weekly' : schedule,
      search_frequency: schedule,
      enabled,
    }
    const settingPayload = {
      user_id: user.id,
      mode,
      enabled,
      default_resume_id: settings?.default_resume_id || resumes.find((resume) => resume.is_master)?.id || resumes[0]?.id || null,
      min_match_threshold: threshold,
    }
    const preferenceResult = await supabase.from('job_preferences').upsert(preferencePayload, { onConflict: 'user_id' })
    const settingResult = await supabase.from('automation_settings').upsert(settingPayload, { onConflict: 'user_id' })
    if (preferenceResult.error || settingResult.error) {
      toast.error(getErrorMessage(preferenceResult.error || settingResult.error))
      return
    }
    const { error: profileError } = await supabase.from('profiles').update({ match_threshold: threshold }).eq('id', user.id)
    if (profileError) {
      toast.error(getErrorMessage(profileError))
      return
    }
    toast.success('Discovery and application preferences saved')
    await load()
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">Automation & Schedule</h1>
        <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
          Configure review and application preferences. Execution must remain on the server and respect portal requirements.
        </p>
      </div>

      {loading ? <LoadingSpinner /> : (
        <>
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center justify-between gap-3">
                <span className="flex items-center gap-2"><Activity className="h-4 w-4" />Campaign agent</span>
                <span className="rounded-full bg-slate-100 px-2.5 py-1 text-xs font-medium dark:bg-slate-800">
                  {currentCampaign?.status || 'Idle'}
                </span>
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex flex-wrap gap-2">
                <Button onClick={startCampaign} disabled={campaignBusy || ['queued','running','paused','waiting_for_jobs','waiting_for_integration','awaiting_user_action'].includes(currentCampaign?.status || '')}>
                  {campaignBusy ? <RefreshCw className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />}
                  START APPLYING
                </Button>
                {currentCampaign?.status === 'running' && (
                  <Button variant="outline" disabled={campaignBusy} onClick={() => controlCampaign('pause', currentCampaign.id)}>
                    <Pause className="h-4 w-4" />Pause
                  </Button>
                )}
                {['paused', 'waiting_for_jobs'].includes(currentCampaign?.status || '') && currentCampaign && (
                  <Button variant="outline" disabled={campaignBusy} onClick={() => controlCampaign('resume', currentCampaign.id)}>
                    <Play className="h-4 w-4" />{currentCampaign.status === 'waiting_for_jobs' ? 'Resume with saved jobs' : 'Resume'}
                  </Button>
                )}
                {currentCampaign && ['queued','running','paused','waiting_for_jobs','waiting_for_integration','awaiting_user_action'].includes(currentCampaign.status) && (
                  <Button variant="outline" disabled={campaignBusy} onClick={() => controlCampaign('stop', currentCampaign.id)}>
                    <CircleStop className="h-4 w-4" />Stop
                  </Button>
                )}
                {currentCampaign && currentCampaign.applications_failed > 0 && (
                  <Button variant="outline" disabled={campaignBusy} onClick={() => retryFailedTasks(currentCampaign.id)}>
                    <RefreshCw className="h-4 w-4" />Retry failed
                  </Button>
                )}
              </div>
              <p className="text-sm text-slate-600 dark:text-slate-300">
                Campaigns process jobs already saved in CareerTrack. With no authorized portal integrations, the worker can analyze and prepare review records only; it will not sign in or submit externally.
              </p>
              {currentCampaign && (
                <>
                  <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                    {[
                      ['Jobs discovered', currentCampaign.total_jobs],
                      ['Analyzed', currentCampaign.jobs_analyzed],
                      ['Eligible', currentCampaign.jobs_eligible],
                      ['Prepared', currentCampaign.applications_prepared],
                      ['Submitted', currentCampaign.applications_submitted],
                      ['Awaiting your action', currentCampaign.applications_awaiting_user],
                      ['Failed', currentCampaign.applications_failed],
                      ['Confirmation emails matched', confirmationCount],
                    ].map(([label, value]) => (
                      <div key={label} className="rounded-lg bg-slate-50 p-3 dark:bg-slate-800/70">
                        <p className="text-xs text-slate-500">{label}</p>
                        <p className="mt-1 text-xl font-semibold">{value}</p>
                      </div>
                    ))}
                  </div>
                  {currentCampaign.current_agent && (
                    <p className="text-sm font-medium text-indigo-600 dark:text-indigo-400">Current agent: {currentCampaign.current_agent}</p>
                  )}
                  {logs.length > 0 && (
                    <div className="space-y-2 border-t border-slate-200 pt-4 dark:border-slate-800">
                      <h3 className="text-sm font-semibold">Agent activity</h3>
                      {logs.slice(0, 8).map((log) => (
                        <div key={log.id} className="flex flex-col gap-1 rounded-lg bg-slate-50 px-3 py-2 text-sm dark:bg-slate-800/60 sm:flex-row sm:items-start sm:justify-between">
                          <div><span className="font-medium">{log.agent_name}</span><span className="ml-2 text-xs text-slate-500">{log.status}</span><p className="mt-1 text-xs text-slate-600 dark:text-slate-300">{log.detail}</p></div>
                          <time className="shrink-0 text-[11px] text-slate-400">{new Date(log.created_at).toLocaleTimeString()}</time>
                        </div>
                      ))}
                    </div>
                  )}
                </>
              )}
              <div className="border-t border-slate-200 pt-3 text-sm dark:border-slate-800">
                <p className="font-medium">Connected platforms</p>
                <p className="mt-1 text-slate-500">
                  {connectedPlatforms.length ? connectedPlatforms.join(', ') : 'None. View integration availability in Connected Accounts.'}
                </p>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader><CardTitle className="flex items-center gap-2"><Bot className="h-4 w-4" />Application mode</CardTitle></CardHeader>
            <CardContent className="space-y-4">
              <div className="grid gap-4 sm:grid-cols-2">
                <div><Label htmlFor="mode">Mode</Label><Select id="mode" value={mode} onChange={(event) => setMode(event.target.value as typeof mode)}><option value="review">Review before submit</option><option value="manual">Manual with prefilled tracker</option><option value="automatic">Automatic only where explicitly permitted</option></Select></div>
                <div><Label htmlFor="threshold">Minimum match score</Label><Input id="threshold" type="number" min="0" max="100" value={threshold} onChange={(event) => setThreshold(Number(event.target.value))} /></div>
              </div>
              <label className="flex items-center gap-2 text-sm text-slate-700 dark:text-slate-300">
                <input type="checkbox" checked={enabled} onChange={(event) => setEnabled(event.target.checked)} />
                Enable scheduled discovery preferences
              </label>
              <p className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-300">
                Automatic submission is only safe through an authorized integration. Login, OTP, CAPTCHA, or final consent requirements are handed back to the user; submissions are never implied.
              </p>
            </CardContent>
          </Card>

          <Card>
            <CardHeader><CardTitle className="flex items-center gap-2"><CalendarClock className="h-4 w-4" />Discovery preferences</CardTitle></CardHeader>
            <CardContent>
              <div className="grid gap-4 sm:grid-cols-2">
                <div><Label htmlFor="locations">Preferred locations</Label><Input id="locations" value={locations} onChange={(event) => setLocations(event.target.value)} placeholder="Bangalore, Remote" /></div>
                <div><Label htmlFor="categories">Job categories</Label><Input id="categories" value={categories} onChange={(event) => setCategories(event.target.value)} placeholder="SDE, Frontend, AI" /></div>
                <div><Label htmlFor="companies">Preferred companies</Label><Input id="companies" value={companies} onChange={(event) => setCompanies(event.target.value)} placeholder="Company names, comma-separated" /></div>
                <div><Label htmlFor="jobTitles">Preferred job titles</Label><Input id="jobTitles" value={jobTitles} onChange={(event) => setJobTitles(event.target.value)} placeholder="Software Engineer, Intern" /></div>
                <div><Label htmlFor="skills">Required skills</Label><Input id="skills" value={skills} onChange={(event) => setSkills(event.target.value)} placeholder="React, TypeScript" /></div>
                <div><Label htmlFor="salary">Salary expectation</Label><Input id="salary" value={salary} onChange={(event) => setSalary(event.target.value)} placeholder="e.g. 8 LPA+" /></div>
                <div><Label htmlFor="employmentTypes">Employment types</Label><Input id="employmentTypes" value={employmentTypes} onChange={(event) => setEmploymentTypes(event.target.value)} placeholder="Full-Time, Internship" /></div>
                <div><Label htmlFor="workModes">Work modes</Label><Input id="workModes" value={workModes} onChange={(event) => setWorkModes(event.target.value)} placeholder="Remote, Hybrid" /></div>
                <div><Label htmlFor="graduationYear">Graduation year</Label><Input id="graduationYear" value={graduationYear} onChange={(event) => setGraduationYear(event.target.value)} placeholder="2027" /></div>
                <div><Label htmlFor="experienceLevel">Experience level</Label><Input id="experienceLevel" value={experienceLevel} onChange={(event) => setExperienceLevel(event.target.value)} placeholder="Fresher, 0-1 years" /></div>
                <div><Label htmlFor="dailyLimit">Daily application preparation limit</Label><Input id="dailyLimit" type="number" min="1" max="100" value={dailyLimit} onChange={(event) => setDailyLimit(Number(event.target.value))} /></div>
                <div><Label htmlFor="schedule">Schedule</Label><Select id="schedule" value={schedule} onChange={(event) => setSchedule(event.target.value as typeof schedule)}><option>Daily</option><option>Twice daily</option><option>Weekly</option><option>Manual campaign</option></Select></div>
              </div>
              <div className="mt-4 flex justify-end"><Button onClick={save}><Save className="h-4 w-4" />Save preferences</Button></div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader><CardTitle>Execution logs</CardTitle></CardHeader>
            <CardContent>
              {runs.length === 0 ? <EmptyState icon={CalendarClock} title="No scheduled runs" description="Backend scheduler and job integrations require credentials and deployment setup." /> : (
                <div className="space-y-3">{runs.map((run) => (
                  <div key={run.id} className="rounded-lg border border-slate-200 p-4 text-sm dark:border-slate-800">
                    <p className="font-medium">{run.status} · {new Date(run.started_at).toLocaleString()}</p>
                    <p className="mt-1 text-slate-500">Discovered: {run.jobs_discovered} · Matched: {run.jobs_matched} · Attempted: {run.jobs_attempted}</p>
                    {run.error && <p className="mt-1 text-red-600">{run.error}</p>}
                  </div>
                ))}</div>
              )}
            </CardContent>
          </Card>
        </>
      )}
    </div>
  )
}
