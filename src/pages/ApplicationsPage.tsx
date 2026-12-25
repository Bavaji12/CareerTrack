import * as React from 'react'
import { Link } from 'react-router-dom'
import * as XLSX from 'xlsx'
import {
  ArrowUpDown,
  Columns3,
  Download,
  Edit3,
  ExternalLink,
  FileSpreadsheet,
  PlusCircle,
  Search,
  Table2,
  Trash2,
} from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/Button'
import { Card, StatusBadge } from '@/components/ui/Card'
import { EmptyState, LoadingSpinner } from '@/components/ui/Feedback'
import { Input, Select } from '@/components/ui/FormControls'
import { Modal } from '@/components/ui/Modal'
import { useAuth } from '@/contexts/AuthContext'
import { deleteApplication, fetchApplications, fetchInterviews, updateApplication } from '@/lib/api'
import { formatDate } from '@/lib/utils'
import {
  APPLICATION_SOURCES,
  APPLICATION_STATUSES,
  JOB_CATEGORIES,
  WORK_MODES,
  type Application,
  type Interview,
} from '@/types/database'
import {
  requiresManualApplicationConfirmation,
  requiresTrustedSubmissionAttestation,
} from '@/lib/applicationSafety'

type ColumnKey =
  | 'company_name'
  | 'job_title'
  | 'application_date'
  | 'application_source'
  | 'current_status'
  | 'interview_round'
  | 'ctc'
  | 'location'
  | 'next_action'
  | 'job_category'
  | 'employment_type'
  | 'resume_version'

const ALL_COLUMNS: { key: ColumnKey; label: string; defaultVisible: boolean }[] = [
  { key: 'company_name', label: 'Company Name', defaultVisible: true },
  { key: 'job_title', label: 'Job Role', defaultVisible: true },
  { key: 'application_date', label: 'Applied Date', defaultVisible: true },
  { key: 'application_source', label: 'Application Source', defaultVisible: true },
  { key: 'current_status', label: 'Current Status', defaultVisible: true },
  { key: 'interview_round', label: 'Interview Round', defaultVisible: true },
  { key: 'ctc', label: 'CTC', defaultVisible: true },
  { key: 'location', label: 'Location', defaultVisible: true },
  { key: 'next_action', label: 'Next Action', defaultVisible: true },
  { key: 'job_category', label: 'Job Category', defaultVisible: false },
  { key: 'employment_type', label: 'Employment Type', defaultVisible: false },
  { key: 'resume_version', label: 'Resume Version', defaultVisible: false },
]

export function ApplicationsPage() {
  const { user } = useAuth()
  const [applications, setApplications] = React.useState<Application[]>([])
  const [interviews, setInterviews] = React.useState<Interview[]>([])
  const [loading, setLoading] = React.useState(true)

  // Filters & search
  const [search, setSearch] = React.useState('')
  const [statusFilter, setStatusFilter] = React.useState('ALL')
  const [sourceFilter, setSourceFilter] = React.useState('ALL')
  const [workModeFilter, setWorkModeFilter] = React.useState('ALL')
  const [categoryFilter, setCategoryFilter] = React.useState('ALL')

  // Sort & pagination
  const [sortField, setSortField] = React.useState<'application_date' | 'company_name' | 'job_title' | 'current_status'>('application_date')
  const [sortDir, setSortDir] = React.useState<'asc' | 'desc'>('desc')
  const [page, setPage] = React.useState(1)
  const [pageSize, setPageSize] = React.useState(15)

  // Column customization
  const [visibleCols, setVisibleCols] = React.useState<Set<ColumnKey>>(
    () => new Set(ALL_COLUMNS.filter((c) => c.defaultVisible).map((c) => c.key))
  )
  const [colsMenuOpen, setColsMenuOpen] = React.useState(false)

  // Delete confirmation
  const [deleteTarget, setDeleteTarget] = React.useState<Application | null>(null)
  const [deleting, setDeleting] = React.useState(false)

  const loadData = React.useCallback(async () => {
    if (!user) return
    setLoading(true)
    try {
      const [apps, ints] = await Promise.all([
        fetchApplications(user.id),
        fetchInterviews(user.id),
      ])
      setApplications(apps)
      setInterviews(ints)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to load applications')
    } finally {
      setLoading(false)
    }
  }, [user])

  React.useEffect(() => {
    loadData()
  }, [loadData])

  // Latest interview round map per application
  const latestRoundMap = React.useMemo(() => {
    const map = new Map<string, string>()
    interviews.forEach((int) => {
      if (!map.has(int.application_id)) {
        map.set(int.application_id, `${int.interview_round} (${int.interview_result})`)
      }
    })
    return map
  }, [interviews])

  // Duplicate detection map (company + role occurring > 1)
  const duplicateKeys = React.useMemo(() => {
    const counts = new Map<string, number>()
    applications.forEach((a) => {
      const k = `${a.company_name.trim().toLowerCase()}::${a.job_title.trim().toLowerCase()}`
      counts.set(k, (counts.get(k) || 0) + 1)
    })
    const dups = new Set<string>()
    counts.forEach((v, k) => {
      if (v > 1) dups.add(k)
    })
    return dups
  }, [applications])

  const filteredAndSorted = React.useMemo(() => {
    const q = search.trim().toLowerCase()
    const filtered = applications.filter((a) => {
      if (statusFilter !== 'ALL' && a.current_status !== statusFilter) return false
      if (sourceFilter !== 'ALL' && a.application_source !== sourceFilter) return false
      if (workModeFilter !== 'ALL' && a.work_mode !== workModeFilter) return false
      if (categoryFilter !== 'ALL' && a.job_category !== categoryFilter) return false
      if (q) {
        const hay = `${a.company_name} ${a.job_title} ${a.location} ${a.required_skills} ${a.notes} ${a.application_source}`.toLowerCase()
        if (!hay.includes(q)) return false
      }
      return true
    })

    filtered.sort((a, b) => {
      const va = (a[sortField] || '').toLowerCase()
      const vb = (b[sortField] || '').toLowerCase()
      if (va < vb) return sortDir === 'asc' ? -1 : 1
      if (va > vb) return sortDir === 'asc' ? 1 : -1
      return 0
    })

    return filtered
  }, [applications, search, statusFilter, sourceFilter, workModeFilter, categoryFilter, sortField, sortDir])

  const totalPages = Math.max(1, Math.ceil(filteredAndSorted.length / pageSize))
  const currentPage = Math.min(page, totalPages)
  const paginated = filteredAndSorted.slice(
    (currentPage - 1) * pageSize,
    currentPage * pageSize
  )

  const handleSort = (field: typeof sortField) => {
    if (sortField === field) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'))
    } else {
      setSortField(field)
      setSortDir('asc')
    }
  }

  const handleInlineStatusChange = async (app: Application, newStatus: string) => {
    if (!user || newStatus === app.current_status) return
    if (requiresTrustedSubmissionAttestation(newStatus)) {
      toast.error('Only a trusted application execution worker can set Application Submitted.')
      return
    }
    if (
      requiresManualApplicationConfirmation(newStatus)
      && !window.confirm(
        'This records your own manual confirmation. CareerTrack cannot independently verify it; a reference you enter is not proof. Continue?',
      )
    ) return
    const prev = app.current_status
    setApplications((list) =>
      list.map((item) =>
        item.id === app.id ? { ...item, current_status: newStatus } : item
      )
    )
    try {
      await updateApplication(app.id, user.id, { current_status: newStatus }, prev)
      toast.success(`${app.company_name} updated to ${newStatus}`)
    } catch (err) {
      setApplications((list) =>
        list.map((item) =>
          item.id === app.id ? { ...item, current_status: prev } : item
        )
      )
      toast.error(err instanceof Error ? err.message : 'Failed to update status')
    }
  }

  const handleDelete = async () => {
    if (!user || !deleteTarget) return
    setDeleting(true)
    try {
      await deleteApplication(deleteTarget.id, user.id)
      setApplications((list) => list.filter((a) => a.id !== deleteTarget.id))
      toast.success(`Deleted ${deleteTarget.company_name} (${deleteTarget.job_title})`)
      setDeleteTarget(null)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to delete application')
    } finally {
      setDeleting(false)
    }
  }

  const exportFile = (format: 'xlsx' | 'csv') => {
    const rows = filteredAndSorted.map((a) => ({
      'Company Name': a.company_name,
      'Job Role': a.job_title,
      'Applied Date': a.application_date,
      'Application Source': a.application_source,
      'Current Status': a.current_status,
      'Interview Round': latestRoundMap.get(a.id) || '',
      'Expected CTC': a.expected_ctc,
      'Offered CTC': a.offered_ctc,
      Location: a.location,
      'Work Mode': a.work_mode,
      'Job Category': a.job_category,
      'Employment Type': a.employment_type,
      'Next Action': a.next_action,
      'Resume Version': a.resume_version,
      'Recruiter Name': a.recruiter_name,
      'Recruiter Email': a.recruiter_email,
      'Application Link': a.application_link,
      Notes: a.notes,
    }))
    const ws = XLSX.utils.json_to_sheet(rows)
    const wb = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(wb, ws, 'Applications')
    const fileName = `CareerTrack_Applications_${new Date().toISOString().split('T')[0]}.${format}`
    XLSX.writeFile(wb, fileName, { bookType: format })
    toast.success(`Exported ${rows.length} applications as ${format.toUpperCase()}`)
  }

  const toggleColumn = (key: ColumnKey) => {
    setVisibleCols((prev) => {
      const next = new Set(prev)
      if (next.has(key)) {
        if (next.size > 1) next.delete(key)
      } else {
        next.add(key)
      }
      return next
    })
  }

  if (loading) {
    return <LoadingSpinner label="Loading your applications table..." />
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            All Applications
          </h1>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            Spreadsheet-style tracker with inline status editing, history preservation, and Excel/CSV export.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" size="sm" onClick={() => exportFile('xlsx')}>
            <FileSpreadsheet className="h-4 w-4 text-emerald-600" />
            Export Excel
          </Button>
          <Button variant="outline" size="sm" onClick={() => exportFile('csv')}>
            <Download className="h-4 w-4" />
            Export CSV
          </Button>
          <Link to="/applications/new">
            <Button size="sm">
              <PlusCircle className="h-4 w-4" />
              Add Application
            </Button>
          </Link>
        </div>
      </div>

      {/* Filters Toolbar */}
      <Card className="p-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-6">
          <div className="relative lg:col-span-2">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
            <Input
              placeholder="Search company, role, location, skills..."
              className="pl-9"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value)
                setPage(1)
              }}
            />
          </div>

          <Select
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(e.target.value)
              setPage(1)
            }}
          >
            <option value="ALL">All Statuses</option>
            {APPLICATION_STATUSES.map((st) => (
              <option key={st} value={st}>
                {st}
              </option>
            ))}
          </Select>

          <Select
            value={sourceFilter}
            onChange={(e) => {
              setSourceFilter(e.target.value)
              setPage(1)
            }}
          >
            <option value="ALL">All Sources</option>
            {APPLICATION_SOURCES.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </Select>

          <Select
            value={categoryFilter}
            onChange={(e) => {
              setCategoryFilter(e.target.value)
              setPage(1)
            }}
          >
            <option value="ALL">All Categories</option>
            {JOB_CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </Select>

          <div className="flex items-center gap-2 relative">
            <Select
              value={workModeFilter}
              onChange={(e) => {
                setWorkModeFilter(e.target.value)
                setPage(1)
              }}
            >
              <option value="ALL">All Modes</option>
              {WORK_MODES.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </Select>

            <Button
              type="button"
              variant="outline"
              size="icon"
              title="Customize Columns"
              onClick={() => setColsMenuOpen((o) => !o)}
            >
              <Columns3 className="h-4 w-4" />
            </Button>

            {colsMenuOpen && (
              <div className="absolute right-0 top-11 z-30 w-56 rounded-xl border border-slate-200 bg-white p-3 shadow-lg dark:border-slate-700 dark:bg-slate-900">
                <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-500">
                  Visible Columns
                </p>
                <div className="space-y-1.5 max-h-64 overflow-y-auto">
                  {ALL_COLUMNS.map((col) => (
                    <label
                      key={col.key}
                      className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer"
                    >
                      <input
                        type="checkbox"
                        checked={visibleCols.has(col.key)}
                        onChange={() => toggleColumn(col.key)}
                        className="rounded border-slate-300 text-indigo-600"
                      />
                      {col.label}
                    </label>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      </Card>

      {applications.length === 0 ? (
        <EmptyState
          icon={Table2}
          title="No applications yet"
          description="Add your first job application or import an existing Excel/CSV sheet to get started."
          action={
            <div className="flex gap-2">
              <Link to="/applications/new">
                <Button>
                  <PlusCircle className="h-4 w-4" />
                  Add Application
                </Button>
              </Link>
              <Link to="/import-export">
                <Button variant="outline">Import Excel / CSV</Button>
              </Link>
            </div>
          }
        />
      ) : (
        <Card className="overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/80 text-xs font-semibold uppercase tracking-wider text-slate-500 dark:border-slate-800 dark:bg-slate-900/80 dark:text-slate-400">
                  {visibleCols.has('company_name') && (
                    <th className="px-4 py-3 whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => handleSort('company_name')}
                        className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                      >
                        Company Name <ArrowUpDown className="h-3 w-3" />
                      </button>
                    </th>
                  )}
                  {visibleCols.has('job_title') && (
                    <th className="px-4 py-3 whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => handleSort('job_title')}
                        className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                      >
                        Job Role <ArrowUpDown className="h-3 w-3" />
                      </button>
                    </th>
                  )}
                  {visibleCols.has('application_date') && (
                    <th className="px-4 py-3 whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => handleSort('application_date')}
                        className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                      >
                        Applied Date <ArrowUpDown className="h-3 w-3" />
                      </button>
                    </th>
                  )}
                  {visibleCols.has('application_source') && (
                    <th className="px-4 py-3 whitespace-nowrap">Source</th>
                  )}
                  {visibleCols.has('current_status') && (
                    <th className="px-4 py-3 whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => handleSort('current_status')}
                        className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                      >
                        Current Status <ArrowUpDown className="h-3 w-3" />
                      </button>
                    </th>
                  )}
                  {visibleCols.has('interview_round') && (
                    <th className="px-4 py-3 whitespace-nowrap">Interview Round</th>
                  )}
                  {visibleCols.has('ctc') && (
                    <th className="px-4 py-3 whitespace-nowrap">CTC</th>
                  )}
                  {visibleCols.has('location') && (
                    <th className="px-4 py-3 whitespace-nowrap">Location</th>
                  )}
                  {visibleCols.has('next_action') && (
                    <th className="px-4 py-3 whitespace-nowrap">Next Action</th>
                  )}
                  {visibleCols.has('job_category') && (
                    <th className="px-4 py-3 whitespace-nowrap">Category</th>
                  )}
                  {visibleCols.has('employment_type') && (
                    <th className="px-4 py-3 whitespace-nowrap">Type</th>
                  )}
                  {visibleCols.has('resume_version') && (
                    <th className="px-4 py-3 whitespace-nowrap">Resume</th>
                  )}
                  <th className="px-4 py-3 text-right whitespace-nowrap">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {paginated.length === 0 ? (
                  <tr>
                    <td
                      colSpan={13}
                      className="px-4 py-10 text-center text-sm text-slate-500 dark:text-slate-400"
                    >
                      No applications match your current filters.
                    </td>
                  </tr>
                ) : (
                  paginated.map((app) => {
                    const dupKey = `${app.company_name.trim().toLowerCase()}::${app.job_title.trim().toLowerCase()}`
                    const isDup = duplicateKeys.has(dupKey)
                    return (
                      <tr
                        key={app.id}
                        className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors"
                      >
                        {visibleCols.has('company_name') && (
                          <td className="px-4 py-3 font-medium whitespace-nowrap">
                            <div className="flex items-center gap-2">
                              <Link
                                to={`/companies/${app.id}`}
                                className="text-indigo-600 hover:underline dark:text-indigo-400 font-semibold"
                              >
                                {app.company_name}
                              </Link>
                              {isDup && (
                                <span
                                  title="Duplicate company + role detected"
                                  className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800 dark:bg-amber-950 dark:text-amber-300"
                                >
                                  DUP
                                </span>
                              )}
                            </div>
                          </td>
                        )}
                        {visibleCols.has('job_title') && (
                          <td className="px-4 py-3 text-slate-800 dark:text-slate-200 max-w-[200px] truncate">
                            {app.job_title}
                          </td>
                        )}
                        {visibleCols.has('application_date') && (
                          <td className="px-4 py-3 text-slate-600 dark:text-slate-400 whitespace-nowrap">
                            {formatDate(app.application_date)}
                          </td>
                        )}
                        {visibleCols.has('application_source') && (
                          <td className="px-4 py-3 text-slate-600 dark:text-slate-400 whitespace-nowrap">
                            {app.application_source || '—'}
                          </td>
                        )}
                        {visibleCols.has('current_status') && (
                          <td className="px-4 py-3 whitespace-nowrap">
                            <div className="flex items-center gap-2">
                              <StatusBadge status={app.current_status} />
                              <select
                                aria-label={`Change status for ${app.company_name}`}
                                value={app.current_status}
                                onChange={(e) =>
                                  handleInlineStatusChange(app, e.target.value)
                                }
                                className="h-7 w-7 rounded border border-slate-200 bg-transparent text-xs text-slate-500 hover:border-indigo-400 focus:outline-none dark:border-slate-700 cursor-pointer"
                                title="Quick edit status"
                              >
                                {APPLICATION_STATUSES.map((st) => (
                                  <option
                                    key={st}
                                    value={st}
                                    disabled={st === 'Application Submitted'}
                                    className="bg-white text-slate-900 dark:bg-slate-900 dark:text-slate-100"
                                  >
                                    {st === 'Applied' ? 'Applied (manual confirmation)' : st}
                                  </option>
                                ))}
                              </select>
                            </div>
                          </td>
                        )}
                        {visibleCols.has('interview_round') && (
                          <td className="px-4 py-3 text-xs text-slate-600 dark:text-slate-400 whitespace-nowrap">
                            {latestRoundMap.get(app.id) || '—'}
                          </td>
                        )}
                        {visibleCols.has('ctc') && (
                          <td className="px-4 py-3 text-slate-600 dark:text-slate-400 whitespace-nowrap">
                            {app.offered_ctc || app.expected_ctc || '—'}
                          </td>
                        )}
                        {visibleCols.has('location') && (
                          <td className="px-4 py-3 text-slate-600 dark:text-slate-400 whitespace-nowrap">
                            {app.location
                              ? `${app.location}${app.work_mode ? ` (${app.work_mode})` : ''}`
                              : app.work_mode || '—'}
                          </td>
                        )}
                        {visibleCols.has('next_action') && (
                          <td className="px-4 py-3 text-xs text-slate-600 dark:text-slate-400 max-w-[180px] truncate">
                            {app.next_action || '—'}
                          </td>
                        )}
                        {visibleCols.has('job_category') && (
                          <td className="px-4 py-3 text-xs text-slate-600 dark:text-slate-400 whitespace-nowrap">
                            {app.job_category || '—'}
                          </td>
                        )}
                        {visibleCols.has('employment_type') && (
                          <td className="px-4 py-3 text-xs text-slate-600 dark:text-slate-400 whitespace-nowrap">
                            {app.employment_type || '—'}
                          </td>
                        )}
                        {visibleCols.has('resume_version') && (
                          <td className="px-4 py-3 text-xs text-slate-600 dark:text-slate-400 whitespace-nowrap">
                            {app.resume_version || '—'}
                          </td>
                        )}
                        <td className="px-4 py-3 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1">
                            <Link to={`/companies/${app.id}`} title="View Details">
                              <Button variant="ghost" size="icon" className="h-8 w-8">
                                <ExternalLink className="h-3.5 w-3.5" />
                              </Button>
                            </Link>
                            <Link to={`/applications/${app.id}/edit`} title="Edit">
                              <Button variant="ghost" size="icon" className="h-8 w-8">
                                <Edit3 className="h-3.5 w-3.5" />
                              </Button>
                            </Link>
                            <Button
                              variant="ghost"
                              size="icon"
                              className="h-8 w-8 text-red-600 hover:text-red-700 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-950/40"
                              title="Delete"
                              onClick={() => setDeleteTarget(app)}
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </Button>
                          </div>
                        </td>
                      </tr>
                    )
                  })
                )}
              </tbody>
            </table>
          </div>

          {/* Pagination */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 px-4 py-3 text-xs text-slate-500 dark:border-slate-800 dark:text-slate-400">
            <div className="flex items-center gap-2">
              <span>
                Showing {filteredAndSorted.length === 0 ? 0 : (currentPage - 1) * pageSize + 1}–
                {Math.min(currentPage * pageSize, filteredAndSorted.length)} of{' '}
                {filteredAndSorted.length} applications
              </span>
              <select
                value={pageSize}
                onChange={(e) => {
                  setPageSize(Number(e.target.value))
                  setPage(1)
                }}
                className="rounded border border-slate-200 bg-white px-2 py-1 dark:border-slate-700 dark:bg-slate-900"
              >
                <option value={10}>10 / page</option>
                <option value={15}>15 / page</option>
                <option value={25}>25 / page</option>
                <option value={50}>50 / page</option>
              </select>
            </div>

            <div className="flex items-center gap-1.5">
              <Button
                variant="outline"
                size="sm"
                disabled={currentPage <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
              >
                Previous
              </Button>
              <span className="px-2">
                Page {currentPage} of {totalPages}
              </span>
              <Button
                variant="outline"
                size="sm"
                disabled={currentPage >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              >
                Next
              </Button>
            </div>
          </div>
        </Card>
      )}

      <Modal
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        title="Delete Application"
        description="Are you sure you want to delete this application and its status history?"
      >
        <div className="space-y-4">
          <p className="text-sm text-slate-600 dark:text-slate-300">
            This will permanently delete{' '}
            <span className="font-semibold text-slate-900 dark:text-white">
              {deleteTarget?.company_name} — {deleteTarget?.job_title}
            </span>
            .
          </p>
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setDeleteTarget(null)}>
              Cancel
            </Button>
            <Button variant="destructive" disabled={deleting} onClick={handleDelete}>
              {deleting ? 'Deleting...' : 'Delete Application'}
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  )
}
