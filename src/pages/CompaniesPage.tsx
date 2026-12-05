import * as React from 'react'
import { Link } from 'react-router-dom'
import { Building2, ExternalLink, MapPin, PlusCircle, Search } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/Button'
import { Card, StatusBadge } from '@/components/ui/Card'
import { EmptyState, LoadingSpinner } from '@/components/ui/Feedback'
import { Input } from '@/components/ui/FormControls'
import { useAuth } from '@/contexts/AuthContext'
import { fetchApplications } from '@/lib/api'
import { formatDate } from '@/lib/utils'
import type { Application } from '@/types/database'

export function CompaniesPage() {
  const { user } = useAuth()
  const [applications, setApplications] = React.useState<Application[]>([])
  const [loading, setLoading] = React.useState(true)
  const [search, setSearch] = React.useState('')

  React.useEffect(() => {
    if (!user) return
    setLoading(true)
    fetchApplications(user.id)
      .then(setApplications)
      .catch((err) =>
        toast.error(err instanceof Error ? err.message : 'Failed to load companies')
      )
      .finally(() => setLoading(false))
  }, [user])

  const grouped = React.useMemo(() => {
    const q = search.trim().toLowerCase()
    const map = new Map<string, Application[]>()
    applications.forEach((app) => {
      if (
        q &&
        !`${app.company_name} ${app.job_title} ${app.location} ${app.company_type}`
          .toLowerCase()
          .includes(q)
      ) {
        return
      }
      const key = app.company_name.trim()
      const list = map.get(key) || []
      list.push(app)
      map.set(key, list)
    })
    return Array.from(map.entries()).sort((a, b) => a[0].localeCompare(b[0]))
  }, [applications, search])

  if (loading) return <LoadingSpinner label="Loading companies..." />

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            Companies
          </h1>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            Browse every company you&apos;ve applied to and open full application dossiers.
          </p>
        </div>
        <Link to="/applications/new">
          <Button size="sm">
            <PlusCircle className="h-4 w-4" />
            Add Application
          </Button>
        </Link>
      </div>

      <Card className="p-4">
        <div className="relative max-w-md">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
          <Input
            placeholder="Search company, role, location, or type..."
            className="pl-9"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
      </Card>

      {grouped.length === 0 ? (
        <EmptyState
          icon={Building2}
          title="No companies found"
          description="Add a job application to see companies organized here."
          action={
            <Link to="/applications/new">
              <Button>Add Application</Button>
            </Link>
          }
        />
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
          {grouped.map(([companyName, apps]) => (
            <Card key={companyName} className="p-5 space-y-3">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h3 className="text-base font-bold text-slate-900 dark:text-white">
                    {companyName}
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {apps[0].company_type || 'Company'} · {apps.length}{' '}
                    {apps.length === 1 ? 'application' : 'applications'}
                  </p>
                </div>
                {apps[0].company_website && (
                  <a
                    href={apps[0].company_website}
                    target="_blank"
                    rel="noreferrer"
                    className="text-slate-400 hover:text-indigo-600"
                    title="Company Website"
                  >
                    <ExternalLink className="h-4 w-4" />
                  </a>
                )}
              </div>

              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {apps.map((app) => (
                  <Link
                    key={app.id}
                    to={`/companies/${app.id}`}
                    className="flex items-center justify-between gap-2 py-2.5 hover:bg-slate-50 dark:hover:bg-slate-800/50 -mx-2 px-2 rounded-lg transition-colors"
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-indigo-600 dark:text-indigo-400 truncate">
                        {app.job_title}
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400 flex items-center gap-2">
                        <span>{formatDate(app.application_date)}</span>
                        {app.location && (
                          <span className="inline-flex items-center gap-0.5 truncate">
                            <MapPin className="h-3 w-3" /> {app.location}
                          </span>
                        )}
                      </p>
                    </div>
                    <StatusBadge status={app.current_status} />
                  </Link>
                ))}
              </div>
            </Card>
          ))}
        </div>
      )}
    </div>
  )
}
