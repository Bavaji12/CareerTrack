-- CareerTrack - Personal Job Application Manager
-- Complete PostgreSQL Schema, Indexes, Triggers, RLS Policies, and Storage Setup
-- Run this script in your Supabase Project SQL Editor.

-- Enable pgcrypto / uuid extension
create extension if not exists "pgcrypto";

-- ============================================================================
-- 1. HELPER FUNCTIONS
-- ============================================================================

create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- ============================================================================
-- 2. TABLES
-- ============================================================================

-- 2.1 profiles
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  full_name text not null default '',
  email text not null default '',
  phone text default '',
  college text default '',
  graduation_batch text default '2027',
  target_role text default 'Software Development Engineer',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 2.2 applications
create table if not exists public.applications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,

  -- Company Details
  company_name text not null,
  company_website text default '',
  company_career_page text default '',
  job_title text not null,
  job_id text default '',
  location text default '',
  work_mode text default 'Onsite' check (work_mode in ('Remote', 'Hybrid', 'Onsite', '')),
  company_type text default 'Product-Based' check (company_type in ('Startup', 'MNC', 'Product-Based', 'Service-Based', '')),

  -- Job Details
  job_category text default 'SDE',
  employment_type text default 'Full-Time' check (employment_type in ('Full-Time', 'Internship', 'Contract', '')),
  expected_ctc text default '',
  offered_ctc text default '',
  eligibility_criteria text default '',
  graduation_batch text default '2027',
  required_skills text default '',
  job_description text default '',

  -- Application Details
  application_date date not null default current_date,
  application_source text default 'Company Website',
  application_link text default '',
  application_id text default '',
  resume_version text default '',
  current_status text not null default 'Applied',
  recruiter_name text default '',
  recruiter_email text default '',
  contact_number text default '',
  notes text default '',
  next_action text default '',

  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 2.3 application_status_history
create table if not exists public.application_status_history (
  id uuid primary key default gen_random_uuid(),
  application_id uuid not null references public.applications(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  previous_status text,
  new_status text not null,
  note text default '',
  changed_at timestamptz not null default now()
);

-- 2.4 interviews
create table if not exists public.interviews (
  id uuid primary key default gen_random_uuid(),
  application_id uuid not null references public.applications(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  company_name text not null,
  job_role text not null,
  interview_round text not null,
  interview_date date not null default current_date,
  interview_time text default '',
  interview_mode text default 'Online' check (interview_mode in ('Online', 'Offline', 'Phone', '')),
  interview_platform text default '',
  interviewer_name text default '',
  interview_result text default 'Pending' check (interview_result in ('Pending', 'Cleared', 'Rejected', 'On Hold', 'Rescheduled', '')),
  questions_asked text default '',
  technical_topics text default '',
  performance_notes text default '',
  feedback text default '',
  next_interview_date date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 2.5 assessments
create table if not exists public.assessments (
  id uuid primary key default gen_random_uuid(),
  application_id uuid references public.applications(id) on delete set null,
  user_id uuid not null references auth.users(id) on delete cascade,
  assessment_name text not null,
  company_name text not null,
  assessment_date date not null default current_date,
  assessment_platform text default '',
  assessment_link text default '',
  duration text default '',
  topics_covered text default '',
  score numeric,
  total_marks numeric,
  result text default 'Pending' check (result in ('Pending', 'Completed', 'Cleared', 'Rejected', 'Expired', '')),
  notes text default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 2.6 reminders
create table if not exists public.reminders (
  id uuid primary key default gen_random_uuid(),
  application_id uuid references public.applications(id) on delete set null,
  user_id uuid not null references auth.users(id) on delete cascade,
  title text not null,
  category text not null default 'Custom Task' check (category in ('Assessment Deadline', 'Interview Date', 'Recruiter Follow-up', 'Application Follow-up', 'Custom Task')),
  priority text not null default 'Medium' check (priority in ('Low', 'Medium', 'High', 'Urgent')),
  due_date date not null default current_date,
  due_time text default '',
  notes text default '',
  is_completed boolean not null default false,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 2.7 documents
create table if not exists public.documents (
  id uuid primary key default gen_random_uuid(),
  application_id uuid references public.applications(id) on delete set null,
  user_id uuid not null references auth.users(id) on delete cascade,
  file_name text not null,
  file_type text default '',
  document_category text not null default 'Other' check (document_category in ('Resume', 'Job Description', 'Assessment Document', 'Interview Notes', 'Offer Letter', 'Other')),
  storage_path text not null,
  file_size bigint default 0,
  notes text default '',
  created_at timestamptz not null default now()
);

-- ============================================================================
-- 3. INDEXES
-- ============================================================================

create index if not exists idx_applications_user_id on public.applications(user_id);
create index if not exists idx_applications_status on public.applications(user_id, current_status);
create index if not exists idx_applications_date on public.applications(user_id, application_date desc);
create index if not exists idx_applications_company on public.applications(user_id, company_name);

create index if not exists idx_status_history_app on public.application_status_history(application_id, changed_at desc);
create index if not exists idx_status_history_user on public.application_status_history(user_id);

create index if not exists idx_interviews_user on public.interviews(user_id, interview_date desc);
create index if not exists idx_interviews_app on public.interviews(application_id);

create index if not exists idx_assessments_user on public.assessments(user_id, assessment_date desc);
create index if not exists idx_assessments_app on public.assessments(application_id);

create index if not exists idx_reminders_user on public.reminders(user_id, due_date asc);
create index if not exists idx_reminders_app on public.reminders(application_id);

create index if not exists idx_documents_user on public.documents(user_id, created_at desc);
create index if not exists idx_documents_app on public.documents(application_id);

-- ============================================================================
-- 4. TRIGGERS
-- ============================================================================

drop trigger if exists trg_profiles_updated_at on public.profiles;
create trigger trg_profiles_updated_at before update on public.profiles
  for each row execute function public.set_updated_at();

drop trigger if exists trg_applications_updated_at on public.applications;
create trigger trg_applications_updated_at before update on public.applications
  for each row execute function public.set_updated_at();

drop trigger if exists trg_interviews_updated_at on public.interviews;
create trigger trg_interviews_updated_at before update on public.interviews
  for each row execute function public.set_updated_at();

drop trigger if exists trg_assessments_updated_at on public.assessments;
create trigger trg_assessments_updated_at before update on public.assessments
  for each row execute function public.set_updated_at();

drop trigger if exists trg_reminders_updated_at on public.reminders;
create trigger trg_reminders_updated_at before update on public.reminders
  for each row execute function public.set_updated_at();

-- Auto-create profile on user signup
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer set search_path = pg_catalog, pg_temp
as $$
begin
  insert into public.profiles (id, full_name, email)
  values (
    new.id,
    coalesce(new.raw_user_meta_data->>'full_name', ''),
    coalesce(new.email, '')
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute procedure public.handle_new_user();

-- Allow authenticated users to delete their own account safely
create or replace function public.delete_own_account()
returns void
language plpgsql
security definer set search_path = pg_catalog, pg_temp
as $$
begin
  if auth.uid() is null then
    raise exception 'Not authenticated';
  end if;
  delete from auth.users where id = auth.uid();
end;
$$;

revoke all on function public.delete_own_account() from public;
grant execute on function public.delete_own_account() to authenticated;

-- ============================================================================
-- 5. ROW LEVEL SECURITY (RLS)
-- ============================================================================

alter table public.profiles enable row level security;
alter table public.applications enable row level security;
alter table public.application_status_history enable row level security;
alter table public.interviews enable row level security;
alter table public.assessments enable row level security;
alter table public.reminders enable row level security;
alter table public.documents enable row level security;

-- Profiles policies
create policy "Users can view own profile" on public.profiles
  for select using (auth.uid() = id);
create policy "Users can insert own profile" on public.profiles
  for insert with check (auth.uid() = id);
create policy "Users can update own profile" on public.profiles
  for update using (auth.uid() = id) with check (auth.uid() = id);
create policy "Users can delete own profile" on public.profiles
  for delete using (auth.uid() = id);

-- Applications policies
create policy "Users can view own applications" on public.applications
  for select using (auth.uid() = user_id);
create policy "Users can insert own applications" on public.applications
  for insert with check (auth.uid() = user_id);
create policy "Users can update own applications" on public.applications
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "Users can delete own applications" on public.applications
  for delete using (auth.uid() = user_id);

-- Status history policies
create policy "Users can view own status history" on public.application_status_history
  for select using (auth.uid() = user_id);
create policy "Users can insert own status history" on public.application_status_history
  for insert with check (auth.uid() = user_id);
-- Note: History is immutable (no update/delete by user unless cascading from application delete)

-- Interviews policies
create policy "Users can view own interviews" on public.interviews
  for select using (auth.uid() = user_id);
create policy "Users can insert own interviews" on public.interviews
  for insert with check (auth.uid() = user_id);
create policy "Users can update own interviews" on public.interviews
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "Users can delete own interviews" on public.interviews
  for delete using (auth.uid() = user_id);

-- Assessments policies
create policy "Users can view own assessments" on public.assessments
  for select using (auth.uid() = user_id);
create policy "Users can insert own assessments" on public.assessments
  for insert with check (auth.uid() = user_id);
create policy "Users can update own assessments" on public.assessments
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "Users can delete own assessments" on public.assessments
  for delete using (auth.uid() = user_id);

-- Reminders policies
create policy "Users can view own reminders" on public.reminders
  for select using (auth.uid() = user_id);
create policy "Users can insert own reminders" on public.reminders
  for insert with check (auth.uid() = user_id);
create policy "Users can update own reminders" on public.reminders
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "Users can delete own reminders" on public.reminders
  for delete using (auth.uid() = user_id);

-- Documents policies
create policy "Users can view own documents" on public.documents
  for select using (auth.uid() = user_id);
create policy "Users can insert own documents" on public.documents
  for insert with check (auth.uid() = user_id);
create policy "Users can update own documents" on public.documents
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "Users can delete own documents" on public.documents
  for delete using (auth.uid() = user_id);

-- ============================================================================
-- 6. SUPABASE STORAGE BUCKET & POLICIES
-- ============================================================================

insert into storage.buckets (id, name, public)
values ('careertrack-documents', 'careertrack-documents', false)
on conflict (id) do nothing;

create policy "Users can upload own documents"
on storage.objects for insert
to authenticated
with check (
  bucket_id = 'careertrack-documents'
  and (storage.foldername(name))[1] = auth.uid()::text
);

create policy "Users can view own documents"
on storage.objects for select
to authenticated
using (
  bucket_id = 'careertrack-documents'
  and (storage.foldername(name))[1] = auth.uid()::text
);

create policy "Users can delete own documents"
on storage.objects for delete
to authenticated
using (
  bucket_id = 'careertrack-documents'
  and (storage.foldername(name))[1] = auth.uid()::text
);
