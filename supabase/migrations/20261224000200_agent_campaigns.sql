-- Durable, user-scoped agent campaigns. This migration adds infrastructure only;
-- it does not create portal credentials or claim any external application was submitted.

alter table public.job_preferences
  add column if not exists preferred_companies text[] not null default '{}',
  add column if not exists job_titles text[] not null default '{}',
  add column if not exists graduation_year text not null default '',
  add column if not exists experience_level text not null default '',
  add column if not exists daily_application_limit integer not null default 5
    constraint job_preferences_daily_limit_range check (daily_application_limit between 1 and 100),
  add column if not exists search_frequency text not null default 'Manual campaign'
    constraint job_preferences_search_frequency_check check (search_frequency in ('Daily','Twice daily','Weekly','Manual campaign'));
alter table public.job_preferences
  add column if not exists last_scheduled_at timestamptz;

create table if not exists public.connected_accounts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  provider text not null,
  account_identifier text not null default '',
  connection_method text not null default 'official_oauth',
  connection_status text not null default 'not_connected'
    check (connection_status in ('not_connected','pending','connected','expired','error','unsupported')),
  integration_available boolean not null default false,
  last_synced_at timestamptz,
  health_message text not null default '',
  error_status text not null default '',
  authorized_scopes text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(user_id, provider)
);

create table if not exists public.agent_campaigns (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  status text not null default 'queued'
    check (status in ('queued','running','paused','stopped','completed','awaiting_user_action','waiting_for_jobs','waiting_for_integration','failed')),
  current_agent text not null default '',
  total_jobs integer not null default 0,
  jobs_analyzed integer not null default 0,
  jobs_eligible integer not null default 0,
  applications_prepared integer not null default 0,
  applications_submitted integer not null default 0,
  applications_awaiting_user integer not null default 0,
  applications_failed integer not null default 0,
  daily_application_limit integer not null default 5,
  configuration jsonb not null default '{}'::jsonb,
  error text not null default '',
  started_at timestamptz not null default now(),
  paused_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.agent_campaigns
  drop constraint if exists agent_campaigns_status_check;
alter table public.agent_campaigns
  add constraint agent_campaigns_status_check
  check (status in ('queued','running','paused','stopped','completed','awaiting_user_action','waiting_for_jobs','waiting_for_integration','failed'));

alter table public.application_attempts
  add column if not exists campaign_id uuid references public.agent_campaigns(id) on delete set null;

create table if not exists public.agent_tasks (
  id uuid primary key default gen_random_uuid(),
  campaign_id uuid not null references public.agent_campaigns(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  job_id uuid references public.discovered_jobs(id) on delete cascade,
  task_type text not null,
  agent_name text not null,
  status text not null default 'queued'
    check (status in ('queued','running','completed','awaiting_user_action','failed','cancelled')),
  idempotency_key text not null unique,
  input jsonb not null default '{}'::jsonb,
  output jsonb not null default '{}'::jsonb,
  error text not null default '',
  attempts integer not null default 0,
  max_attempts integer not null default 3,
  available_at timestamptz not null default now(),
  locked_by text,
  locked_at timestamptz,
  started_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.agent_execution_logs (
  id uuid primary key default gen_random_uuid(),
  campaign_id uuid not null references public.agent_campaigns(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  task_id uuid references public.agent_tasks(id) on delete set null,
  agent_name text not null,
  platform text not null default '',
  event text not null,
  status text not null,
  detail text not null default '',
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create table if not exists public.application_confirmations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  application_id uuid not null references public.applications(id) on delete cascade,
  source text not null,
  confirmation_reference text not null default '',
  received_at timestamptz not null default now(),
  verified boolean not null default false,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create table if not exists public.email_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  provider text not null,
  external_message_id text not null,
  subject text not null default '',
  sender text not null default '',
  received_at timestamptz not null,
  event_type text not null default 'unclassified',
  application_id uuid references public.applications(id) on delete set null,
  confirmation_reference text not null default '',
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  unique(user_id, provider, external_message_id)
);

create index if not exists idx_connected_accounts_user on public.connected_accounts(user_id, provider);
create index if not exists idx_agent_campaigns_user on public.agent_campaigns(user_id, created_at desc);
create unique index if not exists idx_agent_campaigns_one_active_per_user
  on public.agent_campaigns(user_id)
  where status in ('queued','running','paused','awaiting_user_action','waiting_for_jobs','waiting_for_integration');
create index if not exists idx_agent_tasks_queue on public.agent_tasks(status, available_at, created_at)
  where status in ('queued','running');
create index if not exists idx_agent_tasks_campaign on public.agent_tasks(campaign_id, created_at);
create index if not exists idx_agent_logs_campaign on public.agent_execution_logs(campaign_id, created_at);
create index if not exists idx_application_confirmations_app on public.application_confirmations(application_id, received_at desc);
create index if not exists idx_email_events_user on public.email_events(user_id, received_at desc);
create index if not exists idx_application_attempts_campaign on public.application_attempts(campaign_id, attempted_at desc);

do $$
begin
  if exists (
    select 1
    from public.applications
    where job_id <> ''
    group by user_id, job_id
    having count(*) > 1
  ) then
    raise notice 'Skipped application deduplication index because duplicate user/job records already exist. Existing records were preserved.';
  else
    create unique index if not exists idx_applications_user_job_unique
      on public.applications(user_id, job_id)
      where job_id <> '';
  end if;
end $$;

drop trigger if exists trg_connected_accounts_updated_at on public.connected_accounts;
create trigger trg_connected_accounts_updated_at before update on public.connected_accounts
  for each row execute function public.set_updated_at();
drop trigger if exists trg_agent_campaigns_updated_at on public.agent_campaigns;
create trigger trg_agent_campaigns_updated_at before update on public.agent_campaigns
  for each row execute function public.set_updated_at();
drop trigger if exists trg_agent_tasks_updated_at on public.agent_tasks;
create trigger trg_agent_tasks_updated_at before update on public.agent_tasks
  for each row execute function public.set_updated_at();

alter table public.connected_accounts enable row level security;
alter table public.agent_campaigns enable row level security;
alter table public.agent_tasks enable row level security;
alter table public.agent_execution_logs enable row level security;
alter table public.application_confirmations enable row level security;
alter table public.email_events enable row level security;

drop policy if exists "Users manage own connected accounts" on public.connected_accounts;
drop policy if exists "Users view own connected accounts" on public.connected_accounts;
create policy "Users view own connected accounts" on public.connected_accounts
  for select using (auth.uid() = user_id);
drop policy if exists "Users view own campaigns" on public.agent_campaigns;
create policy "Users view own campaigns" on public.agent_campaigns
  for select using (auth.uid() = user_id);
drop policy if exists "Users view own agent tasks" on public.agent_tasks;
create policy "Users view own agent tasks" on public.agent_tasks
  for select using (auth.uid() = user_id);
drop policy if exists "Users view own agent logs" on public.agent_execution_logs;
create policy "Users view own agent logs" on public.agent_execution_logs
  for select using (auth.uid() = user_id);
drop policy if exists "Users view own application confirmations" on public.application_confirmations;
create policy "Users view own application confirmations" on public.application_confirmations
  for select using (auth.uid() = user_id);
drop policy if exists "Users view own email events" on public.email_events;
create policy "Users view own email events" on public.email_events
  for select using (auth.uid() = user_id);

create or replace function public.claim_agent_tasks(p_worker_id text, p_limit integer default 5)
returns setof public.agent_tasks
language plpgsql
security definer
set search_path = public
as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Service role required';
  end if;

  update public.agent_tasks
    set status = 'failed',
        error = 'Worker lease expired after the final retry.',
        locked_by = null,
        locked_at = null,
        completed_at = now()
  where status = 'running'
    and locked_at < now() - interval '5 minutes'
    and attempts >= max_attempts;

  return query
  with candidates as (
    select t.id
    from public.agent_tasks t
    join public.agent_campaigns c on c.id = t.campaign_id
    where (
        (t.status = 'queued' and t.available_at <= now())
        or (t.status = 'running' and t.locked_at < now() - interval '5 minutes')
      )
      and c.status = 'running'
      and t.attempts < t.max_attempts
    order by t.created_at
    for update of t skip locked
    limit greatest(1, least(p_limit, 20))
  )
  update public.agent_tasks t
    set status = 'running',
        locked_by = p_worker_id,
        locked_at = now(),
        started_at = coalesce(t.started_at, now()),
        attempts = t.attempts + 1
  from candidates
  where t.id = candidates.id
  returning t.*;
end;
$$;

revoke all on function public.claim_agent_tasks(text, integer) from public, anon, authenticated;
grant execute on function public.claim_agent_tasks(text, integer) to service_role;

revoke all on public.connected_accounts, public.agent_campaigns, public.agent_tasks,
  public.agent_execution_logs, public.application_confirmations, public.email_events
  from anon, authenticated;
grant select on public.connected_accounts to authenticated;
grant select on public.agent_campaigns, public.agent_tasks, public.agent_execution_logs,
  public.application_confirmations, public.email_events to authenticated;
grant all on public.connected_accounts, public.agent_campaigns, public.agent_tasks,
  public.agent_execution_logs, public.application_confirmations, public.email_events to service_role;

do $$
declare
  table_name text;
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    foreach table_name in array array['agent_campaigns','agent_execution_logs'] loop
      if not exists (
        select 1 from pg_publication_tables
        where pubname = 'supabase_realtime'
          and schemaname = 'public'
          and tablename = table_name
      ) then
        execute format('alter publication supabase_realtime add table public.%I', table_name);
      end if;
    end loop;
  end if;
end $$;
