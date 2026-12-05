import * as React from 'react'
import {
  AreaChart,
  Area,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
} from 'recharts'
import { Award, BarChart3, Clock, Percent, TrendingUp, XCircle } from 'lucide-react'
import { toast } from 'sonner'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/Card'
import { EmptyState, LoadingSpinner } from '@/components/ui/Feedback'
import { useAuth } from '@/contexts/AuthContext'
import { fetchApplications, fetchInterviews } from '@/lib/api'
import type { Application, Interview } from '@/types/database'

const INTERVIEW_STAGE_STATUSES = [
  'Interview Scheduled',
  'Technical Round 1',
  'Technical Round 2',
  'Technical Round 3',
  'Managerial Round',
  'HR Round',
  'Final Interview',
  'Offer Received',
  'Selected / Hired',
]

export function AnalyticsPage() {
  const { user } = useAuth()
  const [applications, setApplications] = React.useState<Application[]>([])
  const [interviews, setInterviews] = React.useState<Interview[]>([])
  const [loading, setLoading] = React.useState(true)

  React.useEffect(() => {
    if (!user) return
    setLoading(true)
    Promise.all([fetchApplications(user.id), fetchInterviews(user.id)])
      .then(([apps, ints]) => {
        setApplications(apps)
        setInterviews(ints)
      })
      .catch((err) =>
        toast.error(err instanceof Error ? err.message : 'Failed to load analytics')
      )
      .finally(() => setLoading(false))
  }, [user])

  const metrics = React.useMemo(() => {
    const now = new Date()
    const thisMonthApps = applications.filter((a) => {
      const d = new Date(a.application_date)
      return d.getMonth() === now.getMonth() && d.getFullYear() === now.getFullYear()
    }).length

    const total = applications.length
    const interviewAppIds = new Set(interviews.map((i) => i.application_id))
    const reachedInterview = applications.filter(
      (a) =>
        INTERVIEW_STAGE_STATUSES.includes(a.current_status) ||
        interviewAppIds.has(a.id)
    ).length

    const selections = applications.filter((a) =>
      ['Offer Received', 'Selected / Hired'].includes(a.current_status)
    ).length

    const rejections = applications.filter((a) =>
      ['Rejected', 'Assessment Rejected'].includes(a.current_status)
    ).length

    const awaiting = applications.filter((a) =>
      ['Applied', 'Application Submitted', 'Waiting for Response'].includes(
        a.current_status
      )
    ).length

    const interviewRate = total > 0 ? ((reachedInterview / total) * 100).toFixed(1) : '0.0'
    const offerRate = total > 0 ? ((selections / total) * 100).toFixed(1) : '0.0'

    // Source breakdown
    const sourceMap = new Map<string, { total: number; interviews: number; offers: number }>()
    applications.forEach((a) => {
      const src = a.application_source || 'Other'
      const cur = sourceMap.get(src) || { total: 0, interviews: 0, offers: 0 }
      cur.total += 1
      if (INTERVIEW_STAGE_STATUSES.includes(a.current_status) || interviewAppIds.has(a.id)) {
        cur.interviews += 1
      }
      if (['Offer Received', 'Selected / Hired'].includes(a.current_status)) {
        cur.offers += 1
      }
      sourceMap.set(src, cur)
    })

    const sourceBreakdown = Array.from(sourceMap.entries())
      .map(([source, v]) => ({
        source,
        ...v,
        conversion: v.total > 0 ? Number(((v.interviews / v.total) * 100).toFixed(1)) : 0,
      }))
      .sort((a, b) => b.total - a.total)

    const mostEffectivePortal =
      [...sourceBreakdown].sort((a, b) => b.conversion - a.conversion || b.total - a.total)[0]
        ?.source || '—'

    // Monthly trend
    const monthMap = new Map<string, number>()
    const sortedApps = [...applications].sort((a, b) =>
      a.application_date.localeCompare(b.application_date)
    )
    sortedApps.forEach((a) => {
        const d = new Date(a.application_date)
        if (Number.isNaN(d.getTime())) return
        const key = d.toLocaleDateString('en-US', { month: 'short', year: '2-digit' })
        monthMap.set(key, (monthMap.get(key) || 0) + 1)
      })
    const monthlyTrend = Array.from(monthMap.entries()).map(([month, count]) => ({
      month,
      count,
    }))

    return {
      thisMonthApps,
      interviewRate,
      offerRate,
      selections,
      rejections,
      awaiting,
      mostEffectivePortal,
      sourceBreakdown,
      monthlyTrend,
    }
  }, [applications, interviews])

  if (loading) return <LoadingSpinner label="Calculating analytics..." />

  if (applications.length === 0) {
    return (
      <div className="space-y-5">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            Reports & Analytics
          </h1>
        </div>
        <EmptyState
          icon={BarChart3}
          title="Not enough data for analytics"
          description="Start adding your job applications to see conversion rates, portal effectiveness, and monthly trends."
        />
      </div>
    )
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
          Reports & Analytics
        </h1>
        <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
          Conversion rates, portal performance, and monthly application velocity.
        </p>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-6">
        <Card className="p-4">
          <div className="flex items-center justify-between text-indigo-600 dark:text-indigo-400">
            <TrendingUp className="h-4 w-4" />
            <span className="text-2xl font-bold text-slate-900 dark:text-white">
              {metrics.thisMonthApps}
            </span>
          </div>
          <p className="mt-2 text-xs text-slate-500">Applied This Month</p>
        </Card>

        <Card className="p-4">
          <div className="flex items-center justify-between text-amber-600 dark:text-amber-400">
            <Percent className="h-4 w-4" />
            <span className="text-2xl font-bold text-slate-900 dark:text-white">
              {metrics.interviewRate}%
            </span>
          </div>
          <p className="mt-2 text-xs text-slate-500">Interview Conversion</p>
        </Card>

        <Card className="p-4">
          <div className="flex items-center justify-between text-emerald-600 dark:text-emerald-400">
            <Award className="h-4 w-4" />
            <span className="text-2xl font-bold text-slate-900 dark:text-white">
              {metrics.offerRate}%
            </span>
          </div>
          <p className="mt-2 text-xs text-slate-500">Offer Conversion</p>
        </Card>

        <Card className="p-4">
          <div className="flex items-center justify-between text-green-600 dark:text-green-400">
            <Award className="h-4 w-4" />
            <span className="text-2xl font-bold text-slate-900 dark:text-white">
              {metrics.selections}
            </span>
          </div>
          <p className="mt-2 text-xs text-slate-500">Total Selections / Offers</p>
        </Card>

        <Card className="p-4">
          <div className="flex items-center justify-between text-red-600 dark:text-red-400">
            <XCircle className="h-4 w-4" />
            <span className="text-2xl font-bold text-slate-900 dark:text-white">
              {metrics.rejections}
            </span>
          </div>
          <p className="mt-2 text-xs text-slate-500">Total Rejections</p>
        </Card>

        <Card className="p-4">
          <div className="flex items-center justify-between text-sky-600 dark:text-sky-400">
            <Clock className="h-4 w-4" />
            <span className="text-2xl font-bold text-slate-900 dark:text-white">
              {metrics.awaiting}
            </span>
          </div>
          <p className="mt-2 text-xs text-slate-500">Awaiting Response</p>
        </Card>
      </div>

      {/* Most Effective Portal Banner */}
      <Card className="p-4 bg-indigo-50/70 border-indigo-200 dark:bg-indigo-950/30 dark:border-indigo-900">
        <p className="text-sm text-indigo-950 dark:text-indigo-200">
          Most Effective Job Portal (by interview conversion):{' '}
          <span className="font-bold">{metrics.mostEffectivePortal}</span>
        </p>
      </Card>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        {/* Monthly Application Trends */}
        <Card>
          <CardHeader>
            <CardTitle>Monthly Application Trends</CardTitle>
          </CardHeader>
          <CardContent className="h-72">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={metrics.monthlyTrend}>
                <CartesianGrid strokeDasharray="3 3" strokeOpacity={0.2} />
                <XAxis dataKey="month" tick={{ fontSize: 12 }} />
                <YAxis allowDecimals={false} tick={{ fontSize: 12 }} />
                <Tooltip />
                <Area
                  type="monotone"
                  dataKey="count"
                  stroke="#6366f1"
                  fill="#6366f1"
                  fillOpacity={0.2}
                />
              </AreaChart>
            </ResponsiveContainer>
          </CardContent>
        </Card>

        {/* Applications by Source */}
        <Card>
          <CardHeader>
            <CardTitle>Applications & Interviews by Source</CardTitle>
          </CardHeader>
          <CardContent className="h-72">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={metrics.sourceBreakdown}>
                <CartesianGrid strokeDasharray="3 3" strokeOpacity={0.2} />
                <XAxis dataKey="source" tick={{ fontSize: 11 }} />
                <YAxis allowDecimals={false} tick={{ fontSize: 12 }} />
                <Tooltip />
                <Bar dataKey="total" name="Applications" fill="#6366f1" radius={[4, 4, 0, 0]} />
                <Bar dataKey="interviews" name="Interviews" fill="#10b981" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </CardContent>
        </Card>
      </div>
    </div>
  )
}
