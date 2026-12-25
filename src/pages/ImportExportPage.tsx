import * as React from 'react'
import * as XLSX from 'xlsx'
import {
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Loader2,
  Upload,
} from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/Button'
import { Card, CardContent, CardHeader, CardTitle, StatusBadge } from '@/components/ui/Card'
import { LoadingSpinner } from '@/components/ui/Feedback'
import { useAuth } from '@/contexts/AuthContext'
import { createApplication, fetchApplications } from '@/lib/api'
import {
  requiresManualApplicationConfirmation,
  requiresTrustedSubmissionAttestation,
} from '@/lib/applicationSafety'
import type { Application } from '@/types/database'

interface ParsedRow {
  company_name: string
  job_title: string
  application_date: string
  application_source: string
  current_status: string
  expected_ctc: string
  location: string
  work_mode: string
  job_category: string
  employment_type: string
  next_action: string
  notes: string
  isDuplicate: boolean
}

function normalizeDate(val: unknown): string {
  const fallback = new Date().toISOString().split('T')[0]
  if (!val) return fallback
  if (typeof val === 'number') {
    const parsed = XLSX.SSF.parse_date_code(val)
    if (parsed) {
      const m = String(parsed.m).padStart(2, '0')
      const d = String(parsed.d).padStart(2, '0')
      return `${parsed.y}-${m}-${d}`
    }
  }
  const str = String(val).trim()
  const dt = new Date(str)
  if (!Number.isNaN(dt.getTime())) {
    return dt.toISOString().split('T')[0]
  }
  return fallback
}

export function ImportExportPage() {
  const { user } = useAuth()
  const [applications, setApplications] = React.useState<Application[]>([])
  const [loading, setLoading] = React.useState(true)
  const [parsedRows, setParsedRows] = React.useState<ParsedRow[]>([])
  const [skipDuplicates, setSkipDuplicates] = React.useState(true)
  const [importing, setImporting] = React.useState(false)

  React.useEffect(() => {
    if (!user) return
    setLoading(true)
    fetchApplications(user.id)
      .then(setApplications)
      .catch((err) =>
        toast.error(err instanceof Error ? err.message : 'Failed to load applications')
      )
      .finally(() => setLoading(false))
  }, [user])

  const exportApplications = (format: 'xlsx' | 'csv') => {
    const rows = applications.map((a) => ({
      'Company Name': a.company_name,
      'Job Role': a.job_title,
      'Applied Date': a.application_date,
      'Application Source': a.application_source,
      'Current Status': a.current_status,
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
    XLSX.writeFile(
      wb,
      `CareerTrack_Export_${new Date().toISOString().split('T')[0]}.${format}`,
      { bookType: format }
    )
    toast.success(`Exported ${rows.length} applications as ${format.toUpperCase()}`)
  }

  const downloadTemplate = () => {
    const sample = [
      {
        'Company Name': 'Example Corp',
        'Job Role': 'Software Development Engineer',
        'Applied Date': new Date().toISOString().split('T')[0],
        'Application Source': 'NextWave Genius Plan',
        'Current Status': 'Interested',
        'Expected CTC': '12 LPA',
        Location: 'Bengaluru',
        'Work Mode': 'Hybrid',
        'Job Category': 'SDE',
        'Employment Type': 'Full-Time',
        'Next Action': 'Follow up in 5 days',
        Notes: 'Applied via portal',
      },
    ]
    const ws = XLSX.utils.json_to_sheet(sample)
    const wb = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(wb, ws, 'Template')
    XLSX.writeFile(wb, 'CareerTrack_Import_Template.xlsx')
    toast.success('Template downloaded!')
  }

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    try {
      const buffer = await file.arrayBuffer()
      const wb = XLSX.read(buffer, { type: 'array' })
      const sheet = wb.Sheets[wb.SheetNames[0]]
      const raw = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet)

      if (raw.length === 0) {
        toast.error('The uploaded file has no data rows.')
        return
      }

      const existingSet = new Set(
        applications.map(
          (a) =>
            `${a.company_name.trim().toLowerCase()}::${a.job_title.trim().toLowerCase()}`
        )
      )

      const mapped: ParsedRow[] = raw
        .map((r) => {
          const company = String(
            r['Company Name'] ?? r['company_name'] ?? r['Company'] ?? ''
          ).trim()
          const role = String(
            r['Job Role'] ?? r['Job Title'] ?? r['job_title'] ?? r['Role'] ?? ''
          ).trim()
          if (!company || !role) return null
          const key = `${company.toLowerCase()}::${role.toLowerCase()}`
          return {
            company_name: company,
            job_title: role,
            application_date: normalizeDate(
              r['Applied Date'] ?? r['Application Date'] ?? r['application_date']
            ),
            application_source: String(
              r['Application Source'] ?? r['Source'] ?? 'Other'
            ).trim(),
            current_status: String(
              r['Current Status'] ?? r['Status'] ?? 'Interested'
            ).trim(),
            expected_ctc: String(r['Expected CTC'] ?? r['CTC'] ?? '').trim(),
            location: String(r['Location'] ?? '').trim(),
            work_mode: ['Remote', 'Hybrid', 'Onsite'].includes(
              String(r['Work Mode'] ?? '').trim()
            )
              ? String(r['Work Mode']).trim()
              : 'Onsite',
            job_category: String(r['Job Category'] ?? 'SDE').trim(),
            employment_type: ['Full-Time', 'Internship', 'Contract'].includes(
              String(r['Employment Type'] ?? '').trim()
            )
              ? String(r['Employment Type']).trim()
              : 'Full-Time',
            next_action: String(r['Next Action'] ?? '').trim(),
            notes: String(r['Notes'] ?? '').trim(),
            isDuplicate: existingSet.has(key),
          }
        })
        .filter((x): x is ParsedRow => x !== null)

      setParsedRows(mapped)
      toast.success(`Parsed ${mapped.length} valid rows from ${file.name}`)
    } catch {
      toast.error('Failed to parse file. Please upload a valid .xlsx or .csv file.')
    } finally {
      e.target.value = ''
    }
  }

  const handleImport = async () => {
    if (!user) return
    const toImport = skipDuplicates
      ? parsedRows.filter((r) => !r.isDuplicate)
      : parsedRows

    if (toImport.length === 0) {
      toast.error('No new rows to import.')
      return
    }
    if (toImport.some((row) => requiresTrustedSubmissionAttestation(row.current_status))) {
      toast.error(
        'System-verified submissions cannot be imported. Use Applied for a separately identified manual confirmation.',
      )
      return
    }
    if (
      toImport.some((row) => requiresManualApplicationConfirmation(row.current_status))
      && !window.confirm(
        'Imported Applied rows will be stored as manual, user-reported confirmations, not independently verified submissions. Continue?',
      )
    ) return

    setImporting(true)
    let count = 0
    try {
      for (const row of toImport) {
        await createApplication(user.id, {
          company_name: row.company_name,
          company_website: '',
          company_career_page: '',
          job_title: row.job_title,
          job_id: '',
          location: row.location,
          work_mode: row.work_mode,
          company_type: 'Product-Based',
          job_category: row.job_category,
          employment_type: row.employment_type,
          expected_ctc: row.expected_ctc,
          offered_ctc: '',
          eligibility_criteria: '',
          graduation_batch: '',
          required_skills: '',
          job_description: '',
          application_date: row.application_date,
          application_source: row.application_source,
          application_link: '',
          application_id: '',
          resume_version: '',
          current_status: row.current_status,
          recruiter_name: '',
          recruiter_email: '',
          contact_number: '',
          notes: row.notes,
          next_action: row.next_action,
        })
        count++
      }
      const refreshed = await fetchApplications(user.id)
      setApplications(refreshed)
      setParsedRows([])
      toast.success(`Successfully imported ${count} applications!`)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Import failed')
    } finally {
      setImporting(false)
    }
  }

  if (loading) return <LoadingSpinner label="Loading import/export tools..." />

  return (
    <div className="space-y-6 max-w-5xl">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
          Import / Export
        </h1>
        <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
          Migrate your existing Excel or CSV job tracker into CareerTrack or export backups anytime.
        </p>
      </div>

      <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
        {/* Export */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Download className="h-4 w-4 text-indigo-600 dark:text-indigo-400" />
              Export Applications ({applications.length})
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <p className="text-sm text-slate-500 dark:text-slate-400">
              Download all your tracked applications, recruiter contacts, CTC, and notes in Excel or CSV format.
            </p>
            <div className="flex flex-wrap gap-2">
              <Button onClick={() => exportApplications('xlsx')}>
                <FileSpreadsheet className="h-4 w-4" />
                Export Excel (.xlsx)
              </Button>
              <Button variant="outline" onClick={() => exportApplications('csv')}>
                <Download className="h-4 w-4" />
                Export CSV (.csv)
              </Button>
            </div>
          </CardContent>
        </Card>

        {/* Import */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Upload className="h-4 w-4 text-indigo-600 dark:text-indigo-400" />
              Import from Excel / CSV
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <p className="text-sm text-slate-500 dark:text-slate-400">
              Upload a <code className="font-mono">.xlsx</code>, <code className="font-mono">.xls</code>, or{' '}
              <code className="font-mono">.csv</code> file with columns like Company Name, Job Role, Applied Date, Source, and Status.
            </p>
            <div className="flex flex-wrap gap-2">
              <label>
                <input
                  type="file"
                  accept=".xlsx,.xls,.csv"
                  className="hidden"
                  onChange={handleFileUpload}
                />
                <span className="inline-flex h-10 cursor-pointer items-center gap-2 rounded-lg bg-indigo-600 px-4 text-sm font-medium text-white hover:bg-indigo-700">
                  <Upload className="h-4 w-4" />
                  Select File to Import
                </span>
              </label>
              <Button variant="outline" onClick={downloadTemplate}>
                Download Template
              </Button>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Preview Table */}
      {parsedRows.length > 0 && (
        <Card className="overflow-hidden">
          <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3">
            <div>
              <CardTitle>Import Preview ({parsedRows.length} rows)</CardTitle>
              <p className="text-xs text-slate-500 mt-1">
                {parsedRows.filter((r) => r.isDuplicate).length} potential duplicates detected.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={skipDuplicates}
                  onChange={(e) => setSkipDuplicates(e.target.checked)}
                  className="rounded border-slate-300 text-indigo-600"
                />
                Skip duplicates
              </label>
              <Button variant="outline" size="sm" onClick={() => setParsedRows([])}>
                Clear
              </Button>
              <Button size="sm" disabled={importing} onClick={handleImport}>
                {importing ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Importing...
                  </>
                ) : (
                  <>
                    <CheckCircle2 className="h-4 w-4" />
                    Confirm Import
                  </>
                )}
              </Button>
            </div>
          </CardHeader>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="border-y border-slate-200 bg-slate-50 dark:border-slate-800 dark:bg-slate-900">
                  <th className="px-4 py-2.5">Company</th>
                  <th className="px-4 py-2.5">Role</th>
                  <th className="px-4 py-2.5">Date</th>
                  <th className="px-4 py-2.5">Source</th>
                  <th className="px-4 py-2.5">Status</th>
                  <th className="px-4 py-2.5">Duplicate?</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {parsedRows.map((row, idx) => (
                  <tr key={idx}>
                    <td className="px-4 py-2.5 font-medium">{row.company_name}</td>
                    <td className="px-4 py-2.5">{row.job_title}</td>
                    <td className="px-4 py-2.5">{row.application_date}</td>
                    <td className="px-4 py-2.5">{row.application_source}</td>
                    <td className="px-4 py-2.5">
                      <StatusBadge status={row.current_status} />
                    </td>
                    <td className="px-4 py-2.5">
                      {row.isDuplicate ? (
                        <span className="text-amber-600 font-semibold">Duplicate</span>
                      ) : (
                        <span className="text-emerald-600">New</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}
    </div>
  )
}
