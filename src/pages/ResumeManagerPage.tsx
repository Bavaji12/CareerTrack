import * as React from 'react'
import { Download, FileText, Loader2, Save, Trash2, Upload } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/Button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/Card'
import { Input, Label } from '@/components/ui/FormControls'
import { EmptyState, LoadingSpinner } from '@/components/ui/Feedback'
import { useAuth } from '@/contexts/AuthContext'
import { supabase } from '@/lib/supabase'
import { getErrorMessage } from '@/lib/utils'
import type { ResumeVersion } from '@/types/database'
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'

const SKILL_NAMES = [
  'JavaScript','TypeScript','React','Next.js','Node.js','Python','Java','C++','C','Go','Rust',
  'HTML','CSS','Tailwind CSS','SQL','PostgreSQL','MySQL','MongoDB','Redis','Docker','Kubernetes',
  'AWS','Azure','GCP','Git','GitHub','Linux','Django','Spring Boot','FastAPI','TensorFlow','PyTorch',
]

function extractEmails(text: string) {
  return [...new Set(text.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi) || [])]
}

function extractPhones(text: string) {
  return [...new Set(text.match(/(?:\+?\d[\d\s().-]{8,}\d)/g) || [])]
}

function extractUrls(text: string) {
  return [...new Set(text.match(/https?:\/\/[^\s)]+/gi) || [])]
}

function parseLocally(text: string) {
  const normalized = text.replace(/\r/g, '')
  const lines = normalized.split('\n').map((line) => line.trim()).filter(Boolean)
  const urls = extractUrls(normalized)
  const skills = SKILL_NAMES.filter((skill) => new RegExp(`\\b${skill.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(normalized))
  return {
    full_name: lines[0]?.slice(0, 100) || '',
    email: extractEmails(normalized)[0] || '',
    phone: extractPhones(normalized)[0]?.trim() || '',
    headline: '',
    location: '',
    linkedin_url: urls.find((url) => url.includes('linkedin')) || '',
    github_url: urls.find((url) => url.includes('github')) || '',
    portfolio_url: urls.find((url) => !url.includes('linkedin') && !url.includes('github')) || '',
    education: [],
    skills,
    coding_profiles: [],
    projects: [],
    experiences: [],
    certifications: [],
  }
}

export function ResumeManagerPage() {
  const { user } = useAuth()
  const [loading, setLoading] = React.useState(true)
  const [uploading, setUploading] = React.useState(false)
  const [resumes, setResumes] = React.useState<ResumeVersion[]>([])
  const [selectedText, setSelectedText] = React.useState('')
  const [selectedResumeId, setSelectedResumeId] = React.useState('')
  const [parsed, setParsed] = React.useState<Record<string, unknown>>({})

  const load = React.useCallback(async () => {
    if (!user) return
    setLoading(true)
    const { data, error } = await supabase
      .from('resume_versions')
      .select('*')
      .eq('user_id', user.id)
      .order('created_at', { ascending: false })
    if (error) toast.error(getErrorMessage(error))
    setResumes((data || []) as ResumeVersion[])
    setLoading(false)
  }, [user])

  React.useEffect(() => { void load() }, [load])

  const extractText = async (file: File) => {
    if (file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf')) {
      const pdfjs = await import('pdfjs-dist')
      pdfjs.GlobalWorkerOptions.workerSrc = pdfWorkerUrl
      const buffer = await file.arrayBuffer()
      const pdf = await pdfjs.getDocument({ data: buffer }).promise
      const parts: string[] = []
      for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
        const page = await pdf.getPage(pageNumber)
        const content = await page.getTextContent()
        parts.push(content.items.map((item) => ('str' in item ? item.str : '')).join(' '))
      }
      return parts.join('\n')
    }

    if (
      file.type === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
      || file.name.toLowerCase().endsWith('.docx')
    ) {
      const mammoth = await import('mammoth')
      const result = await mammoth.extractRawText({ arrayBuffer: await file.arrayBuffer() })
      return result.value
    }

    throw new Error('Only PDF and DOCX resume files are supported.')
  }

  const handleUpload = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file || !user) return
    if (file.size > 10 * 1024 * 1024) {
      toast.error('Resume files must be 10 MB or smaller.')
      return
    }

    setUploading(true)
    try {
      const text = await extractText(file)
      const analysis = parseLocally(text)
      setSelectedText(text)
      setParsed(analysis)

      const cleanName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_')
      const path = `${user.id}/${Date.now()}_${cleanName}`
      const { error: uploadError } = await supabase.storage
        .from('careertrack-resumes')
        .upload(path, file, { upsert: false })
      if (uploadError) throw uploadError

      const { data: insertedResume, error: insertError } = await supabase.from('resume_versions').insert({
        user_id: user.id,
        name: file.name.replace(/\.[^.]+$/, ''),
        kind: 'Original',
        file_name: file.name,
        file_type: file.type || 'application/octet-stream',
        file_size: file.size,
        storage_path: path,
        extracted_text: text,
        parsed_profile: analysis,
        is_master: false,
      }).select('id').single()
      if (insertError) throw insertError
      setSelectedResumeId(insertedResume.id)

      toast.success('Resume uploaded and parsed locally. Review the extracted details before saving.')
      await load()
    } catch (error) {
      toast.error(getErrorMessage(error, 'Unable to upload or parse this resume'))
    } finally {
      setUploading(false)
    }
  }

  const saveMasterProfile = async () => {
    if (!user) return
    if (!selectedResumeId) {
      toast.error('Upload and review a resume before saving it as your master profile.')
      return
    }
    try {
      const fullName = String(parsed.full_name || '')
      const phone = String(parsed.phone || '')
      const currentMasterId = resumes.find((resume) => resume.is_master)?.id || null
      const { data: automationSettings, error: settingsError } = await supabase.from('automation_settings')
        .select('default_resume_id')
        .eq('user_id', user.id)
        .maybeSingle()
      if (settingsError) throw settingsError
      if (!automationSettings?.default_resume_id || automationSettings.default_resume_id === currentMasterId) {
        const { error: defaultResumeError } = await supabase.from('automation_settings')
          .update({ default_resume_id: selectedResumeId })
          .eq('user_id', user.id)
        if (defaultResumeError) throw defaultResumeError
      }

      const { error } = await supabase.from('profiles').upsert({
        id: user.id,
        email: user.email || '',
        full_name: fullName,
        phone,
        headline: String(parsed.headline || ''),
        location: String(parsed.location || ''),
        linkedin_url: String(parsed.linkedin_url || ''),
        github_url: String(parsed.github_url || ''),
        portfolio_url: String(parsed.portfolio_url || ''),
      })
      if (error) throw error

      const skills = parsed.skills as string[] || []
      if (skills.length) {
        const { error: skillsError } = await supabase.from('user_skills').upsert(
          skills.map((name) => ({ user_id: user.id, category: 'Technical', name, source: 'resume' })),
          { onConflict: 'user_id,category,name' }
        )
        if (skillsError) throw skillsError
      }

      const { error: resumeError } = await supabase.from('resume_versions')
        .update({ is_master: false })
        .eq('user_id', user.id)
      if (resumeError) throw resumeError
      const { error: masterError } = await supabase.from('resume_versions')
        .update({ is_master: true })
        .eq('id', selectedResumeId)
        .eq('user_id', user.id)
      if (masterError) throw masterError

      toast.success('Reviewed profile information saved as your master profile.')
      await load()
    } catch (error) {
      toast.error(getErrorMessage(error))
    }
  }

  const downloadResume = async (resume: ResumeVersion) => {
    const { data, error } = await supabase.storage
      .from('careertrack-resumes')
      .createSignedUrl(resume.storage_path, 300)
    if (error) toast.error(getErrorMessage(error))
    else if (data?.signedUrl) window.open(data.signedUrl, '_blank', 'noopener,noreferrer')
  }

  const deleteResume = async (resume: ResumeVersion) => {
    const { error: storageError } = await supabase.storage.from('careertrack-resumes').remove([resume.storage_path])
    if (storageError) {
      toast.error(getErrorMessage(storageError))
      return
    }
    if (selectedResumeId === resume.id) {
      setSelectedResumeId('')
      setSelectedText('')
      setParsed({})
    }
    const { error } = await supabase.from('resume_versions').delete().eq('id', resume.id).eq('user_id', user?.id)
    if (error) toast.error(getErrorMessage(error))
    else {
      toast.success('Resume deleted')
      await load()
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">Resume Manager</h1>
        <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
          Upload verified resumes, review extracted fields, and maintain a master profile.
        </p>
      </div>

      <Card>
        <CardHeader><CardTitle className="flex items-center gap-2"><Upload className="h-4 w-4" />Upload resume</CardTitle></CardHeader>
        <CardContent>
          <label className="flex min-h-32 cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed border-slate-300 p-6 text-center hover:border-indigo-400 dark:border-slate-700">
            {uploading ? <Loader2 className="h-8 w-8 animate-spin text-indigo-600" /> : <FileText className="h-8 w-8 text-slate-400" />}
            <span className="mt-3 text-sm font-medium text-slate-700 dark:text-slate-200">
              {uploading ? 'Uploading and extracting text...' : 'Choose PDF or DOCX (maximum 10 MB)'}
            </span>
            <input type="file" accept=".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document" className="hidden" onChange={handleUpload} disabled={uploading} />
          </label>
        </CardContent>
      </Card>

      {Object.keys(parsed).length > 0 && (
        <Card>
          <CardHeader><CardTitle>Review extracted information</CardTitle></CardHeader>
          <CardContent className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              {['full_name','email','phone','headline','location','linkedin_url','github_url','portfolio_url'].map((field) => (
                <div key={field}>
                  <Label htmlFor={field}>{field.replaceAll('_', ' ')}</Label>
                  <Input id={field} value={String(parsed[field] || '')} onChange={(event) => setParsed((current) => ({ ...current, [field]: event.target.value }))} />
                </div>
              ))}
            </div>
            <div>
              <Label>Extracted technical skills</Label>
              <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">
                {(parsed.skills as string[] || []).join(', ') || 'No supported technical skills detected'}
              </p>
            </div>
            <details>
              <summary className="cursor-pointer text-sm font-medium text-indigo-600">View extracted resume text</summary>
              <pre className="mt-3 max-h-64 overflow-auto whitespace-pre-wrap rounded-lg bg-slate-950 p-4 text-xs text-slate-200">{selectedText}</pre>
            </details>
            <Button type="button" onClick={saveMasterProfile}><Save className="h-4 w-4" />Save reviewed master profile</Button>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader><CardTitle>Resume versions</CardTitle></CardHeader>
        <CardContent>
          {loading ? <LoadingSpinner /> : resumes.length === 0 ? (
            <EmptyState icon={FileText} title="No resumes uploaded" description="Upload your first PDF or DOCX resume." />
          ) : (
            <div className="space-y-3">
              {resumes.map((resume) => (
                <div key={resume.id} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 p-4 dark:border-slate-800">
                  <div>
                    <p className="font-medium text-slate-900 dark:text-white">{resume.name}</p>
                    <p className="text-xs text-slate-500">{resume.kind} · {(resume.file_size / 1024 / 1024).toFixed(2)} MB</p>
                  </div>
                  <div className="flex gap-2">
                    <Button variant="outline" size="sm" onClick={() => downloadResume(resume)}><Download className="h-4 w-4" />Download</Button>
                    <Button variant="outline" size="sm" onClick={() => deleteResume(resume)}><Trash2 className="h-4 w-4 text-red-600" /></Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
