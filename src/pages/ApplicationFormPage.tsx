import * as React from 'react'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { AlertTriangle, ArrowLeft, Loader2, Save } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/Button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/Card'
import { LoadingSpinner } from '@/components/ui/Feedback'
import { Input, Label, Select, Textarea } from '@/components/ui/FormControls'
import { useAuth } from '@/contexts/AuthContext'
import {
  createApplication,
  fetchApplicationById,
  fetchApplications,
  updateApplication,
} from '@/lib/api'
import {
  APPLICATION_SOURCES,
  APPLICATION_STATUSES,
  COMPANY_TYPES,
  EMPLOYMENT_TYPES,
  JOB_CATEGORIES,
  WORK_MODES,
  type Application,
} from '@/types/database'

const applicationSchema = z.object({
  company_name: z.string().trim().min(1, 'Company name is required'),
  company_website: z.string().trim().optional().default(''),
  company_career_page: z.string().trim().optional().default(''),
  job_title: z.string().trim().min(1, 'Job title is required'),
  job_id: z.string().trim().optional().default(''),
  location: z.string().trim().optional().default(''),
  work_mode: z.string().optional().default('Onsite'),
  company_type: z.string().optional().default('Product-Based'),

  job_category: z.string().optional().default('SDE'),
  employment_type: z.string().optional().default('Full-Time'),
  expected_ctc: z.string().trim().optional().default(''),
  offered_ctc: z.string().trim().optional().default(''),
  eligibility_criteria: z.string().trim().optional().default(''),
  graduation_batch: z.string().trim().optional().default(''),
  required_skills: z.string().trim().optional().default(''),
  job_description: z.string().trim().optional().default(''),

  application_date: z.string().min(1, 'Application date is required'),
  application_source: z.string().optional().default('Company Website'),
  application_link: z.string().trim().optional().default(''),
  application_id: z.string().trim().optional().default(''),
  resume_version: z.string().trim().optional().default(''),
  current_status: z.string().min(1, 'Current status is required'),
  recruiter_name: z.string().trim().optional().default(''),
  recruiter_email: z.string().trim().optional().default(''),
  contact_number: z.string().trim().optional().default(''),
  next_action: z.string().trim().optional().default(''),
  notes: z.string().trim().optional().default(''),
})

type ApplicationFormValues = z.infer<typeof applicationSchema>

export function ApplicationFormPage() {
  const { id } = useParams()
  const isEdit = Boolean(id)
  const navigate = useNavigate()
  const { user } = useAuth()

  const [loading, setLoading] = React.useState(true)
  const [existingApps, setExistingApps] = React.useState<Application[]>([])
  const [previousStatus, setPreviousStatus] = React.useState<string>('')

  const today = new Date().toISOString().split('T')[0]

  const form = useForm({
    resolver: zodResolver(applicationSchema),
    defaultValues: {
      company_name: '',
      company_website: '',
      company_career_page: '',
      job_title: '',
      job_id: '',
      location: '',
      work_mode: 'Onsite',
      company_type: 'Product-Based',
      job_category: 'SDE',
      employment_type: 'Full-Time',
      expected_ctc: '',
      offered_ctc: '',
      eligibility_criteria: '',
      graduation_batch: '',
      required_skills: '',
      job_description: '',
      application_date: today,
      application_source: 'Other',
      application_link: '',
      application_id: '',
      resume_version: '',
      current_status: 'Interested',
      recruiter_name: '',
      recruiter_email: '',
      contact_number: '',
      next_action: '',
      notes: '',
    },
  })

  React.useEffect(() => {
    if (!user) return
    let active = true
    setLoading(true)

    const load = async () => {
      try {
        const all = await fetchApplications(user.id)
        if (!active) return
        setExistingApps(all)

        if (isEdit && id) {
          const app = await fetchApplicationById(id, user.id)
          if (!active) return
          if (!app) {
            toast.error('Application not found')
            navigate('/applications', { replace: true })
            return
          }
          setPreviousStatus(app.current_status)
          form.reset({
            company_name: app.company_name,
            company_website: app.company_website || '',
            company_career_page: app.company_career_page || '',
            job_title: app.job_title,
            job_id: app.job_id || '',
            location: app.location || '',
            work_mode: app.work_mode || 'Onsite',
            company_type: app.company_type || 'Product-Based',
            job_category: app.job_category || 'SDE',
            employment_type: app.employment_type || 'Full-Time',
            expected_ctc: app.expected_ctc || '',
            offered_ctc: app.offered_ctc || '',
            eligibility_criteria: app.eligibility_criteria || '',
            graduation_batch: app.graduation_batch || '',
            required_skills: app.required_skills || '',
            job_description: app.job_description || '',
            application_date: app.application_date,
            application_source: app.application_source || 'Company Website',
            application_link: app.application_link || '',
            application_id: app.application_id || '',
            resume_version: app.resume_version || '',
            current_status: app.current_status,
            recruiter_name: app.recruiter_name || '',
            recruiter_email: app.recruiter_email || '',
            contact_number: app.contact_number || '',
            next_action: app.next_action || '',
            notes: app.notes || '',
          })
        }
      } catch (err) {
        toast.error(err instanceof Error ? err.message : 'Failed to load application')
      } finally {
        if (active) setLoading(false)
      }
    }

    load()
    return () => {
      active = false
    }
  }, [user, id, isEdit, navigate, form])

  const watchedCompany = form.watch('company_name')
  const watchedRole = form.watch('job_title')

  const duplicateMatch = React.useMemo(() => {
    if (!watchedCompany.trim() || !watchedRole.trim()) return null
    const c = watchedCompany.trim().toLowerCase()
    const r = watchedRole.trim().toLowerCase()
    return existingApps.find(
      (a) =>
        a.id !== id &&
        a.company_name.trim().toLowerCase() === c &&
        a.job_title.trim().toLowerCase() === r
    )
  }, [existingApps, watchedCompany, watchedRole, id])

  const onSubmit = async (values: ApplicationFormValues) => {
    if (!user) return
    if (values.current_status === 'Applied' && previousStatus !== 'Applied') {
      const confirmed = window.confirm(
        'This records your own manual confirmation. CareerTrack cannot independently verify it; a reference you enter is not proof. Continue?',
      )
      if (!confirmed) return
    }
    try {
      if (isEdit && id) {
        await updateApplication(id, user.id, values, previousStatus)
        toast.success('Application updated successfully!')
        navigate(`/companies/${id}`)
      } else {
        const created = await createApplication(user.id, values)
        toast.success('Application added to CareerTrack!')
        navigate(`/companies/${created.id}`)
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to save application')
    }
  }

  if (loading) {
    return <LoadingSpinner label="Loading application form..." />
  }

  return (
    <div className="space-y-6 max-w-5xl">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <Link to="/applications">
            <Button variant="outline" size="icon">
              <ArrowLeft className="h-4 w-4" />
            </Button>
          </Link>
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
              {isEdit ? 'Edit Job Application' : 'Add New Job Application'}
            </h1>
            <p className="mt-0.5 text-sm text-slate-500 dark:text-slate-400">
              {isEdit
                ? 'Update company, role, or application status details.'
                : 'Log a new opportunity with full company, role, and recruiter details.'}
            </p>
          </div>
        </div>
      </div>

      {duplicateMatch && (
        <div className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950/60 dark:text-amber-200 flex items-start gap-3">
          <AlertTriangle className="h-5 w-5 shrink-0 text-amber-600 dark:text-amber-400" />
          <div>
            <p className="font-semibold">Possible Duplicate Application Detected</p>
            <p className="mt-0.5">
              You already have an application for{' '}
              <span className="font-medium">{duplicateMatch.job_title}</span> at{' '}
              <span className="font-medium">{duplicateMatch.company_name}</span> (applied{' '}
              {duplicateMatch.application_date}, status: {duplicateMatch.current_status}).{' '}
              <Link
                to={`/companies/${duplicateMatch.id}`}
                className="underline font-medium"
              >
                View existing entry
              </Link>
            </p>
          </div>
        </div>
      )}

      <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-6" noValidate>
        {/* Company Details */}
        <Card>
          <CardHeader>
            <CardTitle>1. Company Details</CardTitle>
          </CardHeader>
          <CardContent className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <div>
              <Label htmlFor="company_name" required>
                Company Name
              </Label>
              <Input
                id="company_name"
                placeholder="e.g. Google, Razorpay, TCS"
                {...form.register('company_name')}
              />
              {form.formState.errors.company_name && (
                <p className="mt-1 text-xs text-red-600">
                  {form.formState.errors.company_name.message}
                </p>
              )}
            </div>

            <div>
              <Label htmlFor="job_title" required>
                Job Title
              </Label>
              <Input
                id="job_title"
                placeholder="e.g. Software Engineer - 2027"
                {...form.register('job_title')}
              />
              {form.formState.errors.job_title && (
                <p className="mt-1 text-xs text-red-600">
                  {form.formState.errors.job_title.message}
                </p>
              )}
            </div>

            <div>
              <Label htmlFor="job_id">Job ID / Requisition ID</Label>
              <Input
                id="job_id"
                placeholder="e.g. REQ-2027-412"
                {...form.register('job_id')}
              />
            </div>

            <div>
              <Label htmlFor="location">Location</Label>
              <Input
                id="location"
                placeholder="e.g. Bengaluru, Hyderabad"
                {...form.register('location')}
              />
            </div>

            <div>
              <Label htmlFor="work_mode">Work Mode</Label>
              <Select id="work_mode" {...form.register('work_mode')}>
                {WORK_MODES.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </Select>
            </div>

            <div>
              <Label htmlFor="company_type">Company Type</Label>
              <Select id="company_type" {...form.register('company_type')}>
                {COMPANY_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </Select>
            </div>

            <div>
              <Label htmlFor="company_website">Company Website</Label>
              <Input
                id="company_website"
                type="url"
                placeholder="https://company.com"
                {...form.register('company_website')}
              />
            </div>

            <div className="sm:col-span-2">
              <Label htmlFor="company_career_page">Company Career Page</Label>
              <Input
                id="company_career_page"
                type="url"
                placeholder="https://company.com/careers"
                {...form.register('company_career_page')}
              />
            </div>
          </CardContent>
        </Card>

        {/* Job Details */}
        <Card>
          <CardHeader>
            <CardTitle>2. Job Details</CardTitle>
          </CardHeader>
          <CardContent className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <div>
              <Label htmlFor="job_category">Job Category</Label>
              <Select id="job_category" {...form.register('job_category')}>
                {JOB_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </Select>
            </div>

            <div>
              <Label htmlFor="employment_type">Employment Type</Label>
              <Select id="employment_type" {...form.register('employment_type')}>
                {EMPLOYMENT_TYPES.map((e) => (
                  <option key={e} value={e}>
                    {e}
                  </option>
                ))}
              </Select>
            </div>

            <div>
              <Label htmlFor="graduation_batch">Graduation Batch</Label>
              <Input
                id="graduation_batch"
                placeholder="2027"
                {...form.register('graduation_batch')}
              />
            </div>

            <div>
              <Label htmlFor="expected_ctc">Expected CTC</Label>
              <Input
                id="expected_ctc"
                placeholder="e.g. 12 LPA"
                {...form.register('expected_ctc')}
              />
            </div>

            <div>
              <Label htmlFor="offered_ctc">Offered CTC</Label>
              <Input
                id="offered_ctc"
                placeholder="e.g. 14.5 LPA"
                {...form.register('offered_ctc')}
              />
            </div>

            <div>
              <Label htmlFor="eligibility_criteria">Eligibility Criteria</Label>
              <Input
                id="eligibility_criteria"
                placeholder="e.g. 7.5+ CGPA, B.Tech CSE/IT"
                {...form.register('eligibility_criteria')}
              />
            </div>

            <div className="sm:col-span-2 lg:col-span-3">
              <Label htmlFor="required_skills">Required Skills</Label>
              <Input
                id="required_skills"
                placeholder="e.g. React, TypeScript, Node.js, PostgreSQL, DSA"
                {...form.register('required_skills')}
              />
            </div>

            <div className="sm:col-span-2 lg:col-span-3">
              <Label htmlFor="job_description">Job Description</Label>
              <Textarea
                id="job_description"
                rows={4}
                placeholder="Paste key responsibilities, qualifications, or JD summary..."
                {...form.register('job_description')}
              />
            </div>
          </CardContent>
        </Card>

        {/* Application Details */}
        <Card>
          <CardHeader>
            <CardTitle>3. Application & Recruiter Details</CardTitle>
          </CardHeader>
          <CardContent className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <div>
              <Label htmlFor="application_date" required>
                Application Date
              </Label>
              <Input
                id="application_date"
                type="date"
                {...form.register('application_date')}
              />
              {form.formState.errors.application_date && (
                <p className="mt-1 text-xs text-red-600">
                  {form.formState.errors.application_date.message}
                </p>
              )}
            </div>

            <div>
              <Label htmlFor="application_source">Application Source</Label>
              <Select id="application_source" {...form.register('application_source')}>
                {APPLICATION_SOURCES.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </Select>
            </div>

            <div>
              <Label htmlFor="current_status" required>
                Current Status
              </Label>
              <Select id="current_status" {...form.register('current_status')}>
                {APPLICATION_STATUSES.map((st) => (
                  <option
                    key={st}
                    value={st}
                    disabled={st === 'Application Submitted'}
                  >
                    {st === 'Applied' ? 'Applied (manual confirmation)' : st}
                  </option>
                ))}
              </Select>
            </div>

            <div>
              <Label htmlFor="application_link">Application Link</Label>
              <Input
                id="application_link"
                type="url"
                placeholder="https://..."
                {...form.register('application_link')}
              />
            </div>

            <div>
              <Label htmlFor="application_id">User-reported reference (unverified)</Label>
              <Input
                id="application_id"
                placeholder="Optional reference for your own records"
                {...form.register('application_id')}
              />
            </div>

            <div>
              <Label htmlFor="resume_version">Resume Version</Label>
              <Input
                id="resume_version"
                placeholder="e.g. Resume_SDE_v4.pdf"
                {...form.register('resume_version')}
              />
            </div>

            <div>
              <Label htmlFor="recruiter_name">Recruiter Name</Label>
              <Input
                id="recruiter_name"
                placeholder="e.g. Priya Verma"
                {...form.register('recruiter_name')}
              />
            </div>

            <div>
              <Label htmlFor="recruiter_email">Recruiter Email</Label>
              <Input
                id="recruiter_email"
                type="email"
                placeholder="recruiter@company.com"
                {...form.register('recruiter_email')}
              />
            </div>

            <div>
              <Label htmlFor="contact_number">Contact Number</Label>
              <Input
                id="contact_number"
                placeholder="+91 ..."
                {...form.register('contact_number')}
              />
            </div>

            <div className="sm:col-span-2 lg:col-span-3">
              <Label htmlFor="next_action">Next Action</Label>
              <Input
                id="next_action"
                placeholder="e.g. Complete OA by Friday, Follow up with recruiter on Monday"
                {...form.register('next_action')}
              />
            </div>

            <div className="sm:col-span-2 lg:col-span-3">
              <Label htmlFor="notes">Notes</Label>
              <Textarea
                id="notes"
                rows={3}
                placeholder="Referral details, prep notes, compensation notes..."
                {...form.register('notes')}
              />
            </div>
          </CardContent>
        </Card>

        <div className="flex items-center justify-end gap-3">
          <Link to="/applications">
            <Button type="button" variant="outline">
              Cancel
            </Button>
          </Link>
          <Button type="submit" disabled={form.formState.isSubmitting}>
            {form.formState.isSubmitting ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                Saving...
              </>
            ) : (
              <>
                <Save className="h-4 w-4" />
                {isEdit ? 'Save Changes' : 'Save Application'}
              </>
            )}
          </Button>
        </div>
      </form>
    </div>
  )
}
