export const APPLICATION_STATUSES = [
  'Interested',
  'Applied',
  'Application Submitted',
  'Resume Shortlisted',
  'Assessment Received',
  'Assessment Scheduled',
  'Assessment Completed',
  'Assessment Cleared',
  'Assessment Rejected',
  'Interview Scheduled',
  'Technical Round 1',
  'Technical Round 2',
  'Technical Round 3',
  'Managerial Round',
  'HR Round',
  'Final Interview',
  'Offer Received',
  'Selected / Hired',
  'Rejected',
  'On Hold',
  'Waiting for Response',
  'Withdrawn',
  'Position Closed',
] as const

export type ApplicationStatus = (typeof APPLICATION_STATUSES)[number]

export const APPLICATION_SOURCES = [
  'NextWave Genius Plan',
  'LinkedIn',
  'Naukri',
  'Company Website',
  'Referral',
  'Internshala',
  'Offline Placement Drive',
  'Other',
] as const

export type ApplicationSource = (typeof APPLICATION_SOURCES)[number]

export const WORK_MODES = ['Remote', 'Hybrid', 'Onsite'] as const
export type WorkMode = (typeof WORK_MODES)[number]

export const COMPANY_TYPES = ['Startup', 'MNC', 'Product-Based', 'Service-Based'] as const
export type CompanyType = (typeof COMPANY_TYPES)[number]

export const JOB_CATEGORIES = [
  'SDE',
  'Full Stack',
  'Backend',
  'Frontend',
  'AI Engineer',
  'GenAI',
  'Data Analyst',
  'Testing',
  'QA',
  'Support',
  'Other',
] as const
export type JobCategory = (typeof JOB_CATEGORIES)[number]

export const EMPLOYMENT_TYPES = ['Full-Time', 'Internship', 'Contract'] as const
export type EmploymentType = (typeof EMPLOYMENT_TYPES)[number]

export const INTERVIEW_MODES = ['Online', 'Offline', 'Phone'] as const
export const INTERVIEW_RESULTS = ['Pending', 'Cleared', 'Rejected', 'On Hold', 'Rescheduled'] as const
export const ASSESSMENT_RESULTS = ['Pending', 'Completed', 'Cleared', 'Rejected', 'Expired'] as const
export const REMINDER_CATEGORIES = [
  'Assessment Deadline',
  'Interview Date',
  'Recruiter Follow-up',
  'Application Follow-up',
  'Custom Task',
] as const
export const REMINDER_PRIORITIES = ['Low', 'Medium', 'High', 'Urgent'] as const
export const DOCUMENT_CATEGORIES = [
  'Resume',
  'Job Description',
  'Assessment Document',
  'Interview Notes',
  'Offer Letter',
  'Other',
] as const

export interface Profile {
  id: string
  full_name: string
  email: string
  phone: string
  college: string
  graduation_batch: string
  target_role: string
  headline?: string
  location?: string
  linkedin_url?: string
  github_url?: string
  portfolio_url?: string
  match_threshold?: number
  created_at: string
  updated_at: string
}

export interface ResumeVersion {
  id: string
  user_id: string
  name: string
  kind: 'Original' | 'Master' | 'Tailored'
  file_name: string
  file_type: string
  file_size: number
  storage_path: string
  extracted_text: string
  parsed_profile: Record<string, unknown>
  is_master: boolean
  created_at: string
  updated_at: string
}

export interface DiscoveredJob {
  id: string
  user_id: string
  external_job_id: string
  title: string
  company: string
  location: string
  work_mode: string
  job_type: string
  salary: string
  experience: string
  required_skills: string[]
  preferred_skills: string[]
  description: string
  deadline: string | null
  application_url: string
  source_platform: string
  canonical_url?: string | null
  discovered_at: string
  saved: boolean
  created_at: string
  updated_at: string
}

export interface JobMatchResult {
  id: string
  user_id: string
  job_id: string
  score: number
  matching_skills: string[]
  missing_skills: string[]
  eligibility_status: string
  reasons: string[]
  preparation_topics: string[]
  transparent_breakdown: Record<string, unknown>
  created_at: string
  updated_at: string
}

export interface JobPreference {
  id: string
  user_id: string
  preferred_locations: string[]
  preferred_categories: string[]
  preferred_companies: string[]
  job_titles: string[]
  preferred_skills: string[]
  employment_types: string[]
  work_modes: string[]
  graduation_year: string
  experience_level: string
  daily_application_limit: number
  salary_expectation: string
  match_threshold: number
  schedule: 'Daily' | 'Twice daily' | 'Weekly' | 'Manual campaign'
  search_frequency: 'Daily' | 'Twice daily' | 'Weekly' | 'Manual campaign'
  enabled: boolean
  created_at: string
  updated_at: string
}

export interface AutomationSetting {
  id: string
  user_id: string
  mode: 'automatic' | 'review' | 'manual'
  enabled: boolean
  default_resume_id: string | null
  min_match_threshold: number
  created_at: string
  updated_at: string
}

export interface AutomationRun {
  id: string
  user_id: string
  status: string
  jobs_discovered: number
  jobs_matched: number
  jobs_attempted: number
  error: string
  started_at: string
  completed_at: string | null
}

export interface AgentCampaign {
  id: string
  user_id: string
  status: string
  current_agent: string
  total_jobs: number
  jobs_analyzed: number
  jobs_eligible: number
  applications_prepared: number
  applications_submitted: number
  applications_awaiting_user: number
  applications_failed: number
  daily_application_limit: number
  configuration: Record<string, unknown>
  error: string
  started_at: string
  paused_at: string | null
  completed_at: string | null
  created_at: string
  updated_at: string
}

export interface AgentExecutionLog {
  id: string
  campaign_id: string
  user_id: string
  task_id: string | null
  agent_name: string
  platform: string
  event: string
  status: string
  detail: string
  created_at: string
}

export interface ConnectedAccount {
  id: string
  user_id: string
  provider: string
  account_identifier: string
  connection_method: string
  connection_status: string
  integration_available: boolean
  last_synced_at: string | null
  health_message: string
  error_status: string
  authorized_scopes: string[]
  created_at: string
  updated_at: string
}

export interface Application {
  id: string
  user_id: string
  company_name: string
  company_website: string
  company_career_page: string
  job_title: string
  job_id: string
  location: string
  work_mode: string
  company_type: string
  job_category: string
  employment_type: string
  expected_ctc: string
  offered_ctc: string
  eligibility_criteria: string
  graduation_batch: string
  required_skills: string
  job_description: string
  application_date: string
  application_source: string
  application_link: string
  application_id: string
  resume_version: string
  current_status: string
  recruiter_name: string
  recruiter_email: string
  contact_number: string
  notes: string
  next_action: string
  created_at: string
  updated_at: string
}

export interface StatusHistoryEntry {
  id: string
  application_id: string
  user_id: string
  previous_status: string | null
  new_status: string
  note: string
  changed_at: string
}

export interface Interview {
  id: string
  application_id: string
  user_id: string
  company_name: string
  job_role: string
  interview_round: string
  interview_date: string
  interview_time: string
  interview_mode: string
  interview_platform: string
  interviewer_name: string
  interview_result: string
  questions_asked: string
  technical_topics: string
  performance_notes: string
  feedback: string
  next_interview_date: string | null
  created_at: string
  updated_at: string
}

export interface Assessment {
  id: string
  application_id: string | null
  user_id: string
  assessment_name: string
  company_name: string
  assessment_date: string
  assessment_platform: string
  assessment_link: string
  duration: string
  topics_covered: string
  score: number | null
  total_marks: number | null
  result: string
  notes: string
  created_at: string
  updated_at: string
}

export interface Reminder {
  id: string
  application_id: string | null
  user_id: string
  title: string
  category: string
  priority: string
  due_date: string
  due_time: string
  notes: string
  is_completed: boolean
  completed_at: string | null
  created_at: string
  updated_at: string
}

export interface DocumentRecord {
  id: string
  application_id: string | null
  user_id: string
  file_name: string
  file_type: string
  document_category: string
  storage_path: string
  file_size: number
  notes: string
  created_at: string
}

export const STATUS_COLORS: Record<string, string> = {
  Interested: 'bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700',
  Applied: 'bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-950/60 dark:text-blue-300 dark:border-blue-800',
  'Application Submitted': 'bg-sky-50 text-sky-700 border-sky-200 dark:bg-sky-950/60 dark:text-sky-300 dark:border-sky-800',
  'Resume Shortlisted': 'bg-cyan-50 text-cyan-700 border-cyan-200 dark:bg-cyan-950/60 dark:text-cyan-300 dark:border-cyan-800',
  'Assessment Received': 'bg-violet-50 text-violet-700 border-violet-200 dark:bg-violet-950/60 dark:text-violet-300 dark:border-violet-800',
  'Assessment Scheduled': 'bg-purple-50 text-purple-700 border-purple-200 dark:bg-purple-950/60 dark:text-purple-300 dark:border-purple-800',
  'Assessment Completed': 'bg-indigo-50 text-indigo-700 border-indigo-200 dark:bg-indigo-950/60 dark:text-indigo-300 dark:border-indigo-800',
  'Assessment Cleared': 'bg-teal-50 text-teal-700 border-teal-200 dark:bg-teal-950/60 dark:text-teal-300 dark:border-teal-800',
  'Assessment Rejected': 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/60 dark:text-rose-300 dark:border-rose-800',
  'Interview Scheduled': 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800',
  'Technical Round 1': 'bg-orange-50 text-orange-700 border-orange-200 dark:bg-orange-950/60 dark:text-orange-300 dark:border-orange-800',
  'Technical Round 2': 'bg-orange-100 text-orange-800 border-orange-300 dark:bg-orange-950/80 dark:text-orange-200 dark:border-orange-700',
  'Technical Round 3': 'bg-amber-100 text-amber-800 border-amber-300 dark:bg-amber-950/80 dark:text-amber-200 dark:border-amber-700',
  'Managerial Round': 'bg-fuchsia-50 text-fuchsia-700 border-fuchsia-200 dark:bg-fuchsia-950/60 dark:text-fuchsia-300 dark:border-fuchsia-800',
  'HR Round': 'bg-pink-50 text-pink-700 border-pink-200 dark:bg-pink-950/60 dark:text-pink-300 dark:border-pink-800',
  'Final Interview': 'bg-yellow-50 text-yellow-800 border-yellow-300 dark:bg-yellow-950/60 dark:text-yellow-300 dark:border-yellow-700',
  'Offer Received': 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800',
  'Selected / Hired': 'bg-green-100 text-green-800 border-green-300 dark:bg-green-950/80 dark:text-green-300 dark:border-green-700',
  Rejected: 'bg-red-50 text-red-700 border-red-200 dark:bg-red-950/60 dark:text-red-300 dark:border-red-800',
  'On Hold': 'bg-stone-100 text-stone-700 border-stone-200 dark:bg-stone-800 dark:text-stone-300 dark:border-stone-700',
  'Waiting for Response': 'bg-yellow-50/70 text-yellow-700 border-yellow-200 dark:bg-yellow-950/40 dark:text-yellow-300 dark:border-yellow-800',
  Withdrawn: 'bg-zinc-100 text-zinc-600 border-zinc-200 dark:bg-zinc-800 dark:text-zinc-400 dark:border-zinc-700',
  'Position Closed': 'bg-neutral-100 text-neutral-600 border-neutral-200 dark:bg-neutral-800 dark:text-neutral-400 dark:border-neutral-700',
}
