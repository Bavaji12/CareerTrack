import * as React from 'react'
import { Link } from 'react-router-dom'
import { Calendar, Edit3, PlusCircle, Search, Trash2, Users } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { EmptyState, LoadingSpinner } from '@/components/ui/Feedback'
import { Input, Label, Select, Textarea } from '@/components/ui/FormControls'
import { Modal } from '@/components/ui/Modal'
import { useAuth } from '@/contexts/AuthContext'
import {
  createInterview,
  deleteInterview,
  fetchApplications,
  fetchInterviews,
  updateInterview,
} from '@/lib/api'
import { formatDate } from '@/lib/utils'
import {
  INTERVIEW_MODES,
  INTERVIEW_RESULTS,
  type Application,
  type Interview,
} from '@/types/database'

const INTERVIEW_ROUNDS = [
  'Screening Call',
  'Technical Round 1',
  'Technical Round 2',
  'Technical Round 3',
  'System Design Round',
  'Managerial Round',
  'HR Round',
  'Final Interview',
]

const EMPTY_FORM = {
  application_id: '',
  company_name: '',
  job_role: '',
  interview_round: 'Technical Round 1',
  interview_date: new Date().toISOString().split('T')[0],
  interview_time: '',
  interview_mode: 'Online',
  interview_platform: '',
  interviewer_name: '',
  interview_result: 'Pending',
  questions_asked: '',
  technical_topics: '',
  performance_notes: '',
  feedback: '',
  next_interview_date: '',
}

export function InterviewsPage() {
  const { user } = useAuth()
  const [interviews, setInterviews] = React.useState<Interview[]>([])
  const [applications, setApplications] = React.useState<Application[]>([])
  const [loading, setLoading] = React.useState(true)
  const [search, setSearch] = React.useState('')
  const [resultFilter, setResultFilter] = React.useState('ALL')

  const [modalOpen, setModalOpen] = React.useState(false)
  const [editing, setEditing] = React.useState<Interview | null>(null)
  const [form, setForm] = React.useState(EMPTY_FORM)
  const [saving, setSaving] = React.useState(false)

  const load = React.useCallback(async () => {
    if (!user) return
    setLoading(true)
    try {
      const [ints, apps] = await Promise.all([
        fetchInterviews(user.id),
        fetchApplications(user.id),
      ])
      setInterviews(ints)
      setApplications(apps)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to load interviews')
    } finally {
      setLoading(false)
    }
  }, [user])

  React.useEffect(() => {
    load()
  }, [load])

  const openCreate = () => {
    setEditing(null)
    const firstApp = applications[0]
    setForm({
      ...EMPTY_FORM,
      application_id: firstApp?.id || '',
      company_name: firstApp?.company_name || '',
      job_role: firstApp?.job_title || '',
    })
    setModalOpen(true)
  }

  const openEdit = (item: Interview) => {
    setEditing(item)
    setForm({
      application_id: item.application_id,
      company_name: item.company_name,
      job_role: item.job_role,
      interview_round: item.interview_round,
      interview_date: item.interview_date,
      interview_time: item.interview_time || '',
      interview_mode: item.interview_mode || 'Online',
      interview_platform: item.interview_platform || '',
      interviewer_name: item.interviewer_name || '',
      interview_result: item.interview_result || 'Pending',
      questions_asked: item.questions_asked || '',
      technical_topics: item.technical_topics || '',
      performance_notes: item.performance_notes || '',
      feedback: item.feedback || '',
      next_interview_date: item.next_interview_date || '',
    })
    setModalOpen(true)
  }

  const handleAppSelect = (appId: string) => {
    const app = applications.find((a) => a.id === appId)
    setForm((prev) => ({
      ...prev,
      application_id: appId,
      company_name: app ? app.company_name : prev.company_name,
      job_role: app ? app.job_title : prev.job_role,
    }))
  }

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!user) return
    if (!form.application_id || !form.company_name.trim() || !form.job_role.trim()) {
      toast.error('Please select an application and provide company & job role.')
      return
    }
    setSaving(true)
    try {
      const payload = {
        ...form,
        next_interview_date: form.next_interview_date || null,
      }
      if (editing) {
        const updated = await updateInterview(editing.id, user.id, payload)
        setInterviews((list) => list.map((i) => (i.id === updated.id ? updated : i)))
        toast.success('Interview updated!')
      } else {
        const created = await createInterview(user.id, payload)
        setInterviews((list) => [created, ...list])
        toast.success('Interview round added!')
      }
      setModalOpen(false)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to save interview')
    } finally {
      setSaving(false)
    }
  }

  const handleDelete = async (item: Interview) => {
    if (!user) return
    try {
      await deleteInterview(item.id, user.id)
      setInterviews((list) => list.filter((i) => i.id !== item.id))
      toast.success('Interview removed')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to delete interview')
    }
  }

  const filtered = React.useMemo(() => {
    const q = search.trim().toLowerCase()
    return interviews.filter((i) => {
      if (resultFilter !== 'ALL' && i.interview_result !== resultFilter) return false
      if (q) {
        const hay = `${i.company_name} ${i.job_role} ${i.interview_round} ${i.technical_topics} ${i.interviewer_name}`.toLowerCase()
        if (!hay.includes(q)) return false
      }
      return true
    })
  }, [interviews, search, resultFilter])

  if (loading) return <LoadingSpinner label="Loading interviews..." />

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            Interviews
          </h1>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            Track multiple interview rounds, questions asked, technical topics, and feedback.
          </p>
        </div>
        <Button onClick={openCreate} disabled={applications.length === 0}>
          <PlusCircle className="h-4 w-4" />
          Schedule / Log Interview
        </Button>
      </div>

      {applications.length === 0 ? (
        <EmptyState
          icon={Users}
          title="Add an application first"
          description="Interviews are linked to your job applications. Create a job application first to start logging interview rounds."
          action={
            <Link to="/applications/new">
              <Button>Add Application</Button>
            </Link>
          }
        />
      ) : (
        <>
          <Card className="p-4">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div className="relative sm:col-span-2">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
                <Input
                  placeholder="Search company, round, topics, interviewer..."
                  className="pl-9"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
              </div>
              <Select
                value={resultFilter}
                onChange={(e) => setResultFilter(e.target.value)}
              >
                <option value="ALL">All Results</option>
                {INTERVIEW_RESULTS.map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </Select>
            </div>
          </Card>

          {filtered.length === 0 ? (
            <EmptyState
              icon={Users}
              title="No interviews logged yet"
              description="Log your upcoming or completed technical, managerial, and HR interview rounds."
              action={
                <Button onClick={openCreate}>
                  <PlusCircle className="h-4 w-4" />
                  Add Interview Round
                </Button>
              }
            />
          ) : (
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              {filtered.map((item) => (
                <Card key={item.id} className="p-5 flex flex-col justify-between gap-4">
                  <div className="space-y-2.5">
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <Link
                          to={`/companies/${item.application_id}`}
                          className="text-base font-semibold text-indigo-600 hover:underline dark:text-indigo-400"
                        >
                          {item.company_name}
                        </Link>
                        <p className="text-sm font-medium text-slate-800 dark:text-slate-200">
                          {item.job_role} · {item.interview_round}
                        </p>
                      </div>
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${
                          item.interview_result === 'Cleared'
                            ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300'
                            : item.interview_result === 'Rejected'
                            ? 'bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-300'
                            : 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300'
                        }`}
                      >
                        {item.interview_result}
                      </span>
                    </div>

                    <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
                      <span className="inline-flex items-center gap-1">
                        <Calendar className="h-3.5 w-3.5" />
                        {formatDate(item.interview_date)} {item.interview_time}
                      </span>
                      <span>
                        {item.interview_mode}
                        {item.interview_platform ? ` · ${item.interview_platform}` : ''}
                      </span>
                      {item.interviewer_name && (
                        <span>Interviewer: {item.interviewer_name}</span>
                      )}
                    </div>

                    {item.technical_topics && (
                      <p className="text-xs text-slate-600 dark:text-slate-300">
                        <span className="font-semibold">Topics:</span> {item.technical_topics}
                      </p>
                    )}
                    {item.questions_asked && (
                      <p className="text-xs text-slate-600 dark:text-slate-300 line-clamp-2">
                        <span className="font-semibold">Questions:</span> {item.questions_asked}
                      </p>
                    )}
                    {item.performance_notes && (
                      <p className="text-xs text-slate-500 dark:text-slate-400 line-clamp-2">
                        <span className="font-semibold">Notes:</span> {item.performance_notes}
                      </p>
                    )}
                  </div>

                  <div className="flex items-center justify-between border-t border-slate-100 pt-3 dark:border-slate-800">
                    <span className="text-xs text-slate-400">
                      {item.next_interview_date
                        ? `Next Round: ${formatDate(item.next_interview_date)}`
                        : 'No next round date set'}
                    </span>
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
        </>
      )}

      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editing ? 'Edit Interview Round' : 'Add Interview Round'}
        maxWidth="max-w-2xl"
      >
        <form onSubmit={handleSave} className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <Label required>Linked Application</Label>
            <Select
              value={form.application_id}
              onChange={(e) => handleAppSelect(e.target.value)}
            >
              {applications.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.company_name} — {a.job_title}
                </option>
              ))}
            </Select>
          </div>

          <div>
            <Label required>Company</Label>
            <Input
              value={form.company_name}
              onChange={(e) => setForm({ ...form, company_name: e.target.value })}
              required
            />
          </div>

          <div>
            <Label required>Job Role</Label>
            <Input
              value={form.job_role}
              onChange={(e) => setForm({ ...form, job_role: e.target.value })}
              required
            />
          </div>

          <div>
            <Label required>Interview Round</Label>
            <Select
              value={form.interview_round}
              onChange={(e) => setForm({ ...form, interview_round: e.target.value })}
            >
              {INTERVIEW_ROUNDS.map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </Select>
          </div>

          <div>
            <Label>Interview Result</Label>
            <Select
              value={form.interview_result}
              onChange={(e) => setForm({ ...form, interview_result: e.target.value })}
            >
              {INTERVIEW_RESULTS.map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </Select>
          </div>

          <div>
            <Label required>Interview Date</Label>
            <Input
              type="date"
              value={form.interview_date}
              onChange={(e) => setForm({ ...form, interview_date: e.target.value })}
              required
            />
          </div>

          <div>
            <Label>Interview Time</Label>
            <Input
              type="time"
              value={form.interview_time}
              onChange={(e) => setForm({ ...form, interview_time: e.target.value })}
            />
          </div>

          <div>
            <Label>Interview Mode</Label>
            <Select
              value={form.interview_mode}
              onChange={(e) => setForm({ ...form, interview_mode: e.target.value })}
            >
              {INTERVIEW_MODES.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </Select>
          </div>

          <div>
            <Label>Platform / Venue</Label>
            <Input
              placeholder="Google Meet, Zoom, Office"
              value={form.interview_platform}
              onChange={(e) => setForm({ ...form, interview_platform: e.target.value })}
            />
          </div>

          <div>
            <Label>Interviewer Name</Label>
            <Input
              placeholder="e.g. Rahul Mehta (SDE-3)"
              value={form.interviewer_name}
              onChange={(e) => setForm({ ...form, interviewer_name: e.target.value })}
            />
          </div>

          <div>
            <Label>Next Interview Date</Label>
            <Input
              type="date"
              value={form.next_interview_date}
              onChange={(e) => setForm({ ...form, next_interview_date: e.target.value })}
            />
          </div>

          <div className="sm:col-span-2">
            <Label>Technical Topics</Label>
            <Input
              placeholder="DSA, Graphs, System Design, React Hooks, SQL Joins"
              value={form.technical_topics}
              onChange={(e) => setForm({ ...form, technical_topics: e.target.value })}
            />
          </div>

          <div className="sm:col-span-2">
            <Label>Questions Asked</Label>
            <Textarea
              rows={2}
              placeholder="List questions asked during the interview..."
              value={form.questions_asked}
              onChange={(e) => setForm({ ...form, questions_asked: e.target.value })}
            />
          </div>

          <div>
            <Label>My Performance Notes</Label>
            <Textarea
              rows={2}
              placeholder="What went well, what to improve..."
              value={form.performance_notes}
              onChange={(e) => setForm({ ...form, performance_notes: e.target.value })}
            />
          </div>

          <div>
            <Label>Feedback</Label>
            <Textarea
              rows={2}
              placeholder="Interviewer or recruiter feedback..."
              value={form.feedback}
              onChange={(e) => setForm({ ...form, feedback: e.target.value })}
            />
          </div>

          <div className="sm:col-span-2 flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={saving}>
              {saving ? 'Saving...' : editing ? 'Update Interview' : 'Save Interview'}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  )
}
