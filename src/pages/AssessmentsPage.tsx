import * as React from 'react'
import { ClipboardCheck, Edit3, ExternalLink, PlusCircle, Search, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { EmptyState, LoadingSpinner } from '@/components/ui/Feedback'
import { Input, Label, Select, Textarea } from '@/components/ui/FormControls'
import { Modal } from '@/components/ui/Modal'
import { useAuth } from '@/contexts/AuthContext'
import {
  createAssessment,
  deleteAssessment,
  fetchApplications,
  fetchAssessments,
  updateAssessment,
} from '@/lib/api'
import { formatDate } from '@/lib/utils'
import {
  ASSESSMENT_RESULTS,
  type Application,
  type Assessment,
} from '@/types/database'

const EMPTY_FORM = {
  application_id: '',
  assessment_name: '',
  company_name: '',
  assessment_date: new Date().toISOString().split('T')[0],
  assessment_platform: '',
  assessment_link: '',
  duration: '',
  topics_covered: '',
  score: '',
  total_marks: '',
  result: 'Pending',
  notes: '',
}

export function AssessmentsPage() {
  const { user } = useAuth()
  const [assessments, setAssessments] = React.useState<Assessment[]>([])
  const [applications, setApplications] = React.useState<Application[]>([])
  const [loading, setLoading] = React.useState(true)
  const [search, setSearch] = React.useState('')
  const [resultFilter, setResultFilter] = React.useState('ALL')

  const [modalOpen, setModalOpen] = React.useState(false)
  const [editing, setEditing] = React.useState<Assessment | null>(null)
  const [form, setForm] = React.useState(EMPTY_FORM)
  const [saving, setSaving] = React.useState(false)

  React.useEffect(() => {
    if (!user) return
    setLoading(true)
    Promise.all([fetchAssessments(user.id), fetchApplications(user.id)])
      .then(([asses, apps]) => {
        setAssessments(asses)
        setApplications(apps)
      })
      .catch((err) => {
        toast.error(err instanceof Error ? err.message : 'Failed to load assessments')
      })
      .finally(() => setLoading(false))
  }, [user])

  const openCreate = () => {
    setEditing(null)
    setForm(EMPTY_FORM)
    setModalOpen(true)
  }

  const openEdit = (item: Assessment) => {
    setEditing(item)
    setForm({
      application_id: item.application_id || '',
      assessment_name: item.assessment_name,
      company_name: item.company_name,
      assessment_date: item.assessment_date,
      assessment_platform: item.assessment_platform || '',
      assessment_link: item.assessment_link || '',
      duration: item.duration || '',
      topics_covered: item.topics_covered || '',
      score: item.score !== null ? String(item.score) : '',
      total_marks: item.total_marks !== null ? String(item.total_marks) : '',
      result: item.result || 'Pending',
      notes: item.notes || '',
    })
    setModalOpen(true)
  }

  const handleAppChange = (appId: string) => {
    const app = applications.find((a) => a.id === appId)
    setForm((prev) => ({
      ...prev,
      application_id: appId,
      company_name: app ? app.company_name : prev.company_name,
    }))
  }

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!user) return
    if (!form.assessment_name.trim() || !form.company_name.trim()) {
      toast.error('Assessment name and company are required.')
      return
    }
    setSaving(true)
    try {
      const payload = {
        application_id: form.application_id || null,
        assessment_name: form.assessment_name.trim(),
        company_name: form.company_name.trim(),
        assessment_date: form.assessment_date,
        assessment_platform: form.assessment_platform.trim(),
        assessment_link: form.assessment_link.trim(),
        duration: form.duration.trim(),
        topics_covered: form.topics_covered.trim(),
        score: form.score !== '' ? Number(form.score) : null,
        total_marks: form.total_marks !== '' ? Number(form.total_marks) : null,
        result: form.result,
        notes: form.notes.trim(),
      }

      if (editing) {
        const updated = await updateAssessment(editing.id, user.id, payload)
        setAssessments((list) => list.map((a) => (a.id === updated.id ? updated : a)))
        toast.success('Assessment updated!')
      } else {
        const created = await createAssessment(user.id, payload)
        setAssessments((list) => [created, ...list])
        toast.success('Assessment added!')
      }
      setModalOpen(false)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to save assessment')
    } finally {
      setSaving(false)
    }
  }

  const handleDelete = async (item: Assessment) => {
    if (!user) return
    try {
      await deleteAssessment(item.id, user.id)
      setAssessments((list) => list.filter((a) => a.id !== item.id))
      toast.success('Assessment deleted')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to delete assessment')
    }
  }

  const filtered = React.useMemo(() => {
    const q = search.trim().toLowerCase()
    return assessments.filter((a) => {
      if (resultFilter !== 'ALL' && a.result !== resultFilter) return false
      if (q) {
        const hay = `${a.assessment_name} ${a.company_name} ${a.assessment_platform} ${a.topics_covered}`.toLowerCase()
        if (!hay.includes(q)) return false
      }
      return true
    })
  }, [assessments, search, resultFilter])

  if (loading) return <LoadingSpinner label="Loading assessments..." />

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            Assessments
          </h1>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            Track coding tests, online assessments, platforms, scores, and topics covered.
          </p>
        </div>
        <Button onClick={openCreate}>
          <PlusCircle className="h-4 w-4" />
          Add Assessment
        </Button>
      </div>

      <Card className="p-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div className="relative sm:col-span-2">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
            <Input
              placeholder="Search assessment, company, platform, topics..."
              className="pl-9"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <Select value={resultFilter} onChange={(e) => setResultFilter(e.target.value)}>
            <option value="ALL">All Results</option>
            {ASSESSMENT_RESULTS.map((r) => (
              <option key={r} value={r}>
                {r}
              </option>
            ))}
          </Select>
        </div>
      </Card>

      {filtered.length === 0 ? (
        <EmptyState
          icon={ClipboardCheck}
          title="No assessments tracked yet"
          description="Keep track of HackerRank, Codility, CodeSignal, and company OA tests with scores and topics."
          action={
            <Button onClick={openCreate}>
              <PlusCircle className="h-4 w-4" />
              Add Assessment
            </Button>
          }
        />
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
          {filtered.map((item) => (
            <Card key={item.id} className="p-5 flex flex-col justify-between gap-4">
              <div className="space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                      {item.assessment_name}
                    </h3>
                    <p className="text-sm font-medium text-indigo-600 dark:text-indigo-400">
                      {item.company_name}
                    </p>
                  </div>
                  <span
                    className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${
                      item.result === 'Cleared'
                        ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300'
                        : item.result === 'Rejected' || item.result === 'Expired'
                        ? 'bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-300'
                        : 'bg-violet-100 text-violet-800 dark:bg-violet-950 dark:text-violet-300'
                    }`}
                  >
                    {item.result}
                  </span>
                </div>

                <div className="text-xs text-slate-500 dark:text-slate-400 space-y-1">
                  <p>
                    Date: {formatDate(item.assessment_date)}
                    {item.duration ? ` · ${item.duration}` : ''}
                  </p>
                  {item.assessment_platform && <p>Platform: {item.assessment_platform}</p>}
                  {(item.score !== null || item.total_marks !== null) && (
                    <p className="font-semibold text-slate-700 dark:text-slate-200">
                      Score: {item.score ?? '—'} / {item.total_marks ?? '—'}
                    </p>
                  )}
                  {item.topics_covered && <p>Topics: {item.topics_covered}</p>}
                  {item.notes && <p className="line-clamp-2">{item.notes}</p>}
                </div>
              </div>

              <div className="flex items-center justify-between border-t border-slate-100 pt-3 dark:border-slate-800">
                {item.assessment_link ? (
                  <a
                    href={item.assessment_link}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-xs font-medium text-indigo-600 hover:underline dark:text-indigo-400"
                  >
                    Open Test <ExternalLink className="h-3 w-3" />
                  </a>
                ) : (
                  <span />
                )}
                <div className="flex items-center gap-1">
                  <Button variant="ghost" size="icon" onClick={() => openEdit(item)}>
                    <Edit3 className="h-4 w-4" />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="text-red-600 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-950/40"
                    onClick={() => handleDelete(item)}
                  >
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </div>
              </div>
            </Card>
          ))}
        </div>
      )}

      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editing ? 'Edit Assessment' : 'Add Assessment'}
        maxWidth="max-w-2xl"
      >
        <form onSubmit={handleSave} className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <Label>Link to Application (Optional)</Label>
            <Select
              value={form.application_id}
              onChange={(e) => handleAppChange(e.target.value)}
            >
              <option value="">-- Standalone / Not Linked --</option>
              {applications.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.company_name} — {a.job_title}
                </option>
              ))}
            </Select>
          </div>

          <div>
            <Label required>Assessment Name</Label>
            <Input
              placeholder="e.g. Online Coding Round 1"
              value={form.assessment_name}
              onChange={(e) => setForm({ ...form, assessment_name: e.target.value })}
              required
            />
          </div>

          <div>
            <Label required>Company</Label>
            <Input
              placeholder="e.g. Amazon"
              value={form.company_name}
              onChange={(e) => setForm({ ...form, company_name: e.target.value })}
              required
            />
          </div>

          <div>
            <Label required>Assessment Date</Label>
            <Input
              type="date"
              value={form.assessment_date}
              onChange={(e) => setForm({ ...form, assessment_date: e.target.value })}
              required
            />
          </div>

          <div>
            <Label>Result</Label>
            <Select
              value={form.result}
              onChange={(e) => setForm({ ...form, result: e.target.value })}
            >
              {ASSESSMENT_RESULTS.map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </Select>
          </div>

          <div>
            <Label>Platform</Label>
            <Input
              placeholder="HackerRank, CodeSignal, Mercer Mettl"
              value={form.assessment_platform}
              onChange={(e) => setForm({ ...form, assessment_platform: e.target.value })}
            />
          </div>

          <div>
            <Label>Duration</Label>
            <Input
              placeholder="e.g. 90 mins"
              value={form.duration}
              onChange={(e) => setForm({ ...form, duration: e.target.value })}
            />
          </div>

          <div>
            <Label>Score</Label>
            <Input
              type="number"
              step="any"
              placeholder="e.g. 85"
              value={form.score}
              onChange={(e) => setForm({ ...form, score: e.target.value })}
            />
          </div>

          <div>
            <Label>Total Marks</Label>
            <Input
              type="number"
              step="any"
              placeholder="e.g. 100"
              value={form.total_marks}
              onChange={(e) => setForm({ ...form, total_marks: e.target.value })}
            />
          </div>

          <div className="sm:col-span-2">
            <Label>Assessment Link</Label>
            <Input
              type="url"
              placeholder="https://..."
              value={form.assessment_link}
              onChange={(e) => setForm({ ...form, assessment_link: e.target.value })}
            />
          </div>

          <div className="sm:col-span-2">
            <Label>Topics Covered</Label>
            <Input
              placeholder="Arrays, DP, SQL, Aptitude, CS Fundamentals"
              value={form.topics_covered}
              onChange={(e) => setForm({ ...form, topics_covered: e.target.value })}
            />
          </div>

          <div className="sm:col-span-2">
            <Label>Notes</Label>
            <Textarea
              rows={2}
              placeholder="Test experience, edge cases, follow-up notes..."
              value={form.notes}
              onChange={(e) => setForm({ ...form, notes: e.target.value })}
            />
          </div>

          <div className="sm:col-span-2 flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={saving}>
              {saving ? 'Saving...' : editing ? 'Update Assessment' : 'Save Assessment'}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  )
}
