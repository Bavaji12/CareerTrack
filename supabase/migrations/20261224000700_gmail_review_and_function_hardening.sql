-- Keep privileged functions away from caller-controlled schemas and temp objects.
alter function public.handle_new_user()
  set search_path = pg_catalog, pg_temp;
alter function public.delete_own_account()
  set search_path = pg_catalog, pg_temp;
alter function public.claim_agent_tasks(text, integer)
  set search_path = pg_catalog, pg_temp;
alter function public.consume_oauth_state(text)
  set search_path = pg_catalog, pg_temp;
alter function public.claim_connected_account_sync(uuid, text, integer, text)
  set search_path = pg_catalog, pg_temp;
alter function public.record_gmail_message(
  uuid, text, text, text, timestamptz, text, uuid, text, text, jsonb
) set search_path = pg_catalog, pg_temp;
alter function public.disconnect_gmail_account(uuid, boolean)
  set search_path = pg_catalog, pg_temp;
alter function public.claim_application_execution_tasks(text, integer)
  set search_path = pg_catalog, pg_temp;
alter function public.request_application_execution(uuid, uuid, uuid, uuid, boolean, text)
  set search_path = pg_catalog, pg_temp;
alter function public.approve_application_execution(uuid, uuid)
  set search_path = pg_catalog, pg_temp;
alter function public.authorize_application_execution_submission(uuid, uuid, text)
  set search_path = pg_catalog, pg_temp;
alter function public.finish_application_execution_task(uuid, uuid, text, jsonb, jsonb, text, text)
  set search_path = pg_catalog, pg_temp;
alter function public.claim_scheduled_job_discovery(uuid, uuid, integer)
  set search_path = pg_catalog, pg_temp;
alter function public.complete_scheduled_job_discovery(uuid, uuid, boolean)
  set search_path = pg_catalog, pg_temp;
alter function public.create_scheduled_campaign(uuid, uuid, uuid[], integer, integer, text, text)
  set search_path = pg_catalog, pg_temp;
alter function public.claim_application_execution_nonce(uuid, uuid, text, uuid, timestamptz)
  set search_path = pg_catalog, pg_temp;

-- The SECURITY DEFINER claim function is the only permitted nonce-table access.
revoke all on public.application_execution_task_nonces from service_role;

create or replace function public.claim_application_execution_nonce(
  p_task_id uuid,
  p_user_id uuid,
  p_worker_id text,
  p_nonce uuid,
  p_expires_at timestamptz
)
returns boolean
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_rows integer := 0;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Service role required';
  end if;
  if p_task_id is null or p_user_id is null or p_nonce is null
    or length(coalesce(p_worker_id, '')) not between 1 and 120
    or p_expires_at is null
    or p_expires_at <= now()
    or p_expires_at > now() + interval '3 minutes' then
    return false;
  end if;

  delete from public.application_execution_task_nonces
  where expires_at <= now();

  perform 1
  from public.application_execution_tasks task
  join public.applications application
    on application.id = task.application_id
    and application.user_id = task.user_id
    and application.current_status = 'Interested'
    and lower(btrim(application.application_source)) in ('company website', 'company_careers')
  join public.resume_versions resume
    on resume.id = task.resume_id
    and resume.user_id = task.user_id
  where task.id = p_task_id
    and task.user_id = p_user_id
    and task.provider = 'company_careers'
    and task.status = 'running'
    and task.action in ('prepare', 'submit')
    and (
      task.action = 'prepare'
      or (
        task.submission_permitted
        and task.user_approved_at is not null
      )
    )
    and task.locked_by = p_worker_id
    and task.locked_at >= now() - interval '5 minutes'
    and task.locked_at <= now()
    and task.attempts between 1 and task.max_attempts
  for update of task;
  if not found then
    return false;
  end if;

  insert into public.application_execution_task_nonces(nonce, task_id, user_id, expires_at)
  values (p_nonce, p_task_id, p_user_id, p_expires_at)
  on conflict (nonce) do nothing;
  get diagnostics v_rows = row_count;
  return v_rows = 1;
end;
$$;

revoke all on function public.claim_application_execution_nonce(uuid, uuid, text, uuid, timestamptz)
  from public, anon, authenticated;
grant execute on function public.claim_application_execution_nonce(uuid, uuid, text, uuid, timestamptz)
  to service_role;

-- Gmail API content remains a manual-review suggestion, never an application update.
create or replace function public.record_gmail_message(
  p_user_id uuid,
  p_external_message_id text,
  p_subject text,
  p_sender text,
  p_received_at timestamptz,
  p_event_type text,
  p_application_id uuid,
  p_confirmation_reference text,
  p_next_status text,
  p_metadata jsonb
)
returns table(recorded boolean, linked boolean, status_updated boolean)
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_recorded boolean := false;
  v_metadata jsonb;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Service role required';
  end if;
  if p_event_type not in (
    'application_confirmation','interview_invitation','rejection',
    'assessment_invitation','offer','unclassified'
  ) then
    raise exception 'Invalid Gmail event type';
  end if;
  if p_application_id is not null
    or p_next_status is not null
    or coalesce(p_confirmation_reference, '') <> '' then
    raise exception 'Gmail messages are available for manual review only';
  end if;
  v_metadata := jsonb_strip_nulls(jsonb_build_object(
    'match_method', case
      when p_metadata ->> 'match_method' in ('company_and_job_title_candidate', 'unmatched')
        then p_metadata ->> 'match_method'
      else null
    end,
    'review_candidate_application_id', case
      when exists (
        select 1
        from public.applications application
        where application.id::text = (p_metadata ->> 'review_candidate_application_id')
          and application.user_id = p_user_id
      ) then p_metadata ->> 'review_candidate_application_id'
      else null
    end,
    'authentication_evidence', 'unavailable_from_gmail_api',
    'claimed_confirmation_reference',
      nullif(left(coalesce(p_metadata ->> 'claimed_confirmation_reference', ''), 40), '')
  ));

  insert into public.email_events (
    user_id, provider, external_message_id, subject, sender, received_at,
    event_type, application_id, confirmation_reference, metadata
  ) values (
    p_user_id, 'gmail', p_external_message_id, p_subject, p_sender, p_received_at,
    p_event_type, null, '', v_metadata
  )
  on conflict (user_id, provider, external_message_id) do nothing
  returning true into v_recorded;

  if not v_recorded then
    update public.email_events
      set subject = p_subject,
          sender = p_sender,
          received_at = p_received_at,
          event_type = p_event_type,
          application_id = null,
          confirmation_reference = '',
          metadata = v_metadata
    where user_id = p_user_id
      and provider = 'gmail'
      and external_message_id = p_external_message_id;
  end if;

  return query select v_recorded, false, false;
end;
$$;

revoke all on function public.record_gmail_message(
  uuid, text, text, text, timestamptz, text, uuid, text, text, jsonb
) from public, anon, authenticated;
grant execute on function public.record_gmail_message(
  uuid, text, text, text, timestamptz, text, uuid, text, text, jsonb
) to service_role;
