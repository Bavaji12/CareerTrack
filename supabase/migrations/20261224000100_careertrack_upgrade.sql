-- CareerTrack upgrade migration
-- Additive only: existing tables and records are preserved.

alter table public.profiles
  add column if not exists headline text not null default '',
  add column if not exists location text not null default '',
  add column if not exists linkedin_url text not null default '',
  add column if not exists github_url text not null default '',
  add column if not exists portfolio_url text not null default '',
  add column if not exists match_threshold integer not null default 75
    constraint profiles_match_threshold_range check (match_threshold between 0 and 100);

create table if not exists public.resume_versions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  kind text not null default 'Original'
    check (kind in ('Original', 'Master', 'Tailored')),
  file_name text not null,
  file_type text not null,
  file_size bigint not null default 0,
  storage_path text not null,
  extracted_text text not null default '',
  parsed_profile jsonb not null default '{}'::jsonb,
  is_master boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.user_skills (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  category text not null,
  name text not null,
  source text not null default 'manual',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(user_id, category, name)
);

create table if not exists public.user_education (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  institution text not null,
  degree text not null default '',
  specialization text not null default '',
  start_year text not null default '',
  graduation_year text not null default '',
  cgpa text not null default '',
  percentage text not null default '',
  achievements text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.user_projects (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  description text not null default '',
  technologies text[] not null default '{}',
  github_url text not null default '',
  demo_url text not null default '',
  category text not null default '',
  responsibilities text not null default '',
  key_features text not null default '',
  duration text not null default '',
  contributions text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.user_experiences (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  company text not null,
  job_title text not null default '',
  employment_type text not null default '',
  start_date text not null default '',
  end_date text not null default '',
  description text not null default '',
  responsibilities text not null default '',
  technologies text[] not null default '{}',
  achievements text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.user_certifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  issuing_organization text not null default '',
  issue_date text not null default '',
  credential_id text not null default '',
  credential_url text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.coding_profiles (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  platform text not null,
  profile_url text not null,
  username text not null default '',
  public_stats jsonb not null default '{}'::jsonb,
  last_synced_at timestamptz,
  created_at timestamptz not null default now(),
  unique(user_id, platform)
);

create table if not exists public.discovered_jobs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  external_job_id text not null default '',
  title text not null,
  company text not null,
  location text not null default '',
  work_mode text not null default '',
  job_type text not null default '',
  salary text not null default '',
  experience text not null default '',
  required_skills text[] not null default '{}',
  preferred_skills text[] not null default '{}',
  description text not null default '',
  deadline text,
  application_url text not null,
  source_platform text not null,
  discovered_at timestamptz not null default now(),
  saved boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(user_id, source_platform, external_job_id)
);

create table if not exists public.job_preferences (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  preferred_locations text[] not null default '{}',
  preferred_categories text[] not null default '{}',
  preferred_skills text[] not null default '{}',
  employment_types text[] not null default '{}',
  work_modes text[] not null default '{}',
  salary_expectation text not null default '',
  match_threshold integer not null default 75
    constraint job_preferences_match_threshold_range check (match_threshold between 0 and 100),
  schedule text not null default 'Weekly'
    check (schedule in ('Daily', 'Twice daily', 'Weekly')),
  enabled boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(user_id)
);

create table if not exists public.job_match_results (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  job_id uuid not null references public.discovered_jobs(id) on delete cascade,
  score integer not null default 0 check (score between 0 and 100),
  matching_skills text[] not null default '{}',
  missing_skills text[] not null default '{}',
  eligibility_status text not null default 'Unknown',
  reasons text[] not null default '{}',
  preparation_topics text[] not null default '{}',
  transparent_breakdown jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(user_id, job_id)
);

create table if not exists public.automation_settings (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  mode text not null default 'review'
    check (mode in ('automatic', 'review', 'manual')),
  enabled boolean not null default false,
  default_resume_id uuid references public.resume_versions(id) on delete set null,
  min_match_threshold integer not null default 75
    constraint automation_min_match_range check (min_match_threshold between 0 and 100),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(user_id)
);

create table if not exists public.automation_runs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  status text not null default 'Running',
  jobs_discovered integer not null default 0,
  jobs_matched integer not null default 0,
  jobs_attempted integer not null default 0,
  error text not null default '',
  started_at timestamptz not null default now(),
  completed_at timestamptz
);

create table if not exists public.application_attempts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  application_id uuid references public.applications(id) on delete set null,
  job_id uuid references public.discovered_jobs(id) on delete set null,
  resume_id uuid references public.resume_versions(id) on delete set null,
  status text not null,
  mode text not null default 'manual',
  confirmation_reference text not null default '',
  error_details text not null default '',
  audit_history jsonb not null default '[]'::jsonb,
  attempted_at timestamptz not null default now()
);

create index if not exists idx_resume_versions_user on public.resume_versions(user_id, created_at desc);
create index if not exists idx_user_skills_user on public.user_skills(user_id, category);
create index if not exists idx_discovered_jobs_user on public.discovered_jobs(user_id, discovered_at desc);
create index if not exists idx_discovered_jobs_saved on public.discovered_jobs(user_id, saved);
create index if not exists idx_job_matches_user on public.job_match_results(user_id, score desc);
create index if not exists idx_automation_runs_user on public.automation_runs(user_id, started_at desc);
create index if not exists idx_application_attempts_user on public.application_attempts(user_id, attempted_at desc);

drop trigger if exists trg_resume_versions_updated_at on public.resume_versions;
create trigger trg_resume_versions_updated_at before update on public.resume_versions
  for each row execute function public.set_updated_at();
drop trigger if exists trg_user_skills_updated_at on public.user_skills;
create trigger trg_user_skills_updated_at before update on public.user_skills
  for each row execute function public.set_updated_at();
drop trigger if exists trg_user_education_updated_at on public.user_education;
create trigger trg_user_education_updated_at before update on public.user_education
  for each row execute function public.set_updated_at();
drop trigger if exists trg_user_projects_updated_at on public.user_projects;
create trigger trg_user_projects_updated_at before update on public.user_projects
  for each row execute function public.set_updated_at();
drop trigger if exists trg_user_experiences_updated_at on public.user_experiences;
create trigger trg_user_experiences_updated_at before update on public.user_experiences
  for each row execute function public.set_updated_at();
drop trigger if exists trg_user_certifications_updated_at on public.user_certifications;
create trigger trg_user_certifications_updated_at before update on public.user_certifications
  for each row execute function public.set_updated_at();
drop trigger if exists trg_discovered_jobs_updated_at on public.discovered_jobs;
create trigger trg_discovered_jobs_updated_at before update on public.discovered_jobs
  for each row execute function public.set_updated_at();
drop trigger if exists trg_job_preferences_updated_at on public.job_preferences;
create trigger trg_job_preferences_updated_at before update on public.job_preferences
  for each row execute function public.set_updated_at();
drop trigger if exists trg_job_matches_updated_at on public.job_match_results;
create trigger trg_job_matches_updated_at before update on public.job_match_results
  for each row execute function public.set_updated_at();
drop trigger if exists trg_automation_settings_updated_at on public.automation_settings;
create trigger trg_automation_settings_updated_at before update on public.automation_settings
  for each row execute function public.set_updated_at();

do $$
declare
  table_name text;
begin
  foreach table_name in array array[
    'resume_versions','user_skills','user_education','user_projects','user_experiences',
    'user_certifications','coding_profiles','discovered_jobs','job_preferences',
    'job_match_results','automation_settings','automation_runs','application_attempts'
  ] loop
    execute format('alter table public.%I enable row level security', table_name);
    execute format('drop policy if exists %I on public.%I', 'Users manage own ' || table_name, table_name);
  end loop;
end $$;

-- Explicit per-table policies avoid accidentally exposing private career data.
drop policy if exists "Users manage own resume versions" on public.resume_versions;
create policy "Users manage own resume versions" on public.resume_versions
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
drop policy if exists "Users manage own skills" on public.user_skills;
create policy "Users manage own skills" on public.user_skills
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
drop policy if exists "Users manage own education" on public.user_education;
create policy "Users manage own education" on public.user_education
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
drop policy if exists "Users manage own projects" on public.user_projects;
create policy "Users manage own projects" on public.user_projects
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
drop policy if exists "Users manage own experiences" on public.user_experiences;
create policy "Users manage own experiences" on public.user_experiences
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
drop policy if exists "Users manage own certifications" on public.user_certifications;
create policy "Users manage own certifications" on public.user_certifications
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
drop policy if exists "Users manage own coding profiles" on public.coding_profiles;
create policy "Users manage own coding profiles" on public.coding_profiles
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
drop policy if exists "Users manage own discovered jobs" on public.discovered_jobs;
create policy "Users manage own discovered jobs" on public.discovered_jobs
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
drop policy if exists "Users manage own job preferences" on public.job_preferences;
create policy "Users manage own job preferences" on public.job_preferences
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
drop policy if exists "Users manage own job matches" on public.job_match_results;
create policy "Users manage own job matches" on public.job_match_results
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
drop policy if exists "Users manage own automation settings" on public.automation_settings;
create policy "Users manage own automation settings" on public.automation_settings
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
drop policy if exists "Users manage own automation runs" on public.automation_runs;
create policy "Users manage own automation runs" on public.automation_runs
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
drop policy if exists "Users manage own application attempts" on public.application_attempts;
create policy "Users manage own application attempts" on public.application_attempts
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'careertrack-resumes',
  'careertrack-resumes',
  false,
  10485760,
  array['application/pdf','application/vnd.openxmlformats-officedocument.wordprocessingml.document']
)
on conflict (id) do update set
  public = false,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "Users can upload own resumes" on storage.objects;
create policy "Users can upload own resumes"
on storage.objects for insert to authenticated
with check (
  bucket_id = 'careertrack-resumes'
  and (storage.foldername(name))[1] = auth.uid()::text
);

drop policy if exists "Users can view own resumes" on storage.objects;
create policy "Users can view own resumes"
on storage.objects for select to authenticated
using (
  bucket_id = 'careertrack-resumes'
  and (storage.foldername(name))[1] = auth.uid()::text
);

drop policy if exists "Users can delete own resumes" on storage.objects;
create policy "Users can delete own resumes"
on storage.objects for delete to authenticated
using (
  bucket_id = 'careertrack-resumes'
  and (storage.foldername(name))[1] = auth.uid()::text
);
