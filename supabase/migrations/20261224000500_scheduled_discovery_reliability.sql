alter table public.job_preferences
  add column if not exists scheduled_claim_id uuid,
  add column if not exists scheduled_claim_expires_at timestamptz;

create index if not exists idx_job_preferences_scheduled_due
  on public.job_preferences(enabled, last_scheduled_at)
  where enabled and search_frequency <> 'Manual campaign';

create or replace function public.claim_scheduled_job_discovery(
  p_user_id uuid,
  p_claim_id uuid,
  p_lease_seconds integer default 180
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_rows integer := 0;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Service role required';
  end if;
  if p_user_id is null or p_claim_id is null
    or p_lease_seconds is null
    or p_lease_seconds < 30 or p_lease_seconds > 600 then
    raise exception 'Invalid scheduled discovery lease duration';
  end if;

  update public.job_preferences
    set scheduled_claim_id = p_claim_id,
        scheduled_claim_expires_at = now() + make_interval(secs => p_lease_seconds)
  where user_id = p_user_id
    and enabled
    and search_frequency <> 'Manual campaign'
    and (
      last_scheduled_at is null
      or       last_scheduled_at <= now() - case search_frequency
        when 'Twice daily' then interval '11 hours'
        when 'Weekly' then interval '6 days'
        else interval '20 hours'
      end
    )
    and (
      scheduled_claim_expires_at is null
      or scheduled_claim_expires_at <= now()
    );
  get diagnostics v_rows = row_count;
  return v_rows = 1;
end;
$$;

create or replace function public.complete_scheduled_job_discovery(
  p_user_id uuid,
  p_claim_id uuid,
  p_completed boolean
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_rows integer := 0;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Service role required';
  end if;
  if p_user_id is null or p_claim_id is null or p_completed is null then
    raise exception 'Invalid scheduled discovery completion';
  end if;

  update public.job_preferences
    set last_scheduled_at = case when p_completed then now() else last_scheduled_at end,
        scheduled_claim_id = null,
        scheduled_claim_expires_at = null
  where user_id = p_user_id
    and scheduled_claim_id = p_claim_id;
  get diagnostics v_rows = row_count;
  return v_rows = 1;
end;
$$;

create or replace function public.create_scheduled_campaign(
  p_user_id uuid,
  p_claim_id uuid,
  p_job_ids uuid[],
  p_daily_application_limit integer,
  p_match_threshold integer,
  p_source_note text,
  p_discovery_errors text
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_campaign_id uuid := gen_random_uuid();
  v_job_count integer := coalesce(cardinality(p_job_ids), 0);
  v_status text;
  v_detail text;
  v_inserted integer;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Service role required';
  end if;
  if p_daily_application_limit is null
    or p_match_threshold is null
    or p_daily_application_limit not between 1 and 100
    or p_match_threshold not between 0 and 100 then
    raise exception 'Invalid scheduled campaign configuration';
  end if;
  if not exists (
    select 1 from public.job_preferences
    where user_id = p_user_id
      and scheduled_claim_id = p_claim_id
      and scheduled_claim_expires_at > now()
    for update
  ) then
    raise exception 'Scheduled discovery claim expired or changed';
  end if;
  if exists (
    select 1 from unnest(coalesce(p_job_ids, '{}'::uuid[])) as job_id
    group by job_id having count(*) > 1
  ) then
    raise exception 'Scheduled campaign contains duplicate job ids';
  end if;
  if (
    select count(*) from public.discovered_jobs
    where user_id = p_user_id and id = any(coalesce(p_job_ids, '{}'::uuid[]))
  ) <> v_job_count then
    raise exception 'Scheduled campaign includes a missing or foreign job';
  end if;

  v_status := case when v_job_count > 0 then 'running' else 'waiting_for_jobs' end;
  v_detail := case
    when v_job_count > 0 then format('Scheduled review campaign queued %s saved job(s). %s', v_job_count, left(coalesce(p_source_note, ''), 1000))
    when coalesce(p_discovery_errors, '') <> '' then 'No matching saved jobs were found. Career feed errors: ' || left(p_discovery_errors, 1500)
    else 'No matching saved jobs were found. No authorized job-board source is connected.'
  end;

  insert into public.agent_campaigns (
    id, user_id, status, current_agent, total_jobs, daily_application_limit, configuration
  ) values (
    v_campaign_id, p_user_id, v_status,
    case when v_job_count > 0 then 'Profile Analysis Agent' else '' end,
    v_job_count, p_daily_application_limit,
    jsonb_build_object(
      'match_threshold', p_match_threshold,
      'mode', 'review',
      'scheduled', true,
      'source_note', left(coalesce(p_source_note, ''), 1000)
    )
  );

  insert into public.agent_tasks (
    campaign_id, user_id, job_id, task_type, agent_name, idempotency_key, input
  )
  select
    v_campaign_id, p_user_id, jobs.id, 'analyze_and_prepare',
    'Profile Analysis Agent',
    v_campaign_id::text || ':' || jobs.id::text || ':scheduled',
    jsonb_build_object('match_threshold', p_match_threshold)
  from public.discovered_jobs jobs
  where jobs.user_id = p_user_id
    and jobs.id = any(coalesce(p_job_ids, '{}'::uuid[]));
  get diagnostics v_inserted = row_count;
  if v_inserted <> v_job_count then
    raise exception 'Scheduled campaign task count changed during creation';
  end if;

  insert into public.agent_execution_logs (
    campaign_id, user_id, agent_name, event, status, detail
  ) values (
    v_campaign_id, p_user_id, 'Campaign Orchestrator',
    'scheduled_campaign_started', v_status, left(v_detail, 2000)
  );

  insert into public.automation_runs (user_id, status, jobs_discovered)
  values (
    p_user_id,
    case when v_status = 'running' then 'Queued' else 'Waiting for jobs' end,
    v_job_count
  );

  update public.job_preferences
    set last_scheduled_at = now(),
        scheduled_claim_id = null,
        scheduled_claim_expires_at = null
  where user_id = p_user_id and scheduled_claim_id = p_claim_id;
  get diagnostics v_inserted = row_count;
  if v_inserted <> 1 then
    raise exception 'Scheduled discovery claim changed before completion';
  end if;

  return v_campaign_id;
end;
$$;

revoke all on function public.claim_scheduled_job_discovery(uuid, uuid, integer)
  from public, anon, authenticated;
grant execute on function public.claim_scheduled_job_discovery(uuid, uuid, integer)
  to service_role;
revoke all on function public.complete_scheduled_job_discovery(uuid, uuid, boolean)
  from public, anon, authenticated;
grant execute on function public.complete_scheduled_job_discovery(uuid, uuid, boolean)
  to service_role;
revoke all on function public.create_scheduled_campaign(uuid, uuid, uuid[], integer, integer, text, text)
  from public, anon, authenticated;
grant execute on function public.create_scheduled_campaign(uuid, uuid, uuid[], integer, integer, text, text)
  to service_role;
