import * as React from 'react'
import { AlertCircle, Bell, CheckCircle2, Circle, Edit3, PlusCircle, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { EmptyState, LoadingSpinner } from '@/components/ui/Feedback'
import { Input, Label, Select, Textarea } from '@/components/ui/FormControls'
import { Modal } from '@/components/ui/Modal'
import { useAuth } from '@/contexts/AuthContext'
import {
  createReminder,
  deleteReminder,
  fetchApplications,
  fetchReminders,
  updateReminder,
} from '@/lib/api'
import { formatDate, isOverdue } from '@/lib/utils'
import {
  REMINDER_CATEGORIES,
  REMINDER_PRIORITIES,
  type Application,
  type Reminder,
} from '@/types/database'

const EMPTY_FORM = {
  application_id: '',
  title: '',
  category: 'Application Follow-up',
  priority: 'Medium',
  due_date: new Date().toISOString().split('T')[0],
  due_time: '',
  notes: '',
}

export function RemindersPage() {
  const { user } = useAuth()
  const [reminders, setReminders] = React.useState<Reminder[]>([])
  const [applications, setApplications] = React.useState<Application[]>([])
  const [loading, setLoading] = React.useState(true)
  const [tab, setTab] = React.useState<'ALL' | 'PENDING' | 'OVERDUE' | 'COMPLETED'>('ALL')

  const [modalOpen, setModalOpen] = React.useState(false)
  const [editing, setEditing] = React.useState<Reminder | null>(null)
  const [form, setForm] = React.useState(EMPTY_FORM)
  const [saving, setSaving] = React.useState(false)

  React.useEffect(() => {
    if (!user) return
    setLoading(true)
    Promise.all([fetchReminders(user.id), fetchApplications(user.id)])
      .then(([rems, apps]) => {
        setReminders(rems)
        setApplications(apps)
      })
      .catch((err) => {
        toast.error(err instanceof Error ? err.message : 'Failed to load reminders')
      })
      .finally(() => setLoading(false))
  }, [user])

  const openCreate = () => {
    setEditing(null)
    setForm(EMPTY_FORM)
    setModalOpen(true)
  }

  const openEdit = (item: Reminder) => {
    setEditing(item)
    setForm({
      application_id: item.application_id || '',
      title: item.title,
      category: item.category,
      priority: item.priority,
      due_date: item.due_date,
      due_time: item.due_time || '',
      notes: item.notes || '',
    })
    setModalOpen(true)
  }

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!user) return
    if (!form.title.trim()) {
      toast.error('Reminder title is required.')
      return
    }
    setSaving(true)
    try {
      const payload = {
        application_id: form.application_id || null,
        title: form.title.trim(),
        category: form.category,
        priority: form.priority,
        due_date: form.due_date,
        due_time: form.due_time,
        notes: form.notes.trim(),
        is_completed: editing ? editing.is_completed : false,
        completed_at: editing ? editing.completed_at : null,
      }

      if (editing) {
        const updated = await updateReminder(editing.id, user.id, payload)
        setReminders((list) => list.map((r) => (r.id === updated.id ? updated : r)))
        toast.success('Reminder updated!')
      } else {
        const created = await createReminder(user.id, payload)
        setReminders((list) => [created, ...list])
        toast.success('Reminder created!')
      }
      setModalOpen(false)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to save reminder')
    } finally {
      setSaving(false)
    }
  }

  const toggleComplete = async (item: Reminder) => {
    if (!user) return
    const nextState = !item.is_completed
    try {
      const updated = await updateReminder(item.id, user.id, {
        is_completed: nextState,
        completed_at: nextState ? new Date().toISOString() : null,
      })
      setReminders((list) => list.map((r) => (r.id === updated.id ? updated : r)))
      toast.success(nextState ? 'Marked as completed!' : 'Reopened reminder')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to update reminder')
    }
  }

  const handleDelete = async (item: Reminder) => {
    if (!user) return
    try {
      await deleteReminder(item.id, user.id)
      setReminders((list) => list.filter((r) => r.id !== item.id))
      toast.success('Reminder deleted')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to delete reminder')
    }
  }

  const filtered = React.useMemo(() => {
    return reminders.filter((r) => {
      if (tab === 'PENDING') return !r.is_completed
      if (tab === 'OVERDUE') return isOverdue(r.due_date, r.is_completed)
      if (tab === 'COMPLETED') return r.is_completed
      return true
    })
  }, [reminders, tab])

  const overdueCount = React.useMemo(
    () => reminders.filter((r) => isOverdue(r.due_date, r.is_completed)).length,
    [reminders]
  )

  if (loading) return <LoadingSpinner label="Loading reminders..." />

  return (
    <div className="space-y-5 max-w-5xl">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            Reminders
          </h1>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            Stay on top of assessment deadlines, interview dates, and recruiter follow-ups.
          </p>
        </div>
        <Button onClick={openCreate}>
          <PlusCircle className="h-4 w-4" />
          New Reminder
        </Button>
      </div>

      <div className="flex flex-wrap gap-2">
        {(['ALL', 'PENDING', 'OVERDUE', 'COMPLETED'] as const).map((t) => (
          <Button
            key={t}
            size="sm"
            variant={tab === t ? 'default' : 'outline'}
            onClick={() => setTab(t)}
          >
            {t === 'ALL' && `All (${reminders.length})`}
            {t === 'PENDING' &&
              `Pending (${reminders.filter((r) => !r.is_completed).length})`}
            {t === 'OVERDUE' && `Overdue (${overdueCount})`}
            {t === 'COMPLETED' &&
              `Completed (${reminders.filter((r) => r.is_completed).length})`}
          </Button>
        ))}
      </div>

      {filtered.length === 0 ? (
        <EmptyState
          icon={Bell}
          title="No reminders in this view"
          description="Create reminders for assessment deadlines, interview prep, or recruiter follow-ups."
          action={
            <Button onClick={openCreate}>
              <PlusCircle className="h-4 w-4" />
              Create Reminder
            </Button>
          }
        />
      ) : (
        <div className="space-y-3">
          {filtered.map((rem) => {
            const overdue = isOverdue(rem.due_date, rem.is_completed)
            const linkedApp = applications.find((a) => a.id === rem.application_id)
            return (
              <Card
                key={rem.id}
                className={`p-4 flex flex-wrap items-center justify-between gap-4 ${
                  overdue
                    ? 'border-red-300 bg-red-50/40 dark:border-red-900/70 dark:bg-red-950/20'
                    : ''
                }`}
              >
                <div className="flex items-start gap-3 min-w-0">
                  <button
                    type="button"
                    onClick={() => toggleComplete(rem)}
                    className="mt-0.5 text-slate-400 hover:text-indigo-600 cursor-pointer"
                    aria-label={rem.is_completed ? 'Mark incomplete' : 'Mark complete'}
                  >
                    {rem.is_completed ? (
                      <CheckCircle2 className="h-5 w-5 text-emerald-600" />
                    ) : (
                      <Circle className="h-5 w-5" />
                    )}
                  </button>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <p
                        className={`text-sm font-semibold ${
                          rem.is_completed
                            ? 'line-through text-slate-400'
                            : 'text-slate-900 dark:text-white'
                        }`}
                      >
                        {rem.title}
                      </p>
                      {overdue && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-red-100 px-2 py-0.5 text-[11px] font-semibold text-red-700 dark:bg-red-950 dark:text-red-300">
                          <AlertCircle className="h-3 w-3" /> Overdue
                        </span>
                      )}
                      <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                        {rem.category}
                      </span>
                      <span
                        className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${
                          rem.priority === 'Urgent'
                            ? 'bg-red-100 text-red-700 dark:bg-red-950 dark:text-red-300'
                            : rem.priority === 'High'
                            ? 'bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-300'
                            : 'bg-indigo-50 text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300'
                        }`}
                      >
                        {rem.priority}
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                      Due: {formatDate(rem.due_date)}
                      {rem.due_time ? ` at ${rem.due_time}` : ''}
                      {linkedApp ? ` · ${linkedApp.company_name} (${linkedApp.job_title})` : ''}
                    </p>
                    {rem.notes && (
                      <p className="mt-1 text-xs text-slate-600 dark:text-slate-300">
                        {rem.notes}
                      </p>
                    )}
                  </div>
                </div>

                <div className="flex items-center gap-1">
                  <Button variant="ghost" size="icon" onClick={() => openEdit(rem)}>
                    <Edit3 className="h-4 w-4" />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="text-red-600 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-950/40"
                    onClick={() => handleDelete(rem)}
                  >
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </div>
              </Card>
            )
          })}
        </div>
      )}

      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editing ? 'Edit Reminder' : 'New Reminder'}
      >
        <form onSubmit={handleSave} className="space-y-4">
          <div>
            <Label required>Title</Label>
            <Input
              placeholder="e.g. Follow up with Amazon recruiter"
              value={form.title}
              onChange={(e) => setForm({ ...form, title: e.target.value })}
              required
            />
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <Label>Category</Label>
              <Select
                value={form.category}
                onChange={(e) => setForm({ ...form, category: e.target.value })}
              >
                {REMINDER_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <Label>Priority</Label>
              <Select
                value={form.priority}
                onChange={(e) => setForm({ ...form, priority: e.target.value })}
              >
                {REMINDER_PRIORITIES.map((p) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))}
              </Select>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <Label required>Due Date</Label>
              <Input
                type="date"
                value={form.due_date}
                onChange={(e) => setForm({ ...form, due_date: e.target.value })}
                required
              />
            </div>
            <div>
              <Label>Due Time</Label>
              <Input
                type="time"
                value={form.due_time}
                onChange={(e) => setForm({ ...form, due_time: e.target.value })}
              />
            </div>
          </div>

          <div>
            <Label>Linked Application (Optional)</Label>
            <Select
              value={form.application_id}
              onChange={(e) => setForm({ ...form, application_id: e.target.value })}
            >
              <option value="">-- None --</option>
              {applications.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.company_name} — {a.job_title}
                </option>
              ))}
            </Select>
          </div>

          <div>
            <Label>Notes</Label>
            <Textarea
              rows={2}
              placeholder="Optional details..."
              value={form.notes}
              onChange={(e) => setForm({ ...form, notes: e.target.value })}
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={saving}>
              {saving ? 'Saving...' : editing ? 'Update Reminder' : 'Create Reminder'}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  )
}
