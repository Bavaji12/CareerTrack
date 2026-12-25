-- Bind system-confirmed submission status to one trusted worker result.
-- Manual user confirmation is recorded separately and is never system proof.

alter table public.application_execution_tasks
  add column if not exists last_worker_id text,
  add column if not exists last_execution_attempt integer;

create table if not exists public.application_submission_attestations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  application_id uuid not null references public.applications(id) on delete cascade,
  task_id uuid not null references public.application_execution_tasks(id) on delete cascade,
  worker_id text not null check (length(btrim(worker_id)) between 1 and 120),
  attempt integer not null check (attempt between 1 and 10),
  execution_result jsonb not null check (jsonb_typeof(execution_result) = 'object'),
  confirmation_reference text not null default '',
  application_reference text not null default '',
  recorded_at timestamptz not null default now(),
  unique (task_id),
  unique (task_id, attempt),
  unique (application_id)
);

create table if not exists public.manual_application_confirmations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  application_id uuid not null references public.applications(id) on delete cascade,
  idempotency_key uuid not null unique,
  reference_claim text not null default '',
  note text not null default '',
  recorded_by uuid not null references auth.users(id) on delete cascade,
  recorded_at timestamptz not null default now(),
  check (recorded_by = user_id),
  check (length(reference_claim) <= 120),
  check (length(note) <= 1000)
);

alter table public.application_submission_attestations enable row level security;
alter table public.manual_application_confirmations enable row level security;

drop policy if exists "Users view own submission attestations"
  on public.application_submission_attestations;
create policy "Users view own submission attestations"
  on public.application_submission_attestations
  for select to authenticated using (auth.uid() = user_id);

drop policy if exists "Users view own manual application confirmations"
  on public.manual_application_confirmations;
create policy "Users view own manual application confirmations"
  on public.manual_application_confirmations
  for select to authenticated using (auth.uid() = user_id);

revoke all on public.application_submission_attestations,
  public.manual_application_confirmations
  from public, anon, authenticated, service_role;
grant select on public.application_submission_attestations,
  public.manual_application_confirmations to authenticated;

create or replace function public.require_application_submission_attestation()
returns trigger
language plpgsql
security invoker
set search_path = pg_catalog, pg_temp
as $$
begin
  if tg_op = 'UPDATE'
     and pg_catalog.lower(pg_catalog.btrim(coalesce(old.current_status, ''))) =
       pg_catalog.lower(pg_catalog.btrim(coalesce(new.current_status, '')))
     and pg_catalog.lower(pg_catalog.btrim(coalesce(new.current_status, '')))
       in ('applied', 'application submitted') then
    return new;
  end if;

  if pg_catalog.lower(pg_catalog.btrim(coalesce(new.current_status, ''))) = 'application submitted' then
    if not exists (
      select 1
      from public.application_submission_attestations attestation
      join public.application_execution_tasks task
        on task.id = attestation.task_id
       and task.user_id = attestation.user_id
       and task.application_id = attestation.application_id
      where attestation.application_id = new.id
        and attestation.user_id = new.user_id
        and task.status = 'submitted'
        and task.action = 'submit'
        and task.provider = 'company_careers'
        and task.submission_permitted
        and task.user_approved_at is not null
        and task.last_worker_id = attestation.worker_id
        and task.last_execution_attempt = attestation.attempt
        and attestation.execution_result ->> 'taskId' = attestation.task_id::text
        and attestation.execution_result ->> 'status' = 'submitted'
        and attestation.execution_result ->> 'confirmationVerified' = 'true'
        and attestation.application_reference is not distinct from new.application_id
    ) then
      raise exception 'Application Submitted requires a trusted worker attestation for this execution task';
    end if;
  elsif pg_catalog.lower(pg_catalog.btrim(coalesce(new.current_status, ''))) = 'applied' then
    if tg_op = 'UPDATE'
       and pg_catalog.lower(pg_catalog.btrim(coalesce(old.current_status, ''))) = 'applied' then
      return new;
    end if;
    if not exists (
      select 1
      from public.manual_application_confirmations confirmation
      where confirmation.application_id = new.id
        and confirmation.user_id = new.user_id
    ) then
      raise exception 'Applied requires an explicit manual user confirmation; a reference string is not proof';
    end if;
  end if;
  return new;
end;
$$;

revoke all on function public.require_application_submission_attestation()
  from public, anon, authenticated, service_role;

drop trigger if exists trg_require_application_submission_evidence
  on public.applications;
drop trigger if exists trg_require_application_submission_attestation
  on public.applications;
drop function if exists public.require_application_submission_evidence();
create trigger trg_require_application_submission_attestation
  before insert or update of current_status, application_id
  on public.applications
  for each row
  execute function public.require_application_submission_attestation();

create or replace function public.record_manual_application_confirmation(
  p_application_id uuid,
  p_idempotency_key uuid,
  p_reference_claim text default '',
  p_note text default ''
)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_user_id uuid := auth.uid();
  v_application public.applications%rowtype;
  v_confirmation_id uuid;
begin
  if coalesce(auth.role(), '') <> 'authenticated' or v_user_id is null then
    raise exception 'An authenticated user is required for manual confirmation';
  end if;
  if p_application_id is null or p_idempotency_key is null
     or length(coalesce(p_reference_claim, '')) > 120
     or length(coalesce(p_note, '')) > 1000 then
    raise exception 'Invalid manual confirmation input';
  end if;

  select * into v_application
  from public.applications
  where id = p_application_id
    and user_id = v_user_id
  for update;
  if not found then
    raise exception 'Application does not belong to the authenticated user';
  end if;
  if pg_catalog.lower(pg_catalog.btrim(v_application.current_status)) = 'application submitted' then
    raise exception 'A system-submitted application cannot be replaced by manual confirmation';
  end if;

  select id into v_confirmation_id
  from public.manual_application_confirmations
  where idempotency_key = p_idempotency_key
    and user_id = v_user_id
    and application_id = p_application_id;
  if v_confirmation_id is not null then
    return v_confirmation_id;
  end if;
  if v_application.current_status = 'Applied' then
    select id into v_confirmation_id
    from public.manual_application_confirmations
    where application_id = p_application_id
      and user_id = v_user_id
    order by recorded_at desc
    limit 1;
    if v_confirmation_id is not null then
      return v_confirmation_id;
    end if;
  end if;

  insert into public.manual_application_confirmations (
    user_id, application_id, idempotency_key, reference_claim, note, recorded_by
  ) values (
    v_user_id,
    p_application_id,
    p_idempotency_key,
    coalesce(p_reference_claim, ''),
    coalesce(p_note, ''),
    v_user_id
  )
  returning id into v_confirmation_id;

  update public.applications
  set current_status = 'Applied',
      application_id = case
        when coalesce(p_reference_claim, '') <> '' then p_reference_claim
        else application_id
      end
  where id = p_application_id
    and user_id = v_user_id;

  if v_application.current_status is distinct from 'Applied' then
    insert into public.application_status_history (
      application_id, user_id, previous_status, new_status, note
    ) values (
      p_application_id,
      v_user_id,
      v_application.current_status,
      'Applied',
      'User-reported manual confirmation; not independently verified by CareerTrack.'
    );
  end if;
  return v_confirmation_id;
end;
$$;

revoke all on function public.record_manual_application_confirmation(uuid, uuid, text, text)
  from public, anon, service_role;
grant execute on function public.record_manual_application_confirmation(uuid, uuid, text, text)
  to authenticated;

drop function public.finish_application_execution_task(
  uuid, uuid, text, jsonb, jsonb, text, text
);

create function public.finish_application_execution_task(
  p_task_id uuid,
  p_user_id uuid,
  p_worker_id text,
  p_attempt integer,
  p_result jsonb
)
returns boolean
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_task public.application_execution_tasks%rowtype;
  v_application public.applications%rowtype;
  v_status text;
  v_reference text;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Service role required';
  end if;
  if p_task_id is null
     or p_user_id is null
     or length(btrim(coalesce(p_worker_id, ''))) not between 1 and 120
     or p_attempt is null
     or p_attempt not between 1 and 10
     or jsonb_typeof(p_result) <> 'object'
     or p_result ->> 'taskId' is distinct from p_task_id::text then
    raise exception 'Invalid worker execution result identity';
  end if;

  v_status := p_result ->> 'status';
  v_reference := coalesce(p_result ->> 'confirmationReference', '');
  if v_status is null
     or v_status not in ('prepared', 'awaiting_user_action', 'submitted', 'failed', 'verification_unknown')
     or length(v_reference) > 80
     or jsonb_typeof(p_result -> 'confirmationReference') is distinct from 'string'
     or jsonb_typeof(p_result -> 'confirmationVerified') is distinct from 'boolean'
     or jsonb_typeof(p_result -> 'formFields') is distinct from 'array'
     or jsonb_array_length(p_result -> 'formFields') > 200
     or jsonb_typeof(p_result -> 'unansweredFields') is distinct from 'array'
     or jsonb_array_length(p_result -> 'unansweredFields') > 200 then
    raise exception 'Invalid worker execution result payload';
  end if;
  if (v_status = 'submitted') is distinct from ((p_result ->> 'confirmationVerified') = 'true') then
    raise exception 'Submission status and confirmation result do not agree';
  end if;

  select * into v_task
  from public.application_execution_tasks
  where id = p_task_id
    and user_id = p_user_id
  for update;
  if not found
     or v_task.status <> 'running'
     or v_task.locked_by is distinct from p_worker_id
     or v_task.attempts <> p_attempt
     or v_task.locked_at is null
     or v_task.locked_at < now() - interval '5 minutes'
     or v_task.locked_at > now() then
    return false;
  end if;
  if v_status = 'prepared' and v_task.action <> 'prepare' then
    raise exception 'Only a prepare task can become prepared';
  end if;
  if v_status = 'submitted'
     and (
       v_task.action <> 'submit'
       or v_task.provider <> 'company_careers'
       or not v_task.submission_permitted
       or v_task.user_approved_at is null
       or v_task.user_approved_at < now() - interval '24 hours'
       or exists (
         select 1
         from jsonb_array_elements(p_result -> 'unansweredFields') as unanswered(field)
         where unanswered.field ->> 'required' = 'true'
       )
     ) then
    raise exception 'A fresh approved task and verified worker confirmation are required';
  end if;

  if v_status = 'submitted' then
    select * into v_application
    from public.applications
    where id = v_task.application_id
      and user_id = p_user_id
    for update;
    if not found or v_application.current_status <> 'Interested' then
      raise exception 'The application is not eligible for submission attestation';
    end if;

    insert into public.application_submission_attestations (
      user_id, application_id, task_id, worker_id, attempt,
      execution_result, confirmation_reference, application_reference
    ) values (
      p_user_id,
      v_task.application_id,
      p_task_id,
      p_worker_id,
      p_attempt,
      p_result,
      v_reference,
      case when v_reference <> '' then v_reference else v_application.application_id end
    );
  end if;

  update public.application_execution_tasks
  set status = v_status,
      form_fields = p_result -> 'formFields',
      unanswered_fields = p_result -> 'unansweredFields',
      confirmation_reference = case when v_status = 'submitted' then v_reference else confirmation_reference end,
      error = left(coalesce(p_result ->> 'detail', ''), 1000),
      locked_by = null,
      locked_at = null,
      completed_at = case
        when v_status in ('prepared', 'submitted', 'failed', 'verification_unknown') then now()
        else null
      end,
      last_worker_id = p_worker_id,
      last_execution_attempt = p_attempt
  where id = p_task_id;

  insert into public.application_execution_events (
    task_id, user_id, event, status, detail, metadata
  ) values (
    p_task_id,
    p_user_id,
    'worker_result',
    v_status,
    left(coalesce(p_result ->> 'detail', ''), 1000),
    jsonb_build_object('confirmation_reference', v_reference, 'worker_id', p_worker_id, 'attempt', p_attempt)
  );

  if v_status = 'submitted' then
    update public.applications
    set current_status = 'Application Submitted',
        application_date = current_date,
        application_id = case when v_reference <> '' then v_reference else application_id end
    where id = v_task.application_id
      and user_id = p_user_id;

    insert into public.application_status_history (
      application_id, user_id, previous_status, new_status, note
    ) values (
      v_task.application_id,
      p_user_id,
      v_application.current_status,
      'Application Submitted',
      'Trusted worker recorded a verified application submission result.'
    );

    if v_reference <> '' then
      insert into public.application_confirmations (
        user_id, application_id, source, confirmation_reference, received_at, verified, metadata
      ) values (
        p_user_id,
        v_task.application_id,
        'authorized_browser',
        v_reference,
        now(),
        true,
        jsonb_build_object('execution_task_id', p_task_id, 'worker_id', p_worker_id, 'attempt', p_attempt)
      );
    end if;

    insert into public.application_attempts (
      user_id, application_id, job_id, resume_id, status, mode,
      confirmation_reference, audit_history
    ) values (
      p_user_id,
      v_task.application_id,
      v_task.discovered_job_id,
      v_task.resume_id,
      'Submitted',
      'authorized_browser',
      v_reference,
      jsonb_build_array(jsonb_build_object(
        'event', 'submission_attested',
        'task_id', p_task_id,
        'worker_id', p_worker_id,
        'attempt', p_attempt,
        'at', now()
      ))
    );
  elsif v_status in ('awaiting_user_action', 'failed', 'verification_unknown') then
    insert into public.application_attempts (
      user_id, application_id, job_id, resume_id, status, mode, error_details, audit_history
    ) values (
      p_user_id,
      v_task.application_id,
      v_task.discovered_job_id,
      v_task.resume_id,
      case v_status
        when 'awaiting_user_action' then 'Awaiting User Action'
        when 'verification_unknown' then 'Verification Required'
        else 'Failed'
      end,
      'authorized_browser',
      left(coalesce(p_result ->> 'detail', ''), 1000),
      jsonb_build_array(jsonb_build_object(
        'event', v_status,
        'task_id', p_task_id,
        'worker_id', p_worker_id,
        'attempt', p_attempt,
        'at', now(),
        'external_submission', v_status = 'verification_unknown'
      ))
    );
  end if;
  return true;
end;
$$;

revoke all on function public.finish_application_execution_task(uuid, uuid, text, integer, jsonb)
  from public, anon, authenticated;
grant execute on function public.finish_application_execution_task(uuid, uuid, text, integer, jsonb)
  to service_role;
