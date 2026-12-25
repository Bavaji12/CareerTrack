import * as React from 'react'
import { Link } from 'react-router-dom'
import { ExternalLink, RefreshCw, ShieldCheck, Unlink } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/Button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/Card'
import { useAuth } from '@/contexts/AuthContext'
import { getErrorMessage } from '@/lib/utils'
import { supabase } from '@/lib/supabase'

interface ConnectionRecord {
  provider: string
  account_identifier: string
  connection_status: string
  integration_available: boolean
  last_synced_at: string | null
  last_attempted_at: string | null
  health_message: string
  error_status: string
}

interface GmailReviewEvent {
  external_message_id: string
  subject: string
  sender: string
  received_at: string
  application_id: string
  company_name: string
  job_title: string
}

const PORTALS = [
  { provider: 'linkedin', name: 'LinkedIn Jobs', url: 'https://www.linkedin.com/jobs/', detail: 'Partner-restricted APIs; CareerTrack has no approved LinkedIn access.' },
  { provider: 'naukri', name: 'Naukri', url: 'https://www.naukri.com/', detail: 'No documented public job-seeker API or approved connector is configured.' },
  { provider: 'unstop', name: 'Unstop', url: 'https://unstop.com/jobs', detail: 'No documented public job-seeker API or approved connector is configured.' },
  { provider: 'internshala', name: 'Internshala', url: 'https://internshala.com/jobs/', detail: 'No documented public job-seeker API or approved connector is configured.' },
  { provider: 'indeed', name: 'Indeed', url: 'https://in.indeed.com/', detail: 'Indeed integrations require provider authorization; none is configured.' },
]

export function ConnectedAccountsPage() {
  const { user } = useAuth()
  const [connections, setConnections] = React.useState<ConnectionRecord[]>([])
  const [gmailReviewEvents, setGmailReviewEvents] = React.useState<GmailReviewEvent[]>([])
  const [loading, setLoading] = React.useState(true)
  const [busy, setBusy] = React.useState('')

  const loadConnections = React.useCallback(async () => {
    if (!user) return
    const { data, error } = await supabase.from('connected_accounts')
      .select('provider,account_identifier,connection_status,integration_available,last_synced_at,last_attempted_at,health_message,error_status')
      .eq('user_id', user.id)
    if (error) toast.error(getErrorMessage(error))
    else React.startTransition(() => setConnections((data || []) as ConnectionRecord[]))

    const { data: eventRows, error: eventsError } = await supabase.from('email_events')
      .select('external_message_id,subject,sender,received_at,metadata')
      .eq('user_id', user.id)
      .eq('provider', 'gmail')
      .order('received_at', { ascending: false })
      .limit(50)
    if (eventsError) {
      toast.error(getErrorMessage(eventsError))
      setGmailReviewEvents([])
    } else {
      const suggestions = (eventRows || []).flatMap((event) => {
        const metadata = event.metadata as Record<string, unknown> | null
        const applicationId = metadata?.review_candidate_application_id
        return typeof applicationId === 'string'
          ? [{ ...event, application_id: applicationId }]
          : []
      })
      const applicationIds = [...new Set(suggestions.map((event) => event.application_id))]
      const { data: applicationRows, error: applicationsError } = applicationIds.length
        ? await supabase.from('applications')
          .select('id,company_name,job_title')
          .eq('user_id', user.id)
          .in('id', applicationIds)
        : { data: [], error: null }
      if (applicationsError) {
        toast.error(getErrorMessage(applicationsError))
        setGmailReviewEvents([])
      } else {
        const applicationsById = new Map(
          (applicationRows || []).map((application) => [application.id, application]),
        )
        setGmailReviewEvents(suggestions.flatMap((event) => {
          const application = applicationsById.get(event.application_id)
          return application ? [{ ...event, company_name: application.company_name, job_title: application.job_title }] : []
        }))
      }
    }
    React.startTransition(() => setLoading(false))
  }, [user])

  React.useEffect(() => { void loadConnections() }, [loadConnections])

  React.useEffect(() => {
    const gmailStatus = new URLSearchParams(window.location.search).get('gmail')
    if (!gmailStatus) return
    if (gmailStatus === 'connected') toast.success('Gmail connected with read-only access.')
    else if (gmailStatus === 'denied') toast.info('Gmail authorization was declined.')
    else if (gmailStatus === 'expired') toast.error('Gmail authorization expired. Start the connection again.')
    else toast.error('Gmail authorization could not be completed.')
    window.history.replaceState({}, '', window.location.pathname)
  }, [loadConnections])

  const runFunction = async (name: string, body: Record<string, unknown>, operation: string) => {
    setBusy(operation)
    const { data, error } = await supabase.functions.invoke(name, { body })
    setBusy('')
    if (error || data?.error) {
      toast.error(data?.error || getErrorMessage(error, `${operation} failed.`))
      return null
    }
    return data
  }

  const syncCareerFeeds = async () => {
    const result = await runFunction('external-job-discovery', {}, 'career-feed-sync')
    if (!result) return
    if (!result.sources_configured) toast.info(result.message)
    else if (result.sources_failed) {
      toast.warning(`Found ${result.discovered} job(s); ${result.sources_failed} feed(s) failed. ${result.errors?.join(' · ') || ''}`)
    }
    else toast.success(`Found ${result.discovered} new job(s); skipped ${result.duplicates} duplicate(s).`)
    await loadConnections()
  }

  const connectGmail = async () => {
    const result = await runFunction('gmail-oauth-start', {}, 'gmail-connect')
    if (result?.authorization_url) window.location.assign(result.authorization_url)
  }

  const syncGmail = async () => {
    const result = await runFunction('gmail-sync', {}, 'gmail-sync')
    if (result) {
      toast.success(
        `Checked ${result.messages_checked} messages; found ${result.review_candidates || 0} potential match(es) for manual review. No application statuses were changed.`,
      )
      await loadConnections()
    }
  }

  const disconnectGmail = async () => {
    const result = await runFunction('gmail-disconnect', {}, 'gmail-disconnect')
    if (!result) return
    toast.success('Gmail was disconnected.')
    if (result.revocation_warning) toast.warning(result.revocation_warning)
    await loadConnections()
  }

  const connectionFor = (provider: string) => connections.find((connection) => connection.provider === provider)
  const gmail = connectionFor('gmail')
  const careerFeeds = connectionFor('company_careers')

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">Connected Accounts</h1>
        <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
          Authorize supported integrations without sharing portal passwords with CareerTrack.
        </p>
      </div>

      <div className="flex items-start gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
        <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0" />
        <p>
          LinkedIn, Naukri, Unstop, Internshala and Indeed account authorization or submission is unavailable until an approved provider integration is configured. CareerTrack never asks for their passwords, stores their cookies, or bypasses verification.
        </p>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        {PORTALS.map((portal) => (
          <Card key={portal.provider}>
            <CardHeader>
              <CardTitle className="flex items-center justify-between gap-3">
                <span>{portal.name}</span>
                <span className="rounded-full bg-amber-100 px-2.5 py-1 text-xs font-medium text-amber-800 dark:bg-amber-950 dark:text-amber-200">
                  Authorization unavailable
                </span>
              </CardTitle>
            </CardHeader>
            <CardContent>
              <p className="text-sm text-slate-600 dark:text-slate-300">{portal.detail}</p>
              <a href={portal.url} target="_blank" rel="noreferrer"
                className="mt-4 inline-flex items-center gap-2 text-sm font-medium text-indigo-600 hover:text-indigo-500 dark:text-indigo-400">
                Open official site <ExternalLink className="h-4 w-4" />
              </a>
            </CardContent>
          </Card>
        ))}

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center justify-between gap-3">
              <span>Company career feeds</span>
              <ConnectionBadge status={careerFeeds?.connection_status || 'not_connected'} />
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-sm text-slate-600 dark:text-slate-300">
              Syncs only operator-approved public RSS, Atom, JSON Feed, and JobPosting JSON-LD sources. It respects robots.txt and never signs in or submits applications.
            </p>
            <ConnectionDetails record={careerFeeds} loading={loading} />
            <Button className="mt-4" onClick={() => void syncCareerFeeds()} disabled={Boolean(busy)}>
              <RefreshCw className={`h-4 w-4 ${busy === 'career-feed-sync' ? 'animate-spin' : ''}`} />
              {busy === 'career-feed-sync' ? 'Syncing feeds...' : 'Sync public career feeds'}
            </Button>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center justify-between gap-3">
              <span>Gmail confirmations</span>
              <ConnectionBadge status={gmail?.connection_status || 'not_connected'} />
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-sm text-slate-600 dark:text-slate-300">
              Optional Gmail read-only OAuth. Potential matches use company and job-title text for manual review only. Gmail exposes no independent authentication verdict, so message headers are never trusted to change application status automatically.
            </p>
            <ConnectionDetails record={gmail} loading={loading} />
            {gmail?.connection_status === 'connected' && (
              <div className="mt-4 space-y-3">
                <h3 className="text-sm font-semibold text-slate-800 dark:text-slate-200">Potential matches for manual review</h3>
                {gmailReviewEvents.length ? gmailReviewEvents.map((event) => (
                  <div key={event.external_message_id} className="rounded-lg border border-slate-200 p-3 text-sm dark:border-slate-700">
                    <p className="font-medium text-slate-800 dark:text-slate-200">{event.company_name} · {event.job_title}</p>
                    <p className="mt-1 text-slate-600 dark:text-slate-300">{event.subject || '(no subject)'}</p>
                    <p className="text-xs text-slate-500 dark:text-slate-400">{event.sender} · {new Date(event.received_at).toLocaleString()}</p>
                    <p className="mt-1 text-xs text-amber-700 dark:text-amber-300">Unverified suggestion only; verify the message and application yourself.</p>
                    <Link
                      to={`/applications/${event.application_id}/edit`}
                      className="mt-2 inline-block text-sm font-medium text-indigo-600 hover:text-indigo-500 dark:text-indigo-400"
                    >
                      Review application
                    </Link>
                  </div>
                )) : (
                  <p className="text-xs text-slate-500 dark:text-slate-400">No potential matches are awaiting review.</p>
                )}
              </div>
            )}
            {gmail?.connection_status === 'connected' ? (
              <div className="mt-4 flex flex-wrap gap-2">
                <Button onClick={() => void syncGmail()} disabled={Boolean(busy)}>
                  <RefreshCw className={`h-4 w-4 ${busy === 'gmail-sync' ? 'animate-spin' : ''}`} />
                  {busy === 'gmail-sync' ? 'Syncing...' : 'Sync confirmations'}
                </Button>
                <Button variant="outline" onClick={() => void disconnectGmail()} disabled={Boolean(busy)}>
                  <Unlink className="h-4 w-4" />Disconnect
                </Button>
              </div>
            ) : (
              <Button className="mt-4" onClick={() => void connectGmail()} disabled={Boolean(busy)}>
                {busy === 'gmail-connect' ? 'Connecting...' : 'Connect Gmail'}
              </Button>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  )
}

function ConnectionBadge({ status }: { status: string }) {
  const connected = status === 'connected'
  const failed = status === 'error' || status === 'expired'
  return (
    <span className={`rounded-full px-2.5 py-1 text-xs font-medium ${
      connected
        ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200'
        : failed
          ? 'bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-200'
          : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
    }`}>
      {status.replaceAll('_', ' ')}
    </span>
  )
}

function ConnectionDetails({ record, loading }: { record?: ConnectionRecord; loading: boolean }) {
  if (loading) return <p className="mt-3 text-xs text-slate-500">Loading connection status...</p>
  return (
    <div className="mt-3 space-y-1 text-xs text-slate-500 dark:text-slate-400">
      {record?.account_identifier && <p>Account/source: {record.account_identifier}</p>}
      {record?.last_synced_at && <p>Last sync: {new Date(record.last_synced_at).toLocaleString()}</p>}
      {record?.last_attempted_at && <p>Last attempt: {new Date(record.last_attempted_at).toLocaleString()}</p>}
      {record?.health_message && <p>{record.health_message}</p>}
      {record?.error_status && <p className="text-red-600 dark:text-red-400">{record.error_status}</p>}
      {!record && <p>Not configured</p>}
    </div>
  )
}
