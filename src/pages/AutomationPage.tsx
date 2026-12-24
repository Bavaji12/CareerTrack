import * as React from 'react'
import { Bot, CalendarClock, Save } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/Button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/Card'
import { Input, Label, Select } from '@/components/ui/FormControls'
import { EmptyState, LoadingSpinner } from '@/components/ui/Feedback'
import { useAuth } from '@/contexts/AuthContext'
import { supabase } from '@/lib/supabase'
import { getErrorMessage } from '@/lib/utils'
import type { AutomationRun, AutomationSetting, JobPreference, ResumeVersion } from '@/types/database'

export function AutomationPage() {
  const { user, profile } = useAuth()
  const [loading, setLoading] = React.useState(true)
  const [runs, setRuns] = React.useState<AutomationRun[]>([])
  const [resumes, setResumes] = React.useState<ResumeVersion[]>([])
  const [settings, setSettings] = React.useState<AutomationSetting | null>(null)
  const [locations, setLocations] = React.useState('')
  const [skills, setSkills] = React.useState('')
  const [categories, setCategories] = React.useState('')
  const [salary, setSalary] = React.useState('')
  const [schedule, setSchedule] = React.useState<'Daily' | 'Twice daily' | 'Weekly'>('Weekly')
  const [mode, setMode] = React.useState<'automatic' | 'review' | 'manual'>('review')
  const [enabled, setEnabled] = React.useState(false)
  const [threshold, setThreshold] = React.useState(profile?.match_threshold ?? 75)

  const load = React.useCallback(async () => {
    if (!user) return
    setLoading(true)
    const [runsResult, resumesResult, settingsResult, preferencesResult] = await Promise.all([
      supabase.from('automation_runs').select('*').eq('user_id', user.id).order('started_at', { ascending: false }).limit(20),
      supabase.from('resume_versions').select('*').eq('user_id', user.id).order('created_at', { ascending: false }),
      supabase.from('automation_settings').select('*').eq('user_id', user.id).maybeSingle(),
      supabase.from('job_preferences').select('*').eq('user_id', user.id).maybeSingle(),
    ])
    setRuns((runsResult.data || []) as AutomationRun[])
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
      setSalary(value.salary_expectation)
      setSchedule(value.schedule)
      setThreshold(value.match_threshold)
    }
    setLoading(false)
  }, [user])

  React.useEffect(() => { void load() }, [load])

  const save = async () => {
    if (!user) return
    const preferencePayload = {
      user_id: user.id,
      preferred_locations: locations.split(',').map((item) => item.trim()).filter(Boolean),
      preferred_categories: categories.split(',').map((item) => item.trim()).filter(Boolean),
      preferred_skills: skills.split(',').map((item) => item.trim()).filter(Boolean),
      employment_types: ['Full-Time', 'Internship'],
      work_modes: ['Remote', 'Hybrid', 'On-site'],
      salary_expectation: salary,
      match_threshold: threshold,
      schedule,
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
    await supabase.from('profiles').update({ match_threshold: threshold }).eq('id', user.id)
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
                <div><Label htmlFor="skills">Required skills</Label><Input id="skills" value={skills} onChange={(event) => setSkills(event.target.value)} placeholder="React, TypeScript" /></div>
                <div><Label htmlFor="salary">Salary expectation</Label><Input id="salary" value={salary} onChange={(event) => setSalary(event.target.value)} placeholder="e.g. 8 LPA+" /></div>
                <div><Label htmlFor="schedule">Schedule</Label><Select id="schedule" value={schedule} onChange={(event) => setSchedule(event.target.value as typeof schedule)}><option>Daily</option><option>Twice daily</option><option>Weekly</option></Select></div>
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
