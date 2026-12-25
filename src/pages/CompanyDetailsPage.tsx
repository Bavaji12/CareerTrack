import * as React from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import {
  ArrowLeft,
  Bell,
  Building2,
  ClipboardCheck,
  Clock,
  Download,
  Edit3,
  ExternalLink,
  FileText,
  Globe,
  Mail,
  MapPin,
  Phone,
  Trash2,
  Upload,
  User,
  Users,
} from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/Button'
import { Card, CardContent, CardHeader, CardTitle, StatusBadge } from '@/components/ui/Card'
import { LoadingSpinner } from '@/components/ui/Feedback'
import { Input, Label, Select } from '@/components/ui/FormControls'
import { ApplicationExecutionPanel } from '@/components/applications/ApplicationExecutionPanel'
import { useAuth } from '@/contexts/AuthContext'
import {
  deleteDocument,
  fetchApplicationById,
  fetchAssessments,
  fetchDocuments,
  fetchInterviews,
  fetchReminders,
  fetchStatusHistory,
  getDocumentDownloadUrl,
  updateApplication,
  uploadDocument,
} from '@/lib/api'
import { formatDate, formatDateTime, formatFileSize } from '@/lib/utils'
import {
  APPLICATION_STATUSES,
  DOCUMENT_CATEGORIES,
  type Application,
  type Assessment,
  type DocumentRecord,
  type Interview,
  type Reminder,
  type StatusHistoryEntry,
} from '@/types/database'

export function CompanyDetailsPage() {
  const { id } = useParams()
  const navigate = useNavigate()
  const { user } = useAuth()

  const [application, setApplication] = React.useState<Application | null>(null)
  const [history, setHistory] = React.useState<StatusHistoryEntry[]>([])
  const [interviews, setInterviews] = React.useState<Interview[]>([])
  const [assessments, setAssessments] = React.useState<Assessment[]>([])
  const [reminders, setReminders] = React.useState<Reminder[]>([])
  const [documents, setDocuments] = React.useState<DocumentRecord[]>([])
  const [loading, setLoading] = React.useState(true)

  // File upload state
  const [docCategory, setDocCategory] = React.useState('Resume')
  const [docNotes, setDocNotes] = React.useState('')
  const [uploading, setUploading] = React.useState(false)

  const loadAll = React.useCallback(async () => {
    if (!user || !id) return
    setLoading(true)
    try {
      const app = await fetchApplicationById(id, user.id)
      if (!app) {
        toast.error('Application not found')
        navigate('/applications', { replace: true })
        return
      }
      setApplication(app)

      const [hist, ints, asses, rems, docs] = await Promise.all([
        fetchStatusHistory(id, user.id),
        fetchInterviews(user.id, id),
        fetchAssessments(user.id, id),
        fetchReminders(user.id, id),
        fetchDocuments(user.id, id),
      ])
      setHistory(hist)
      setInterviews(ints)
      setAssessments(asses)
      setReminders(rems)
      setDocuments(docs)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to load details')
    } finally {
      setLoading(false)
    }
  }, [user, id, navigate])

  React.useEffect(() => {
    loadAll()
  }, [loadAll])

  const handleStatusChange = async (newStatus: string) => {
    if (!user || !application || newStatus === application.current_status) return
    const prev = application.current_status
    try {
      const updated = await updateApplication(
        application.id,
        user.id,
        { current_status: newStatus },
        prev
      )
      setApplication(updated)
      const hist = await fetchStatusHistory(application.id, user.id)
      setHistory(hist)
      toast.success(`Status updated to ${newStatus}`)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to update status')
    }
  }

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file || !user || !application) return
    if (file.size > 10 * 1024 * 1024) {
      toast.error('File size must be under 10 MB')
      return
    }
    setUploading(true)
    try {
      const created = await uploadDocument(
        user.id,
        file,
        docCategory,
        application.id,
        docNotes
      )
      setDocuments((list) => [created, ...list])
      setDocNotes('')
      toast.success(`${file.name} uploaded!`)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to upload file')
    } finally {
      setUploading(false)
      e.target.value = ''
    }
  }

  const handleDownload = async (doc: DocumentRecord) => {
    try {
      const url = await getDocumentDownloadUrl(doc.storage_path)
      window.open(url, '_blank', 'noopener,noreferrer')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to generate download link')
    }
  }

  const handleDeleteDoc = async (doc: DocumentRecord) => {
    if (!user) return
    try {
      await deleteDocument(doc, user.id)
      setDocuments((list) => list.filter((d) => d.id !== doc.id))
      toast.success('Document deleted')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to delete document')
    }
  }

  if (loading || !application) {
    return <LoadingSpinner label="Loading company dossier..." />
  }

  return (
    <div className="space-y-6 max-w-6xl">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex items-start gap-3">
          <Link to="/applications">
            <Button variant="outline" size="icon">
              <ArrowLeft className="h-4 w-4" />
            </Button>
          </Link>
          <div>
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
                {application.company_name}
              </h1>
              <StatusBadge status={application.current_status} />
            </div>
            <p className="mt-1 text-sm font-medium text-slate-600 dark:text-slate-300">
              {application.job_title}
              {application.job_id ? ` · ${application.job_id}` : ''}
              {application.location ? ` · ${application.location}` : ''}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Select
            value={application.current_status}
            onChange={(e) => handleStatusChange(e.target.value)}
            className="w-52"
          >
            {APPLICATION_STATUSES.map((st) => (
              <option key={st} value={st}>
                {st}
              </option>
            ))}
          </Select>
          <Link to={`/applications/${application.id}/edit`}>
            <Button variant="outline" size="sm">
              <Edit3 className="h-4 w-4" />
              Edit
            </Button>
          </Link>
        </div>
      </div>

      <ApplicationExecutionPanel
        applicationId={application.id}
        applicationLink={application.application_link}
        applicationSource={application.application_source}
        currentStatus={application.current_status}
        onExecutionComplete={() => { void loadAll() }}
      />

      {/* Main Grid */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        {/* Left 2 Columns */}
        <div className="space-y-6 lg:col-span-2">
          {/* Company & Job Details */}
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Building2 className="h-4 w-4 text-indigo-600 dark:text-indigo-400" />
                Company & Job Information
              </CardTitle>
            </CardHeader>
            <CardContent className="grid grid-cols-1 gap-4 sm:grid-cols-2 text-sm">
              <div>
                <p className="text-xs text-slate-500">Company Type</p>
                <p className="font-medium text-slate-900 dark:text-slate-100">
                  {application.company_type || '—'}
                </p>
              </div>
              <div>
                <p className="text-xs text-slate-500">Work Mode & Location</p>
                <p className="font-medium text-slate-900 dark:text-slate-100 inline-flex items-center gap-1">
                  <MapPin className="h-3.5 w-3.5 text-slate-400" />
                  {application.location || '—'} ({application.work_mode || '—'})
                </p>
              </div>
              <div>
                <p className="text-xs text-slate-500">Job Category / Type</p>
                <p className="font-medium text-slate-900 dark:text-slate-100">
                  {application.job_category} · {application.employment_type}
                </p>
              </div>
              <div>
                <p className="text-xs text-slate-500">Compensation (Expected / Offered)</p>
                <p className="font-medium text-slate-900 dark:text-slate-100">
                  {application.expected_ctc || '—'} / {application.offered_ctc || '—'}
                </p>
              </div>
              <div>
                <p className="text-xs text-slate-500">Applied Date & Source</p>
                <p className="font-medium text-slate-900 dark:text-slate-100">
                  {formatDate(application.application_date)} · {application.application_source}
                </p>
              </div>
              <div>
                <p className="text-xs text-slate-500">Resume Version</p>
                <p className="font-medium text-slate-900 dark:text-slate-100">
                  {application.resume_version || '—'}
                </p>
              </div>

              {application.required_skills && (
                <div className="sm:col-span-2">
                  <p className="text-xs text-slate-500">Required Skills</p>
                  <p className="font-medium text-slate-900 dark:text-slate-100">
                    {application.required_skills}
                  </p>
                </div>
              )}

              {application.job_description && (
                <div className="sm:col-span-2">
                  <p className="text-xs text-slate-500">Job Description</p>
                  <p className="mt-1 whitespace-pre-line text-slate-700 dark:text-slate-300">
                    {application.job_description}
                  </p>
                </div>
              )}

              {application.notes && (
                <div className="sm:col-span-2">
                  <p className="text-xs text-slate-500">Personal Notes</p>
                  <p className="mt-1 whitespace-pre-line text-slate-700 dark:text-slate-300">
                    {application.notes}
                  </p>
                </div>
              )}

              <div className="sm:col-span-2 flex flex-wrap gap-3 pt-1">
                {application.company_website && (
                  <a
                    href={application.company_website}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-xs font-medium text-indigo-600 hover:underline dark:text-indigo-400"
                  >
                    <Globe className="h-3.5 w-3.5" /> Company Website
                  </a>
                )}
                {application.company_career_page && (
                  <a
                    href={application.company_career_page}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-xs font-medium text-indigo-600 hover:underline dark:text-indigo-400"
                  >
                    <ExternalLink className="h-3.5 w-3.5" /> Career Page
                  </a>
                )}
                {application.application_link && (
                  <a
                    href={application.application_link}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-xs font-medium text-indigo-600 hover:underline dark:text-indigo-400"
                  >
                    <ExternalLink className="h-3.5 w-3.5" /> Application Portal
                  </a>
                )}
              </div>
            </CardContent>
          </Card>

          {/* Interview History */}
          <Card>
            <CardHeader className="flex flex-row items-center justify-between">
              <CardTitle className="flex items-center gap-2">
                <Users className="h-4 w-4 text-indigo-600 dark:text-indigo-400" />
                Interview History ({interviews.length})
              </CardTitle>
              <Link to="/interviews">
                <Button variant="outline" size="sm">
                  Manage Interviews
                </Button>
              </Link>
            </CardHeader>
            <CardContent>
              {interviews.length === 0 ? (
                <p className="text-sm text-slate-500 dark:text-slate-400">
                  No interview rounds logged for this application yet.
                </p>
              ) : (
                <div className="divide-y divide-slate-100 dark:divide-slate-800">
                  {interviews.map((int) => (
                    <div key={int.id} className="py-3 space-y-1">
                      <div className="flex items-center justify-between">
                        <p className="text-sm font-semibold text-slate-900 dark:text-white">
                          {int.interview_round}
                        </p>
                        <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                          {int.interview_result}
                        </span>
                      </div>
                      <p className="text-xs text-slate-500">
                        {formatDate(int.interview_date)} {int.interview_time} · {int.interview_mode}
                        {int.interviewer_name ? ` · Interviewer: ${int.interviewer_name}` : ''}
                      </p>
                      {int.questions_asked && (
                        <p className="text-xs text-slate-600 dark:text-slate-300">
                          Questions: {int.questions_asked}
                        </p>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>

          {/* Assessment History */}
          <Card>
            <CardHeader className="flex flex-row items-center justify-between">
              <CardTitle className="flex items-center gap-2">
                <ClipboardCheck className="h-4 w-4 text-indigo-600 dark:text-indigo-400" />
                Assessment History ({assessments.length})
              </CardTitle>
              <Link to="/assessments">
                <Button variant="outline" size="sm">
                  Manage Assessments
                </Button>
              </Link>
            </CardHeader>
            <CardContent>
              {assessments.length === 0 ? (
                <p className="text-sm text-slate-500 dark:text-slate-400">
                  No assessments linked to this application yet.
                </p>
              ) : (
                <div className="divide-y divide-slate-100 dark:divide-slate-800">
                  {assessments.map((a) => (
                    <div key={a.id} className="py-3 space-y-1">
                      <div className="flex items-center justify-between">
                        <p className="text-sm font-semibold text-slate-900 dark:text-white">
                          {a.assessment_name}
                        </p>
                        <span className="rounded-full bg-violet-50 px-2.5 py-0.5 text-xs font-medium text-violet-700 dark:bg-violet-950 dark:text-violet-300">
                          {a.result}
                        </span>
                      </div>
                      <p className="text-xs text-slate-500">
                        {formatDate(a.assessment_date)}
                        {a.assessment_platform ? ` · ${a.assessment_platform}` : ''}
                        {a.score !== null ? ` · Score: ${a.score}/${a.total_marks ?? '—'}` : ''}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>

          {/* Documents / File Management */}
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <FileText className="h-4 w-4 text-indigo-600 dark:text-indigo-400" />
                Documents ({documents.length})
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 rounded-xl border border-dashed border-slate-300 p-4 dark:border-slate-700">
                <div>
                  <Label>Document Type</Label>
                  <Select
                    value={docCategory}
                    onChange={(e) => setDocCategory(e.target.value)}
                  >
                    {DOCUMENT_CATEGORIES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </Select>
                </div>
                <div>
                  <Label>Notes (Optional)</Label>
                  <Input
                    placeholder="e.g. Tailored SDE resume"
                    value={docNotes}
                    onChange={(e) => setDocNotes(e.target.value)}
                  />
                </div>
                <div className="flex items-end">
                  <label className="w-full">
                    <input
                      type="file"
                      className="hidden"
                      onChange={handleFileUpload}
                      disabled={uploading}
                    />
                    <span className="inline-flex h-10 w-full cursor-pointer items-center justify-center gap-2 rounded-lg bg-indigo-600 px-4 text-sm font-medium text-white hover:bg-indigo-700">
                      <Upload className="h-4 w-4" />
                      {uploading ? 'Uploading...' : 'Upload File'}
                    </span>
                  </label>
                </div>
              </div>

              {documents.length === 0 ? (
                <p className="text-sm text-slate-500 dark:text-slate-400">
                  No documents uploaded for this application yet.
                </p>
              ) : (
                <div className="divide-y divide-slate-100 dark:divide-slate-800">
                  {documents.map((doc) => (
                    <div
                      key={doc.id}
                      className="flex items-center justify-between gap-3 py-2.5"
                    >
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-slate-900 dark:text-white truncate">
                          {doc.file_name}
                        </p>
                        <p className="text-xs text-slate-500">
                          {doc.document_category} · {formatFileSize(doc.file_size)} ·{' '}
                          {formatDate(doc.created_at)}
                        </p>
                      </div>
                      <div className="flex items-center gap-1">
                        <Button
                          variant="ghost"
                          size="icon"
                          onClick={() => handleDownload(doc)}
                          title="Download"
                        >
                          <Download className="h-4 w-4" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon"
                          className="text-red-600 hover:bg-red-50 dark:text-red-400"
                          onClick={() => handleDeleteDoc(doc)}
                          title="Delete"
                        >
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        </div>

        {/* Right Column: Recruiter, Activity Timeline, Reminders */}
        <div className="space-y-6">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <User className="h-4 w-4 text-indigo-600 dark:text-indigo-400" />
                Recruiter Contact
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-2.5 text-sm">
              <p className="font-medium text-slate-900 dark:text-white">
                {application.recruiter_name || 'No recruiter name listed'}
              </p>
              {application.recruiter_email && (
                <p className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
                  <Mail className="h-3.5 w-3.5 text-slate-400" />
                  <a
                    href={`mailto:${application.recruiter_email}`}
                    className="hover:underline"
                  >
                    {application.recruiter_email}
                  </a>
                </p>
              )}
              {application.contact_number && (
                <p className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
                  <Phone className="h-3.5 w-3.5 text-slate-400" />
                  {application.contact_number}
                </p>
              )}
              {application.next_action && (
                <div className="pt-2 border-t border-slate-100 dark:border-slate-800">
                  <p className="text-xs text-slate-500">Next Action</p>
                  <p className="text-xs font-medium text-indigo-600 dark:text-indigo-400">
                    {application.next_action}
                  </p>
                </div>
              )}
            </CardContent>
          </Card>

          {/* Activity Timeline */}
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Clock className="h-4 w-4 text-indigo-600 dark:text-indigo-400" />
                Activity Timeline
              </CardTitle>
            </CardHeader>
            <CardContent>
              {history.length === 0 ? (
                <p className="text-sm text-slate-500">No timeline entries yet.</p>
              ) : (
                <ol className="relative border-l border-slate-200 dark:border-slate-700 ml-2 space-y-4">
                  {history.map((entry) => (
                    <li key={entry.id} className="ml-4">
                      <span className="absolute -left-1.5 mt-1.5 h-3 w-3 rounded-full border border-white bg-indigo-600 dark:border-slate-900" />
                      <p className="text-xs font-semibold text-slate-900 dark:text-white">
                        {entry.new_status}
                      </p>
                      {entry.previous_status && (
                        <p className="text-[11px] text-slate-500">
                          From {entry.previous_status}
                        </p>
                      )}
                      <p className="text-[11px] text-slate-400">
                        {formatDateTime(entry.changed_at)}
                      </p>
                    </li>
                  ))}
                </ol>
              )}
            </CardContent>
          </Card>

          {/* Linked Reminders */}
          <Card>
            <CardHeader className="flex flex-row items-center justify-between">
              <CardTitle className="flex items-center gap-2">
                <Bell className="h-4 w-4 text-indigo-600 dark:text-indigo-400" />
                Reminders ({reminders.length})
              </CardTitle>
              <Link to="/reminders">
                <Button variant="ghost" size="sm">
                  View all
                </Button>
              </Link>
            </CardHeader>
            <CardContent>
              {reminders.length === 0 ? (
                <p className="text-xs text-slate-500">No reminders linked.</p>
              ) : (
                <div className="space-y-2">
                  {reminders.map((r) => (
                    <div
                      key={r.id}
                      className="rounded-lg border border-slate-100 p-2.5 text-xs dark:border-slate-800"
                    >
                      <p className="font-medium text-slate-900 dark:text-white">
                        {r.title}
                      </p>
                      <p className="text-slate-500">
                        Due {formatDate(r.due_date)} · {r.priority}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  )
}
