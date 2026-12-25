import * as React from 'react'
import { ExternalLink, Plus, Search, Bookmark, BookmarkCheck, Target } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/Button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/Card'
import { Input, Label, Select } from '@/components/ui/FormControls'
import { EmptyState, LoadingSpinner } from '@/components/ui/Feedback'
import { useAuth } from '@/contexts/AuthContext'
import { createApplication } from '@/lib/api'
import { supabase } from '@/lib/supabase'
import { canonicalizeJobUrl } from '@/lib/jobUrls'
import { getErrorMessage } from '@/lib/utils'
import type { DiscoveredJob, JobMatchResult } from '@/types/database'

const SOURCES = ['LinkedIn','Naukri','Indeed','Internshala','Unstop','Company Website','Other']

export function JobsPage() {
  const { user, profile } = useAuth()
  const [jobs, setJobs] = React.useState<DiscoveredJob[]>([])
  const [matches, setMatches] = React.useState<Record<string, JobMatchResult>>({})
  const [loading, setLoading] = React.useState(true)
  const [filter, setFilter] = React.useState('')
  const [showAdd, setShowAdd] = React.useState(false)
  const [form, setForm] = React.useState({
    title: '', company: '', location: '', work_mode: 'Remote', job_type: 'Full-Time',
    salary: '', experience: '', skills: '', description: '', application_url: '', source_platform: 'LinkedIn',
  })

  const load = React.useCallback(async () => {
    if (!user) return
    setLoading(true)
    const [{ data: jobData, error: jobError }, { data: matchData }] = await Promise.all([
      supabase.from('discovered_jobs').select('*').eq('user_id', user.id).order('discovered_at', { ascending: false }),
      supabase.from('job_match_results').select('*').eq('user_id', user.id),
    ])
    if (jobError) toast.error(getErrorMessage(jobError))
    setJobs((jobData || []) as DiscoveredJob[])
    const matchMap: Record<string, JobMatchResult> = {}
    ;((matchData || []) as JobMatchResult[]).forEach((match) => { matchMap[match.job_id] = match })
    setMatches(matchMap)
    setLoading(false)
  }, [user])

  React.useEffect(() => { void load() }, [load])

  const calculateMatch = async (job: DiscoveredJob) => {
    if (!user) return
    const { data: skillRows, error: skillsError } = await supabase
      .from('user_skills')
      .select('name')
      .eq('user_id', user.id)
    if (skillsError) {
      toast.error(getErrorMessage(skillsError))
      return
    }
    const profileSkills = (skillRows || []).map((row) => String(row.name).toLowerCase())
    const required = job.required_skills.map((skill) => skill.toLowerCase())
    const matching = job.required_skills.filter((skill) => profileSkills.includes(skill.toLowerCase()))
    const missing = job.required_skills.filter((skill) => !profileSkills.includes(skill.toLowerCase()))
    const skillRatio = required.length ? matching.length / required.length : 0.5
    const locationMatch = !job.location || !profile?.location
      ? 0.5
      : job.location.toLowerCase().includes(profile.location.toLowerCase()) ? 1 : 0.25
    const score = Math.round((skillRatio * 70) + (locationMatch * 20) + (required.length ? 10 : 5))
    const threshold = profile?.match_threshold ?? 75
    const eligibility = required.length && missing.length === required.length
      ? 'Not enough evidence'
      : score >= threshold ? 'Likely eligible' : 'Review eligibility'

    const payload = {
      user_id: user.id,
      job_id: job.id,
      score,
      matching_skills: matching,
      missing_skills: missing,
      eligibility_status: eligibility,
      reasons: [
        `${matching.length} of ${required.length} required skills matched`,
        locationMatch === 1 ? 'Location is compatible' : locationMatch === 0.25 ? 'Location differs from profile location' : 'Location compatibility is unknown',
      ],
      preparation_topics: missing,
      transparent_breakdown: { skills: Math.round(skillRatio * 70), location: Math.round(locationMatch * 20), base: required.length ? 10 : 5 },
    }
    const { data, error } = await supabase
      .from('job_match_results')
      .upsert(payload, { onConflict: 'user_id,job_id' })
      .select()
      .single()
    if (error) toast.error(getErrorMessage(error))
    else {
      setMatches((current) => ({ ...current, [job.id]: data as JobMatchResult }))
      toast.success(`Match score calculated: ${score}%`)
    }
  }

  const toggleSaved = async (job: DiscoveredJob) => {
    const { error } = await supabase
      .from('discovered_jobs')
      .update({ saved: !job.saved })
      .eq('id', job.id)
      .eq('user_id', user?.id)
    if (error) toast.error(getErrorMessage(error))
    else setJobs((current) => current.map((item) => item.id === job.id ? { ...item, saved: !item.saved } : item))
  }

  const addJob = async () => {
    if (!user) return
    if (!form.title.trim() || !form.company.trim() || !form.application_url.trim()) {
      toast.error('Job title, company, and application URL are required.')
      return
    }
    let applicationUrl: URL
    try {
      applicationUrl = new URL(form.application_url)
    } catch {
      toast.error('Enter a valid HTTPS application URL.')
      return
    }
    if (applicationUrl.protocol !== 'https:' || applicationUrl.username || applicationUrl.password) {
      toast.error('Application links must use HTTPS and cannot contain embedded credentials.')
      return
    }
    const canonicalUrl = canonicalizeJobUrl(applicationUrl.toString())
    const externalId = `${form.source_platform}-${canonicalUrl}`
    const { error } = await supabase.from('discovered_jobs').insert({
      user_id: user.id,
      external_job_id: externalId,
      title: form.title,
      company: form.company,
      location: form.location,
      work_mode: form.work_mode,
      job_type: form.job_type,
      salary: form.salary,
      experience: form.experience,
      required_skills: form.skills.split(',').map((item) => item.trim()).filter(Boolean),
      description: form.description,
      application_url: applicationUrl.toString(),
      canonical_url: canonicalUrl,
      source_platform: form.source_platform,
    })
    if (error?.code === '23505') toast.error('This application URL is already saved.')
    else if (error) toast.error(getErrorMessage(error))
    else {
      toast.success('Job saved. CareerTrack does not claim external submission.')
      setShowAdd(false)
      setForm({ title: '', company: '', location: '', work_mode: 'Remote', job_type: 'Full-Time', salary: '', experience: '', skills: '', description: '', application_url: '', source_platform: 'LinkedIn' })
      await load()
    }
  }

  const prepareApplication = async (job: DiscoveredJob) => {
    if (!user) return
    const { data: existing, error: existingError } = await supabase
      .from('applications')
      .select('id')
      .eq('user_id', user.id)
      .eq('job_id', job.external_job_id)
      .maybeSingle()
    if (existingError) {
      toast.error(getErrorMessage(existingError))
      return
    }
    if (existing) {
      toast.info('This job is already in your application tracker.')
      return
    }
    try {
      await createApplication(user.id, {
        company_name: job.company,
        company_website: '',
        company_career_page: job.application_url,
        job_title: job.title,
        job_id: job.external_job_id,
        location: job.location,
        work_mode: job.work_mode === 'On-site' ? 'Onsite' : (job.work_mode as 'Remote' | 'Hybrid' | 'Onsite' | ''),
        company_type: '',
        job_category: 'Other',
        employment_type: job.job_type === 'Internship' ? 'Internship' : job.job_type === 'Contract' ? 'Contract' : 'Full-Time',
        expected_ctc: '',
        offered_ctc: '',
        eligibility_criteria: matches[job.id]?.eligibility_status || '',
        graduation_batch: profile?.graduation_batch || '',
        required_skills: job.required_skills.join(', '),
        job_description: job.description,
        application_date: new Date().toISOString().slice(0, 10),
        application_source: job.source_platform,
        application_link: job.application_url,
        application_id: '',
        resume_version: '',
        current_status: 'Interested',
        recruiter_name: '',
        recruiter_email: '',
        contact_number: '',
        notes: 'Prepared from CareerTrack job discovery. Submission is not confirmed.',
        next_action: 'Open application link and complete the employer-required process',
      })
      toast.success('Application record prepared in review mode.')
    } catch (error) {
      toast.error(getErrorMessage(error))
    }
  }

  const visibleJobs = jobs.filter((job) =>
    `${job.title} ${job.company} ${job.location} ${job.required_skills.join(' ')}`
      .toLowerCase().includes(filter.toLowerCase())
  )

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">Find Jobs</h1>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">Configured public feeds and your manual discoveries. No bypassed logins or CAPTCHA.</p>
        </div>
        <Button onClick={() => setShowAdd((value) => !value)}><Plus className="h-4 w-4" />Add discovered job</Button>
      </div>

      <div className="flex flex-wrap gap-2">
        {SOURCES.map((source) => (
          <a key={source} href={source === 'LinkedIn' ? 'https://www.linkedin.com/jobs/' : source === 'Naukri' ? 'https://www.naukri.com/' : source === 'Indeed' ? 'https://in.indeed.com/' : source === 'Internshala' ? 'https://internshala.com/jobs/' : source === 'Unstop' ? 'https://unstop.com/jobs' : '#'} target="_blank" rel="noreferrer"
            className="rounded-lg border border-slate-200 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800">
            {source}<ExternalLink className="ml-1 inline h-3 w-3" />
          </a>
        ))}
      </div>

      {showAdd && (
        <Card>
          <CardHeader><CardTitle>Save a job you discovered</CardTitle></CardHeader>
          <CardContent>
            <div className="grid gap-4 sm:grid-cols-2">
              {[
                ['title','Job title'],['company','Company'],['location','Location'],['salary','Salary or stipend'],
                ['experience','Experience requirement'],['skills','Required skills (comma-separated)'],['application_url','Application URL'],
              ].map(([field,label]) => (
                <div key={field}>
                  <Label htmlFor={field}>{label}</Label>
                  <Input id={field} value={String(form[field as keyof typeof form])} onChange={(event) => setForm((current) => ({ ...current, [field]: event.target.value }))} />
                </div>
              ))}
              <div><Label htmlFor="work_mode">Work mode</Label><Select id="work_mode" value={form.work_mode} onChange={(event) => setForm((current) => ({ ...current, work_mode: event.target.value }))}><option>Remote</option><option>Hybrid</option><option>On-site</option></Select></div>
              <div><Label htmlFor="job_type">Job type</Label><Select id="job_type" value={form.job_type} onChange={(event) => setForm((current) => ({ ...current, job_type: event.target.value }))}><option>Full-Time</option><option>Internship</option><option>Part-time</option><option>Contract</option></Select></div>
              <div><Label htmlFor="source">Source</Label><Select id="source" value={form.source_platform} onChange={(event) => setForm((current) => ({ ...current, source_platform: event.target.value }))}>{SOURCES.map((source) => <option key={source}>{source}</option>)}</Select></div>
              <div className="sm:col-span-2"><Label htmlFor="description">Job description</Label><textarea id="description" className="min-h-28 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-900" value={form.description} onChange={(event) => setForm((current) => ({ ...current, description: event.target.value }))} /></div>
            </div>
            <div className="mt-4 flex justify-end"><Button onClick={addJob}>Save job</Button></div>
          </CardContent>
        </Card>
      )}

      <div className="relative max-w-md">
        <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
        <Input className="pl-9" placeholder="Search jobs, companies, skills..." value={filter} onChange={(event) => setFilter(event.target.value)} />
      </div>

      {loading ? <LoadingSpinner /> : visibleJobs.length === 0 ? (
        <EmptyState icon={Search} title="No discovered jobs" description="Open a job portal or add a job you found externally." />
      ) : (
        <div className="grid gap-4 xl:grid-cols-2">
          {visibleJobs.map((job) => {
            const match = matches[job.id]
            return (
              <Card key={job.id}>
                <CardContent className="pt-5">
                  <div className="flex items-start justify-between gap-3">
                    <div><h2 className="font-semibold text-slate-900 dark:text-white">{job.title}</h2><p className="text-sm text-slate-600 dark:text-slate-300">{job.company}</p></div>
                    <button type="button" onClick={() => toggleSaved(job)} aria-label={job.saved ? 'Unsave job' : 'Save job'} className="text-indigo-600">
                      {job.saved ? <BookmarkCheck className="h-5 w-5" /> : <Bookmark className="h-5 w-5" />}
                    </button>
                  </div>
                  <div className="mt-3 flex flex-wrap gap-2 text-xs text-slate-500">
                    {[job.location,job.work_mode,job.job_type,job.salary].filter(Boolean).map((item) => <span key={item} className="rounded-full bg-slate-100 px-2 py-1 dark:bg-slate-800">{item}</span>)}
                  </div>
                  {match && (
                    <div className="mt-4 rounded-lg border border-indigo-100 bg-indigo-50 p-3 text-sm dark:border-indigo-900 dark:bg-indigo-950/40">
                      <div className="flex items-center gap-2 font-semibold text-indigo-700 dark:text-indigo-300"><Target className="h-4 w-4" />{match.score}% match · {match.eligibility_status}</div>
                      <p className="mt-1 text-xs text-slate-600 dark:text-slate-300">Matching: {match.matching_skills.join(', ') || 'None detected'} · Missing: {match.missing_skills.join(', ') || 'None detected'}</p>
                    </div>
                  )}
                  <div className="mt-4 flex flex-wrap gap-2">
                    <Button size="sm" variant="outline" onClick={() => calculateMatch(job)}><Target className="h-4 w-4" />Calculate match</Button>
                    <Button size="sm" onClick={() => prepareApplication(job)}>Prepare application</Button>
                    <a href={job.application_url} target="_blank" rel="noreferrer"><Button size="sm" variant="outline"><ExternalLink className="h-4 w-4" />Open {job.source_platform}</Button></a>
                  </div>
                </CardContent>
              </Card>
            )
          })}
        </div>
      )}
    </div>
  )
}
