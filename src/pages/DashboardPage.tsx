import * as React from 'react'
import { Link } from 'react-router-dom'
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  PieChart,
  Pie,
  Cell,
  Legend,
} from 'recharts'
import {
  Briefcase,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  FileCheck2,
  PauseCircle,
  PlusCircle,
  Send,
  Sparkles,
  Trophy,
  Users,
  XCircle,
  Bell,
  ArrowRight,
} from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { Card, CardContent, CardHeader, CardTitle, StatusBadge } from '@/components/ui/Card'
import { EmptyState, LoadingSpinner } from '@/components/ui/Feedback'
import { useAuth } from '@/contexts/AuthContext'
import { fetchApplications, fetchAssessments, fetchInterviews, fetchReminders } from '@/lib/api'
import { formatDate, getErrorMessage, isOverdue } from '@/lib/utils'
import type { Application, Assessment, Interview, Reminder } from '@/types/database'
import { supabase } from '@/lib/supabase'

const CHART_COLORS = [
  '#6366f1',
  '#0ea5e9',
  '#10b981',
  '#f59e0b',
  '#ec4899',
  '#8b5cf6',
  '#14b8a6',
  '#ef4444',
]

export function DashboardPage() {
  const { user, profile } = useAuth()
  const [applications, setApplications] = React.useState<Application[]>([])
  const [interviews, setInterviews] = React.useState<Interview[]>([])
  const [assessments, setAssessments] = React.useState<Assessment[]>([])
  const [reminders, setReminders] = React.useState<Reminder[]>([])
  const [discoveredCount, setDiscoveredCount] = React.useState(0)
  const [savedCount, setSavedCount] = React.useState(0)
  const [matchingCount, setMatchingCount] = React.useState(0)
  const [loading, setLoading] = React.useState(true)
  const [error, setError] = React.useState('')

  React.useEffect(() => {
    if (!user) return
    let active = true
    setLoading(true)
    Promise.all([
      fetchApplications(user.id),
      fetchInterviews(user.id),
      fetchAssessments(user.id),
      fetchReminders(user.id),
      supabase.from('discovered_jobs').select('id,saved',{ count:'exact' }).eq('user_id', user.id),
      supabase.from('job_match_results').select('id',{ count:'exact' }).eq('user_id', user.id).gte('score', profile?.match_threshold ?? 75),
    ])
      .then(([apps, ints, asses, rems, discovered, matches]) => {
        if (!active) return
        setApplications(apps)
        setInterviews(ints)
        setAssessments(asses)
        setReminders(rems)
        setDiscoveredCount(discovered.count || 0)
        setSavedCount((discovered.data || []).filter((job) => job.saved).length)
        setMatchingCount(matches.count || 0)
      })
      .catch((err) => {
        if (!active) return
        setError(getErrorMessage(err, 'Failed to load dashboard data'))
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [user, profile?.match_threshold])

  // Dynamic summary counts from real database records
  const stats = React.useMemo(() => {
    const countStatus = (statuses: string[]) =>
      applications.filter((a) => statuses.includes(a.current_status)).length

    const total = applications.length
    const submitted = countStatus(['Applied', 'Application Submitted'])
    const assessmentsReceived =
      countStatus(['Assessment Received', 'Assessment Scheduled']) +
      assessments.filter((a) => a.result === 'Pending').length
    const assessmentsCompleted =
      countStatus(['Assessment Completed', 'Assessment Cleared', 'Assessment Rejected']) +
      assessments.filter((a) => ['Completed', 'Cleared', 'Rejected'].includes(a.result)).length
    const interviewsScheduled =
      countStatus(['Interview Scheduled']) +
      interviews.filter((i) => i.interview_result === 'Pending').length
    const tech1 =
      countStatus(['Technical Round 1']) +
      interviews.filter((i) => i.interview_round === 'Technical Round 1').length
    const tech2 =
      countStatus(['Technical Round 2']) +
      interviews.filter((i) => i.interview_round === 'Technical Round 2').length
    const tech3 =
      countStatus(['Technical Round 3']) +
      interviews.filter((i) => i.interview_round === 'Technical Round 3').length
    const hrInterviews =
      countStatus(['HR Round']) +
      interviews.filter((i) => i.interview_round === 'HR Round').length
    const offersReceived = countStatus(['Offer Received'])
    const selected = countStatus(['Selected / Hired'])
    const rejected = countStatus(['Rejected', 'Assessment Rejected'])
    const onHold = countStatus(['On Hold'])
    const waiting = countStatus(['Waiting for Response'])

    return [
      { label: 'Discovered Jobs', value: discoveredCount, icon: Briefcase, color: 'text-indigo-600 bg-indigo-50 dark:bg-indigo-950/60 dark:text-indigo-400' },
      { label: 'Saved Jobs', value: savedCount, icon: Briefcase, color: 'text-fuchsia-600 bg-fuchsia-50 dark:bg-fuchsia-950/60 dark:text-fuchsia-400' },
      { label: 'Matching Jobs', value: matchingCount, icon: Sparkles, color: 'text-cyan-600 bg-cyan-50 dark:bg-cyan-950/60 dark:text-cyan-400' },
      { label: 'Total Applications', value: total, icon: Briefcase, color: 'text-indigo-600 bg-indigo-50 dark:bg-indigo-950/60 dark:text-indigo-400' },
      { label: 'Applications Submitted', value: submitted, icon: Send, color: 'text-sky-600 bg-sky-50 dark:bg-sky-950/60 dark:text-sky-400' },
      { label: 'Assessments Received', value: assessmentsReceived, icon: ClipboardCheck, color: 'text-violet-600 bg-violet-50 dark:bg-violet-950/60 dark:text-violet-400' },
      { label: 'Assessments Completed', value: assessmentsCompleted, icon: FileCheck2, color: 'text-teal-600 bg-teal-50 dark:bg-teal-950/60 dark:text-teal-400' },
      { label: 'Interviews Scheduled', value: interviewsScheduled, icon: Users, color: 'text-amber-600 bg-amber-50 dark:bg-amber-950/60 dark:text-amber-400' },
      { label: 'Technical Round 1', value: tech1, icon: Users, color: 'text-orange-600 bg-orange-50 dark:bg-orange-950/60 dark:text-orange-400' },
      { label: 'Technical Round 2', value: tech2, icon: Users, color: 'text-orange-700 bg-orange-100 dark:bg-orange-950/70 dark:text-orange-300' },
      { label: 'Technical Round 3', value: tech3, icon: Users, color: 'text-amber-700 bg-amber-100 dark:bg-amber-950/70 dark:text-amber-300' },
      { label: 'HR Interviews', value: hrInterviews, icon: Sparkles, color: 'text-pink-600 bg-pink-50 dark:bg-pink-950/60 dark:text-pink-400' },
      { label: 'Offers Received', value: offersReceived, icon: Trophy, color: 'text-emerald-600 bg-emerald-50 dark:bg-emerald-950/60 dark:text-emerald-400' },
      { label: 'Selected / Hired', value: selected, icon: CheckCircle2, color: 'text-green-600 bg-green-50 dark:bg-green-950/60 dark:text-green-400' },
      { label: 'Rejected', value: rejected, icon: XCircle, color: 'text-red-600 bg-red-50 dark:bg-red-950/60 dark:text-red-400' },
      { label: 'On Hold', value: onHold, icon: PauseCircle, color: 'text-stone-600 bg-stone-100 dark:bg-stone-800 dark:text-stone-300' },
      { label: 'Waiting for Response', value: waiting, icon: Clock, color: 'text-yellow-600 bg-yellow-50 dark:bg-yellow-950/60 dark:text-yellow-400' },
    ]
  }, [applications, interviews, assessments, discoveredCount, savedCount, matchingCount])

  // Charts data
  const byMonth = React.useMemo(() => {
    const map = new Map<string, number>()
    applications.forEach((a) => {
      const d = new Date(a.application_date)
      if (Number.isNaN(d.getTime())) return
      const key = d.toLocaleDateString('en-US', { month: 'short', year: '2-digit' })
      map.set(key, (map.get(key) || 0) + 1)
    })
    return Array.from(map.entries()).map(([month, count]) => ({ month, count }))
  }, [applications])

  const byCompany = React.useMemo(() => {
    const map = new Map<string, number>()
    applications.forEach((a) => {
      map.set(a.company_name, (map.get(a.company_name) || 0) + 1)
    })
    return Array.from(map.entries())
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 8)
  }, [applications])

  const byRole = React.useMemo(() => {
    const map = new Map<string, number>()
    applications.forEach((a) => {
      const role = a.job_category || a.job_title || 'Other'
      map.set(role, (map.get(role) || 0) + 1)
    })
    return Array.from(map.entries())
      .map(([role, count]) => ({ role, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 8)
  }, [applications])

  const byStatus = React.useMemo(() => {
    const map = new Map<string, number>()
    applications.forEach((a) => {
      map.set(a.current_status, (map.get(a.current_status) || 0) + 1)
    })
    return Array.from(map.entries()).map(([name, value]) => ({ name, value }))
  }, [applications])

  const selectionVsRejection = React.useMemo(() => {
    const selected = applications.filter((a) =>
      ['Offer Received', 'Selected / Hired'].includes(a.current_status)
    ).length
    const rejected = applications.filter((a) =>
      ['Rejected', 'Assessment Rejected'].includes(a.current_status)
    ).length
    const active = applications.length - selected - rejected
    return [
      { name: 'Selected / Offer', count: selected },
      { name: 'Active Pipeline', count: active },
      { name: 'Rejected', count: rejected },
    ]
  }, [applications])

  const interviewProgress = React.useMemo(() => {
    const rounds = [
      'Interview Scheduled',
      'Technical Round 1',
      'Technical Round 2',
      'Technical Round 3',
      'Managerial Round',
      'HR Round',
      'Final Interview',
    ]
    return rounds.map((round) => ({
      round: round.replace('Technical Round ', 'Tech ').replace('Interview ', ''),
      count:
        applications.filter((a) => a.current_status === round).length +
        interviews.filter((i) => i.interview_round === round).length,
    }))
  }, [applications, interviews])

  const bySource = React.useMemo(() => {
    const map = new Map<string, number>()
    applications.forEach((a) => {
      const src = a.application_source || 'Other'
      map.set(src, (map.get(src) || 0) + 1)
    })
    return Array.from(map.entries())
      .map(([source, count]) => ({ source, count }))
      .sort((a, b) => b.count - a.count)
  }, [applications])

  const pendingReminders = React.useMemo(
    () => reminders.filter((r) => !r.is_completed).slice(0, 5),
    [reminders]
  )

  if (loading) {
    return <LoadingSpinner label="Loading your CareerTrack dashboard..." />
  }

  if (error) {
    return (
      <div className="rounded-xl border border-red-200 bg-red-50 p-6 text-red-700 dark:border-red-900 dark:bg-red-950/50 dark:text-red-300">
        {error}
      </div>
    )
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            Dashboard
          </h1>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            Real-time overview of your job search pipeline, interviews, and offers.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Link to="/applications">
            <Button variant="outline" size="sm">
              View All Applications
            </Button>
          </Link>
          <Link to="/applications/new">
            <Button size="sm">
              <PlusCircle className="h-4 w-4" />
              New Application
            </Button>
          </Link>
        </div>
      </div>

      {/* 14 Dynamic Summary Cards */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-7">
        {stats.map((item) => {
          const Icon = item.icon
          return (
            <Card key={item.label} className="p-4">
              <div className="flex items-center justify-between gap-2">
                <div className={`rounded-lg p-2 ${item.color}`}>
                  <Icon className="h-4 w-4" />
                </div>
                <span className="text-2xl font-bold text-slate-900 dark:text-white">
                  {item.value}
                </span>
              </div>
              <p className="mt-2.5 text-xs font-medium text-slate-500 dark:text-slate-400 line-clamp-1">
                {item.label}
              </p>
            </Card>
          )
        })}
      </div>

      {applications.length === 0 ? (
        <EmptyState
          icon={Briefcase}
          title="No applications tracked yet"
          description="Add your first job application from NextWave Genius Plan, LinkedIn, Naukri, or a company career page to unlock dynamic charts and analytics."
          action={
            <Link to="/applications/new">
              <Button>
                <PlusCircle className="h-4 w-4" />
                Add First Application
              </Button>
            </Link>
          }
        />
      ) : (
        <>
          {/* Charts Grid */}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            {/* 1. Applications by Month */}
            <Card>
              <CardHeader>
                <CardTitle>Applications by Month</CardTitle>
              </CardHeader>
              <CardContent className="h-72">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={byMonth}>
                    <CartesianGrid strokeDasharray="3 3" strokeOpacity={0.2} />
                    <XAxis dataKey="month" tick={{ fontSize: 12 }} />
                    <YAxis allowDecimals={false} tick={{ fontSize: 12 }} />
                    <Tooltip />
                    <Bar dataKey="count" fill="#6366f1" radius={[6, 6, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </CardContent>
            </Card>

            {/* 2. Applications by Source */}
            <Card>
              <CardHeader>
                <CardTitle>Application Sources Comparison</CardTitle>
              </CardHeader>
              <CardContent className="h-72">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={bySource} layout="vertical" margin={{ left: 20 }}>
                    <CartesianGrid strokeDasharray="3 3" strokeOpacity={0.2} />
                    <XAxis type="number" allowDecimals={false} tick={{ fontSize: 12 }} />
                    <YAxis dataKey="source" type="category" width={130} tick={{ fontSize: 11 }} />
                    <Tooltip />
                    <Bar dataKey="count" fill="#0ea5e9" radius={[0, 6, 6, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </CardContent>
            </Card>

            {/* 3. Applications by Company */}
            <Card>
              <CardHeader>
                <CardTitle>Top Companies Applied</CardTitle>
              </CardHeader>
              <CardContent className="h-72">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={byCompany}>
                    <CartesianGrid strokeDasharray="3 3" strokeOpacity={0.2} />
                    <XAxis dataKey="name" tick={{ fontSize: 11 }} />
                    <YAxis allowDecimals={false} tick={{ fontSize: 12 }} />
                    <Tooltip />
                    <Bar dataKey="count" fill="#10b981" radius={[6, 6, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </CardContent>
            </Card>

            {/* 4. Applications by Job Role */}
            <Card>
              <CardHeader>
                <CardTitle>Applications by Job Role</CardTitle>
              </CardHeader>
              <CardContent className="h-72">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={byRole}>
                    <CartesianGrid strokeDasharray="3 3" strokeOpacity={0.2} />
                    <XAxis dataKey="role" tick={{ fontSize: 11 }} />
                    <YAxis allowDecimals={false} tick={{ fontSize: 12 }} />
                    <Tooltip />
                    <Bar dataKey="count" fill="#8b5cf6" radius={[6, 6, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </CardContent>
            </Card>

            {/* 5. Application Status Distribution */}
            <Card>
              <CardHeader>
                <CardTitle>Application Status Distribution</CardTitle>
              </CardHeader>
              <CardContent className="h-72">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={byStatus}
                      dataKey="value"
                      nameKey="name"
                      cx="50%"
                      cy="50%"
                      innerRadius={52}
                      outerRadius={88}
                      paddingAngle={2}
                    >
                      {byStatus.map((_, index) => (
                        <Cell
                          key={index}
                          fill={CHART_COLORS[index % CHART_COLORS.length]}
                        />
                      ))}
                    </Pie>
                    <Tooltip />
                    <Legend wrapperStyle={{ fontSize: '11px' }} />
                  </PieChart>
                </ResponsiveContainer>
              </CardContent>
            </Card>

            {/* 6. Selection vs Rejection */}
            <Card>
              <CardHeader>
                <CardTitle>Selection vs Rejection</CardTitle>
              </CardHeader>
              <CardContent className="h-72">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={selectionVsRejection}>
                    <CartesianGrid strokeDasharray="3 3" strokeOpacity={0.2} />
                    <XAxis dataKey="name" tick={{ fontSize: 12 }} />
                    <YAxis allowDecimals={false} tick={{ fontSize: 12 }} />
                    <Tooltip />
                    <Bar dataKey="count" radius={[6, 6, 0, 0]}>
                      <Cell fill="#10b981" />
                      <Cell fill="#6366f1" />
                      <Cell fill="#ef4444" />
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </CardContent>
            </Card>

            {/* 7. Interview Progress */}
            <Card className="lg:col-span-2">
              <CardHeader>
                <CardTitle>Interview Progress Funnel</CardTitle>
              </CardHeader>
              <CardContent className="h-72">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={interviewProgress}>
                    <CartesianGrid strokeDasharray="3 3" strokeOpacity={0.2} />
                    <XAxis dataKey="round" tick={{ fontSize: 12 }} />
                    <YAxis allowDecimals={false} tick={{ fontSize: 12 }} />
                    <Tooltip />
                    <Bar dataKey="count" fill="#f59e0b" radius={[6, 6, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </CardContent>
            </Card>
          </div>
        </>
      )}

      {/* Recent Applications & Upcoming Reminders */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader className="flex flex-row items-center justify-between">
            <CardTitle>Recent Applications</CardTitle>
            <Link
              to="/applications"
              className="text-xs font-medium text-indigo-600 hover:text-indigo-500 dark:text-indigo-400 flex items-center gap-1"
            >
              View all <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </CardHeader>
          <CardContent>
            {applications.length === 0 ? (
              <p className="text-sm text-slate-500 dark:text-slate-400">
                No applications added yet.
              </p>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {applications.slice(0, 5).map((app) => (
                  <Link
                    key={app.id}
                    to={`/companies/${app.id}`}
                    className="flex items-center justify-between py-3 hover:bg-slate-50/70 dark:hover:bg-slate-800/40 -mx-2 px-2 rounded-lg transition-colors"
                  >
                    <div className="min-w-0 pr-3">
                      <p className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                        {app.company_name}
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                        {app.job_title} · {formatDate(app.application_date)}
                      </p>
                    </div>
                    <StatusBadge status={app.current_status} />
                  </Link>
                ))}
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between">
            <CardTitle className="flex items-center gap-2">
              <Bell className="h-4 w-4 text-indigo-600 dark:text-indigo-400" />
              Upcoming Reminders
            </CardTitle>
            <Link
              to="/reminders"
              className="text-xs font-medium text-indigo-600 hover:text-indigo-500 dark:text-indigo-400 flex items-center gap-1"
            >
              Manage <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </CardHeader>
          <CardContent>
            {pendingReminders.length === 0 ? (
              <p className="text-sm text-slate-500 dark:text-slate-400">
                No pending reminders. You&apos;re all caught up!
              </p>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {pendingReminders.map((rem) => {
                  const overdue = isOverdue(rem.due_date, rem.is_completed)
                  return (
                    <div key={rem.id} className="flex items-center justify-between py-3">
                      <div className="min-w-0 pr-3">
                        <p className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                          {rem.title}
                        </p>
                        <p
                          className={`text-xs ${
                            overdue
                              ? 'font-semibold text-red-600 dark:text-red-400'
                              : 'text-slate-500 dark:text-slate-400'
                          }`}
                        >
                          {overdue ? 'Overdue · ' : ''}
                          {formatDate(rem.due_date)} {rem.due_time ? `at ${rem.due_time}` : ''}
                        </p>
                      </div>
                      <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                        {rem.priority}
                      </span>
                    </div>
                  )
                })}
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  )
}
