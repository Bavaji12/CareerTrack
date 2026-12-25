-- Isolated, review-gated browser execution queue.
-- No provider is enabled by this migration; sites require backend authorization.

create table if not exists public.application_execution_tasks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  application_id uuid not null references public.applications(id) on delete cascade,
  discovered_job_id uuid references public.discovered_jobs(id) on delete set null,
  resume_id uuid references public.resume_versions(id) on delete set null,
  provider text not null check (provider in ('linkedin','naukri','unstop','internshala','indeed','company_careers')),
  submission_permitted boolean not null default false,
  action text not null check (action in ('prepare','submit')),
  status text not null default 'queued'
    check (status in ('queued','running','prepared','awaiting_user_action','submitted','failed','verification_unknown','cancelled')),
  idempotency_key text not null unique,
  user_approved_at timestamptz,
  form_fields jsonb not null default '[]'::jsonb,
  unanswered_fields jsonb not null default '[]'::jsonb,
  confirmation_reference text not null default '',
  error text not null default '',
  attempts integer not null default 0 check (attempts between 0 and 10),
  max_attempts integer not null default 3 check (max_attempts between 1 and 3),
  available_at timestamptz not null default now(),
  locked_by text,
  locked_at timestamptz,
  started_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(user_id, application_id)
);

create table if not exists public.application_execution_events (
  id uuid primary key default gen_random_uuid(),
  task_id uuid not null references public.application_execution_tasks(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  event text not null,
  status text not null,
  detail text not null default '',
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists idx_application_execution_queue
  on public.application_execution_tasks(status, available_at, created_at)
  where status in ('queued','running');
create index if not exists idx_application_execution_user
  on public.application_execution_tasks(user_id, created_at desc);
create index if not exists idx_application_execution_events_task
  on public.application_execution_events(task_id, created_at desc);

drop trigger if exists trg_application_execution_tasks_updated_at on public.application_execution_tasks;
create trigger trg_application_execution_tasks_updated_at
  before update on public.application_execution_tasks
  for each row execute function public.set_updated_at();

alter table public.application_execution_tasks enable row level security;
alter table public.application_execution_events enable row level security;

drop policy if exists "Users view own application execution tasks" on public.application_execution_tasks;
create policy "Users view own application execution tasks" on public.application_execution_tasks
  for select using (auth.uid() = user_id);
drop policy if exists "Users view own application execution events" on public.application_execution_events;
create policy "Users view own application execution events" on public.application_execution_events
  for select using (auth.uid() = user_id);

revoke all on public.application_execution_tasks, public.application_execution_events from anon, authenticated;
grant select on public.application_execution_tasks, public.application_execution_events to authenticated;
grant all on public.application_execution_tasks, public.application_execution_events to service_role;

create or replace function public.claim_application_execution_tasks(
  p_worker_id text,
  p_limit integer default 2
)
returns setof public.application_execution_tasks
language plpgsql
security definer
set search_path = public
as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Service role required';
  end if;
  if length(coalesce(p_worker_id, '')) not between 1 and 120 then
    raise exception 'Invalid worker id';
  end if;

  with stale as (
    update public.application_execution_tasks task
      set status = case
            when task.action = 'submit' then 'verification_unknown'
            when task.attempts >= task.max_attempts then 'failed'
            else 'queued'
          end,
          error = case
            when task.action = 'submit' then 'The submit worker lease expired. Automatic retry is disabled because remote submission may have occurred.'
            when task.attempts >= task.max_attempts then 'The prepare worker lease expired after the final retry.'
            else task.error
          end,
          locked_by = null,
          locked_at = null,
          completed_at = case
            when task.action = 'submit' or task.attempts >= task.max_attempts then now()
            else null
          end
    where task.status = 'running'
      and task.locked_at < now() - interval '5 minutes'
    returning task.id, task.user_id, task.status, task.error
  )
  insert into public.application_execution_events(task_id, user_id, event, status, detail)
  select stale.id, stale.user_id, 'worker_lease_expired', stale.status, stale.error
  from stale;

  return query
  with candidates as (
    select task.id
    from public.application_execution_tasks task
    where task.status = 'queued'
      and task.available_at <= now()
      and task.attempts < task.max_attempts
    order by task.created_at
    for update skip locked
    limit greatest(1, least(p_limit, 5))
  )
  update public.application_execution_tasks task
    set status = 'running',
        locked_by = p_worker_id,
        locked_at = now(),
        started_at = coalesce(task.started_at, now()),
        attempts = task.attempts + 1
  from candidates
  where task.id = candidates.id
  returning task.*;
end;
$$;

revoke all on function public.claim_application_execution_tasks(text, integer)
  from public, anon, authenticated;
grant execute on function public.claim_application_execution_tasks(text, integer) to service_role;

create or replace function public.request_application_execution(
  p_user_id uuid,
  p_application_id uuid,
  p_discovered_job_id uuid,
  p_resume_id uuid,
  p_submission_permitted boolean,
  p_idempotency_key text
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_task_id uuid;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Service role required';
  end if;
  if not exists (
    select 1 from public.applications
    where id = p_application_id and user_id = p_user_id
  ) then
    raise exception 'Application does not belong to this user';
  end if;
  if not exists (
    select 1 from public.resume_versions
    where id = p_resume_id and user_id = p_user_id
  ) then
    raise exception 'Resume does not belong to this user';
  end if;
  if length(coalesce(p_idempotency_key, '')) not between 1 and 200 then
    raise exception 'Invalid idempotency key';
  end if;
  if p_discovered_job_id is not null and not exists (
    select 1 from public.discovered_jobs
    where id = p_discovered_job_id and user_id = p_user_id
  ) then
    raise exception 'Discovered job does not belong to this user';
  end if;

  insert into public.application_execution_tasks(
    user_id, application_id, discovered_job_id, resume_id, provider, submission_permitted,
    action, status, idempotency_key
  ) values (
    p_user_id, p_application_id, p_discovered_job_id, p_resume_id,
    'company_careers', coalesce(p_submission_permitted, false),
    'prepare', 'queued', p_idempotency_key
  )
  on conflict (user_id, application_id) do nothing
  returning id into v_task_id;

  if v_task_id is null then
    select id into v_task_id
    from public.application_execution_tasks
    where user_id = p_user_id and application_id = p_application_id;
    return v_task_id;
  end if;

  insert into public.application_execution_events(task_id, user_id, event, status, detail)
  values (
    v_task_id,
    p_user_id,
    'prepare_requested',
    'queued',
    'User requested form preparation for an operator-approved company site.'
  );
  return v_task_id;
end;
$$;

revoke all on function public.request_application_execution(uuid, uuid, uuid, uuid, boolean, text)
  from public, anon, authenticated;
grant execute on function public.request_application_execution(uuid, uuid, uuid, uuid, boolean, text)
  to service_role;

create or replace function public.approve_application_execution(
  p_task_id uuid,
  p_user_id uuid
)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_task_id uuid;
  v_daily_limit integer := 5;
  v_approvals_today integer := 0;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Service role required';
  end if;

  perform 1 from public.profiles where id = p_user_id for update;
  select coalesce(daily_application_limit, 5) into v_daily_limit
  from public.job_preferences
  where user_id = p_user_id
  for update;
  if not found then
    v_daily_limit := 5;
  end if;

  select count(*) into v_approvals_today
  from public.application_execution_tasks
  where user_id = p_user_id
    and user_approved_at >= current_date;
  if v_approvals_today >= v_daily_limit then
    return 'daily_limit';
  end if;

  update public.application_execution_tasks
    set action = 'submit',
        status = 'queued',
        attempts = 0,
        max_attempts = 1,
        user_approved_at = now(),
        available_at = now(),
        error = '',
        completed_at = null
  where id = p_task_id
    and user_id = p_user_id
    and status = 'prepared'
    and action = 'prepare'
    and submission_permitted
    and exists (
      select 1 from public.application_execution_tasks task
      where task.id = p_task_id
        and task.user_id = p_user_id
        and jsonb_typeof(task.form_fields) = 'array'
        and jsonb_array_length(task.form_fields) > 0
        and jsonb_typeof(task.unanswered_fields) = 'array'
        and not exists (
          select 1
          from jsonb_array_elements(task.unanswered_fields) as unanswered(field)
          where unanswered.field ->> 'required' = 'true'
        )
    )
  returning id into v_task_id;

  if v_task_id is null then
    return 'not_ready';
  end if;

  insert into public.application_execution_events(task_id, user_id, event, status, detail)
  values (
    v_task_id,
    p_user_id,
    'submission_approved',
    'queued',
    'User explicitly approved one submission to an operator-approved company site.'
  );
  return 'approved';
end;
$$;

revoke all on function public.approve_application_execution(uuid, uuid)
  from public, anon, authenticated;
grant execute on function public.approve_application_execution(uuid, uuid)
  to service_role;

create or replace function public.authorize_application_execution_submission(
  p_task_id uuid,
  p_user_id uuid,
  p_worker_id text
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Service role required';
  end if;
  if length(coalesce(p_worker_id, '')) not between 1 and 120 then
    raise exception 'Invalid worker id';
  end if;

  return exists (
    select 1
    from public.application_execution_tasks task
    where task.id = p_task_id
      and task.user_id = p_user_id
      and task.status = 'running'
      and task.action = 'submit'
      and task.submission_permitted
      and task.user_approved_at is not null
      and task.locked_by = p_worker_id
      and task.locked_at >= now() - interval '5 minutes'
      and exists (
        select 1
        from public.applications application
        where application.id = task.application_id
          and application.user_id = p_user_id
          and application.current_status = 'Interested'
      )
  );
end;
$$;

revoke all on function public.authorize_application_execution_submission(uuid, uuid, text)
  from public, anon, authenticated;
grant execute on function public.authorize_application_execution_submission(uuid, uuid, text)
  to service_role;

create or replace function public.finish_application_execution_task(
  p_task_id uuid,
  p_user_id uuid,
  p_status text,
  p_form_fields jsonb default '[]'::jsonb,
  p_unanswered_fields jsonb default '[]'::jsonb,
  p_confirmation_reference text default '',
  p_error text default ''
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_task public.application_execution_tasks%rowtype;
  v_previous_status text;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Service role required';
  end if;
  if p_status not in ('prepared','awaiting_user_action','submitted','failed','verification_unknown') then
    raise exception 'Invalid execution result status';
  end if;

  select * into v_task
  from public.application_execution_tasks
  where id = p_task_id and user_id = p_user_id
  for update;
  if not found or v_task.status <> 'running' then
    return false;
  end if;
  if p_status = 'submitted' and (v_task.action <> 'submit' or v_task.user_approved_at is null) then
    raise exception 'A user-approved submission task is required';
  end if;
  if p_status = 'prepared' and v_task.action <> 'prepare' then
    raise exception 'Only a prepare task can become prepared';
  end if;

  update public.application_execution_tasks
    set status = p_status,
        form_fields = coalesce(p_form_fields, '[]'::jsonb),
        unanswered_fields = coalesce(p_unanswered_fields, '[]'::jsonb),
        confirmation_reference = case when p_status = 'submitted'
          then left(coalesce(p_confirmation_reference, ''), 120)
          else confirmation_reference
        end,
        error = left(coalesce(p_error, ''), 1000),
        locked_by = null,
        locked_at = null,
        completed_at = case when p_status in ('prepared','submitted','failed','verification_unknown') then now() else null end
  where id = p_task_id;

  insert into public.application_execution_events(task_id, user_id, event, status, detail, metadata)
  values (
    p_task_id,
    p_user_id,
    'worker_result',
    p_status,
    left(coalesce(p_error, case p_status
      when 'submitted' then 'A provider confirmation was verified.'
      when 'prepared' then 'Form fields were safely prepared for review.'
      when 'awaiting_user_action' then 'The workflow paused for user action.'
      when 'verification_unknown' then 'Submission could not be verified; automatic retry is disabled.'
      else 'Application execution failed.'
    end), 1000),
    jsonb_build_object('confirmation_reference', left(coalesce(p_confirmation_reference, ''), 120))
  );

  if p_status = 'submitted' then
    select current_status into v_previous_status
    from public.applications
    where id = v_task.application_id and user_id = p_user_id
    for update;

    update public.applications
      set current_status = 'Application Submitted',
          application_date = current_date,
          application_id = case
            when coalesce(p_confirmation_reference, '') <> '' then left(p_confirmation_reference, 120)
            else application_id
          end
    where id = v_task.application_id and user_id = p_user_id;

    if v_previous_status is distinct from 'Application Submitted' then
      insert into public.application_status_history(
        application_id, user_id, previous_status, new_status, note
      ) values (
        v_task.application_id,
        p_user_id,
        v_previous_status,
        'Application Submitted',
        'Authorized company-career form submission was verified by the browser worker.'
      );
    end if;

    if coalesce(p_confirmation_reference, '') <> '' then
      insert into public.application_confirmations(
        user_id, application_id, source, confirmation_reference, received_at, verified, metadata
      ) values (
        p_user_id,
        v_task.application_id,
        'authorized_browser',
        left(p_confirmation_reference, 120),
        now(),
        true,
        jsonb_build_object('execution_task_id', p_task_id)
      );
    end if;

    insert into public.application_attempts(
      user_id, application_id, job_id, resume_id, status, mode,
      confirmation_reference, audit_history
    ) values (
      p_user_id,
      v_task.application_id,
      v_task.discovered_job_id,
      v_task.resume_id,
      'Submitted',
      'authorized_browser',
      left(coalesce(p_confirmation_reference, ''), 120),
      jsonb_build_array(jsonb_build_object(
        'event', 'submission_verified',
        'task_id', p_task_id,
        'at', now(),
        'external_submission', true
      ))
    );
  elsif p_status in ('awaiting_user_action','failed','verification_unknown') then
    insert into public.application_attempts(
      user_id, application_id, job_id, resume_id, status, mode, error_details, audit_history
    ) values (
      p_user_id,
      v_task.application_id,
      v_task.discovered_job_id,
      v_task.resume_id,
      case p_status
        when 'awaiting_user_action' then 'Awaiting User Action'
        when 'verification_unknown' then 'Verification Required'
        else 'Failed'
      end,
      'authorized_browser',
      left(coalesce(p_error, ''), 1000),
      jsonb_build_array(jsonb_build_object(
        'event', p_status,
        'task_id', p_task_id,
        'at', now(),
        'external_submission', p_status = 'verification_unknown'
      ))
    );
  end if;
  return true;
end;
$$;

revoke all on function public.finish_application_execution_task(
  uuid, uuid, text, jsonb, jsonb, text, text
) from public, anon, authenticated;
grant execute on function public.finish_application_execution_task(
  uuid, uuid, text, jsonb, jsonb, text, text
) to service_role;
