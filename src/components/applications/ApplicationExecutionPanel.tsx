import * as React from 'react'
import { AlertTriangle, CheckCircle2, ExternalLink, Loader2, Play, ShieldCheck } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/Button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/Card'
import { useAuth } from '@/contexts/AuthContext'
import { supabase } from '@/lib/supabase'
import { getErrorMessage } from '@/lib/utils'

interface ExecutionTask {
  id: string
  status: string
  action: string
  submission_permitted: boolean
  form_fields: Array<{ id: string; label: string; required: boolean; mapped: boolean }>
  unanswered_fields: Array<{ fieldId: string; label: string; required: boolean }>
  confirmation_reference: string
  error: string
  created_at: string
}

interface ApplicationExecutionPanelProps {
  applicationId: string
  applicationLink: string
  applicationSource: string
  currentStatus: string
  onExecutionComplete?: () => void
}

export function ApplicationExecutionPanel({
  applicationId,
  applicationLink,
  applicationSource,
  currentStatus,
  onExecutionComplete,
}: ApplicationExecutionPanelProps) {
  const { user } = useAuth()
  const [task, setTask] = React.useState<ExecutionTask | null>(null)
  const [loading, setLoading] = React.useState(true)
  const [busy, setBusy] = React.useState(false)
  const notifiedTaskId = React.useRef('')

  const load = React.useCallback(async () => {
    if (!user) return
    const { data, error } = await supabase.from('application_execution_tasks')
      .select('id,status,action,submission_permitted,form_fields,unanswered_fields,confirmation_reference,error,created_at')
      .eq('user_id', user.id)
      .eq('application_id', applicationId)
      .maybeSingle()
    if (error) toast.error(getErrorMessage(error, 'Unable to load application preparation status'))
    else setTask(data as ExecutionTask | null)
    setLoading(false)
  }, [applicationId, user])

  React.useEffect(() => { void load() }, [load])

  React.useEffect(() => {
    if (task?.status !== 'submitted' || !onExecutionComplete || notifiedTaskId.current === task.id) return
    notifiedTaskId.current = task.id
    onExecutionComplete()
  }, [onExecutionComplete, task])

  React.useEffect(() => {
    if (!task || !['queued', 'running'].includes(task.status)) return
    const timer = window.setInterval(() => { void load() }, 5_000)
    return () => window.clearInterval(timer)
  }, [load, task])

  const request = async (operation: 'prepare' | 'submit') => {
    if (!user) return
    if (operation === 'submit' && !window.confirm(
      'I reviewed the prepared fields and authorize one application submission using my verified profile and selected resume. If the response is uncertain, CareerTrack will not retry automatically.',
    )) return

    setBusy(true)
    const { data, error } = await supabase.functions.invoke('application-execution-control', {
      body: { operation, application_id: applicationId },
    })
    setBusy(false)
    if (error || data?.error) {
      toast.error(data?.error || getErrorMessage(error, 'Application execution request failed'))
      return
    }
    toast.success(operation === 'prepare'
      ? 'Form preparation queued. The secure worker will report its findings.'
      : 'One-time submission approval recorded.')
    await load()
  }

  const isCompanyCareer = ['company website', 'company_careers'].includes(applicationSource.trim().toLowerCase())
  const canPrepare = isCompanyCareer
    && Boolean(applicationLink)
    && !task
    && currentStatus === 'Interested'
  const canApprove = task?.status === 'prepared' && task.submission_permitted
  const busyStatus = task?.status === 'queued' || task?.status === 'running'

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <ShieldCheck className="h-4 w-4 text-indigo-600 dark:text-indigo-400" />
          Authorized application workflow
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <p className="text-sm text-slate-600 dark:text-slate-300">
          Preparation is limited to exact company sites approved by the installation operator. Job-board applications remain manual unless an official integration is approved and tested.
        </p>
        {applicationLink && (
          <a
            href={applicationLink}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 text-sm text-indigo-600 hover:underline dark:text-indigo-400"
          >
            Open official application page <ExternalLink className="h-3.5 w-3.5" />
          </a>
        )}

        {loading ? (
          <p className="text-sm text-slate-500">Loading workflow status...</p>
        ) : task ? (
          <div className="space-y-3 rounded-lg border border-slate-200 p-3 dark:border-slate-700">
            <div className="flex items-center gap-2 text-sm font-medium">
              {task.status === 'submitted'
                ? <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                : task.status === 'awaiting_user_action' || task.status === 'verification_unknown'
                  ? <AlertTriangle className="h-4 w-4 text-amber-600" />
                  : <span className="h-2 w-2 rounded-full bg-indigo-500" />}
              <span>Status: {task.status.replaceAll('_', ' ')}</span>
            </div>
            {task.error && <p className="text-sm text-amber-700 dark:text-amber-300">{task.error}</p>}
            {task.confirmation_reference && (
              <p className="text-sm text-slate-600 dark:text-slate-300">
                Verified reference: <span className="font-mono">{task.confirmation_reference}</span>
              </p>
            )}
            {task.form_fields?.length > 0 && (
              <ul className="space-y-1 text-xs text-slate-600 dark:text-slate-300">
                {task.form_fields.map((field) => (
                  <li key={field.id}>
                    {field.mapped ? 'Prepared' : 'Unanswered'}: {field.label}
                    {field.required ? ' (required)' : ''}
                  </li>
                ))}
              </ul>
            )}
            {task.unanswered_fields?.length > 0 && (
              <p className="text-xs text-amber-700 dark:text-amber-300">
                Review unanswered questions above. CareerTrack does not invent answers.
              </p>
            )}
            {canApprove && (
              <Button type="button" disabled={busy} onClick={() => void request('submit')}>
                {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <ShieldCheck className="h-4 w-4" />}
                Authorize one submission
              </Button>
            )}
            {task.status === 'prepared' && !task.submission_permitted && (
              <p className="text-xs text-slate-600 dark:text-slate-300">
                This site is configured for form preparation only. Complete submission on the official page.
              </p>
            )}
            {task.status === 'verification_unknown' && (
              <p className="text-xs text-amber-700 dark:text-amber-300">
                Automatic retry is disabled. Verify directly with the employer before changing the application status.
              </p>
            )}
            {task.status === 'awaiting_user_action' && (
              <p className="text-xs text-slate-600 dark:text-slate-300">
                Complete the security step or unanswered fields on the official site. CareerTrack has not submitted this application.
              </p>
            )}
          </div>
        ) : (
          <Button type="button" disabled={busy || !canPrepare} onClick={() => void request('prepare')}>
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />}
            Prepare application form
          </Button>
        )}
        {busyStatus && (
          <p className="text-xs text-slate-500">The browser worker is processing this request. You can refresh this page to check progress.</p>
        )}
        {!isCompanyCareer && (
          <p className="text-xs text-slate-500">This provider currently supports official-site handoff only.</p>
        )}
        {isCompanyCareer && !task && currentStatus !== 'Interested' && (
          <p className="text-xs text-slate-500">Browser preparation is limited to unsubmitted applications in Interested status.</p>
        )}
      </CardContent>
    </Card>
  )
}
