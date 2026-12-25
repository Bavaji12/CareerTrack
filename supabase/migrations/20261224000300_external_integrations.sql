-- External sources and server-only OAuth credential storage.
-- Existing job and application data is preserved.

alter table public.discovered_jobs
  add column if not exists canonical_url text;

alter table public.connected_accounts
  add column if not exists last_attempted_at timestamptz;

create unique index if not exists idx_discovered_jobs_user_canonical_url
  on public.discovered_jobs(user_id, canonical_url)
  where canonical_url is not null and canonical_url <> '';

create table if not exists public.oauth_credentials (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  provider text not null,
  account_identifier text not null default '',
  encrypted_refresh_token text not null,
  refresh_token_iv text not null,
  authorized_scopes text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(user_id, provider)
);

create table if not exists public.oauth_states (
  state_hash text primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  provider text not null,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);

create index if not exists idx_oauth_states_expiry on public.oauth_states(expires_at);
create index if not exists idx_oauth_credentials_user on public.oauth_credentials(user_id, provider);
create unique index if not exists idx_application_confirmations_gmail_unique
  on public.application_confirmations(user_id, application_id, confirmation_reference)
  where source = 'gmail' and confirmation_reference <> '';

drop trigger if exists trg_oauth_credentials_updated_at on public.oauth_credentials;
create trigger trg_oauth_credentials_updated_at before update on public.oauth_credentials
  for each row execute function public.set_updated_at();

alter table public.oauth_credentials enable row level security;
alter table public.oauth_states enable row level security;

revoke all on public.oauth_credentials, public.oauth_states from anon, authenticated;
grant all on public.oauth_credentials, public.oauth_states to service_role;

create or replace function public.consume_oauth_state(p_state_hash text)
returns table(user_id uuid, provider text)
language plpgsql
security definer
set search_path = public
as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Service role required';
  end if;

  return query
  delete from public.oauth_states state
  where state.state_hash = p_state_hash
    and state.expires_at > now()
  returning state.user_id, state.provider;
end;
$$;

revoke all on function public.consume_oauth_state(text) from public, anon, authenticated;
grant execute on function public.consume_oauth_state(text) to service_role;

create or replace function public.claim_connected_account_sync(
  p_user_id uuid,
  p_provider text,
  p_interval_seconds integer,
  p_connection_method text
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  claimed boolean := false;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Service role required';
  end if;
  if p_provider not in ('gmail', 'company_careers')
    or p_interval_seconds < 1
    or p_interval_seconds > 3600 then
    raise exception 'Invalid connection sync claim';
  end if;

  insert into public.connected_accounts as existing (
    user_id, provider, connection_method, connection_status,
    integration_available, last_attempted_at
  ) values (
    p_user_id, p_provider, p_connection_method, 'pending', true, now()
  )
  on conflict (user_id, provider) do update
    set last_attempted_at = now()
    where existing.last_attempted_at is null
      or existing.last_attempted_at
        < now() - make_interval(secs => p_interval_seconds)
  returning true into claimed;

  return coalesce(claimed, false);
end;
$$;

revoke all on function public.claim_connected_account_sync(uuid, text, integer, text)
  from public, anon, authenticated;
grant execute on function public.claim_connected_account_sync(uuid, text, integer, text)
  to service_role;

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
set search_path = public
as $$
declare
  v_recorded boolean := false;
  v_status_updated boolean := false;
  v_previous_status text;
  v_previous_rank integer;
  v_next_rank integer;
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
  if p_next_status is not null and p_next_status not in (
    'Application Submitted','Interview Scheduled','Assessment Received',
    'Rejected','Offer Received'
  ) then
    raise exception 'Invalid Gmail application status';
  end if;
  if p_application_id is not null and not exists (
    select 1 from public.applications
    where id = p_application_id and user_id = p_user_id
  ) then
    raise exception 'Application does not belong to this user';
  end if;

  insert into public.email_events (
    user_id, provider, external_message_id, subject, sender, received_at,
    event_type, application_id, confirmation_reference, metadata
  ) values (
    p_user_id, 'gmail', p_external_message_id, p_subject, p_sender, p_received_at,
    p_event_type, p_application_id, p_confirmation_reference, coalesce(p_metadata, '{}'::jsonb)
  )
  on conflict (user_id, provider, external_message_id) do nothing
  returning true into v_recorded;

  if not v_recorded then
    update public.email_events
      set subject = p_subject,
          sender = p_sender,
          received_at = p_received_at,
          event_type = p_event_type,
          application_id = p_application_id,
          confirmation_reference = p_confirmation_reference,
          metadata = coalesce(p_metadata, '{}'::jsonb)
    where user_id = p_user_id
      and provider = 'gmail'
      and external_message_id = p_external_message_id;
  end if;

  if p_application_id is not null and p_event_type = 'application_confirmation'
    and coalesce(p_confirmation_reference, '') <> '' then
    insert into public.application_confirmations (
      user_id, application_id, source, confirmation_reference, received_at, verified, metadata
    ) values (
      p_user_id, p_application_id, 'gmail', p_confirmation_reference, p_received_at, true,
      jsonb_build_object('external_message_id', p_external_message_id)
    )
    on conflict (user_id, application_id, confirmation_reference)
      where source = 'gmail' and confirmation_reference <> ''
      do nothing;
  end if;

  if p_application_id is not null and p_next_status is not null then
    select current_status into v_previous_status
    from public.applications
    where id = p_application_id and user_id = p_user_id
    for update;

    v_previous_rank := case v_previous_status
      when 'Interested' then 0
      when 'Applied' then 1
      when 'Waiting for Response' then 1
      when 'Application Submitted' then 2
      when 'Assessment Received' then 3
      when 'Assessment Scheduled' then 4
      when 'Assessment Completed' then 5
      when 'Assessment Cleared' then 6
      when 'Resume Shortlisted' then 6
      when 'Interview Scheduled' then 7
      when 'Technical Round 1' then 8
      when 'Technical Round 2' then 9
      when 'Technical Round 3' then 10
      when 'Managerial Round' then 11
      when 'HR Round' then 12
      when 'Final Interview' then 13
      when 'Offer Received' then 14
      when 'Selected / Hired' then 15
      when 'Rejected' then 15
      when 'Withdrawn' then 15
      else 100
    end;
    v_next_rank := case p_next_status
      when 'Application Submitted' then 2
      when 'Assessment Received' then 3
      when 'Interview Scheduled' then 7
      when 'Offer Received' then 14
      when 'Rejected' then 15
      else 100
    end;

    if p_next_status = 'Rejected' then
      v_status_updated := v_previous_status not in ('Offer Received','Selected / Hired','Rejected','Withdrawn');
    else
      v_status_updated := v_next_rank < 100 and v_next_rank > v_previous_rank;
    end if;

    if v_status_updated then
      update public.applications
        set current_status = p_next_status
      where id = p_application_id and user_id = p_user_id;

      insert into public.application_status_history (
        application_id, user_id, previous_status, new_status, note
      ) values (
        p_application_id, p_user_id, v_previous_status, p_next_status,
        'Status updated from a matched Gmail message. No email was sent.'
      );
    end if;
  end if;

  return query select v_recorded, p_application_id is not null, v_status_updated;
end;
$$;

revoke all on function public.record_gmail_message(
  uuid, text, text, text, timestamptz, text, uuid, text, text, jsonb
) from public, anon, authenticated;
grant execute on function public.record_gmail_message(
  uuid, text, text, text, timestamptz, text, uuid, text, text, jsonb
) to service_role;

create or replace function public.disconnect_gmail_account(
  p_user_id uuid,
  p_integration_available boolean
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Service role required';
  end if;

  delete from public.oauth_credentials
  where user_id = p_user_id and provider = 'gmail';

  insert into public.connected_accounts (
    user_id, provider, account_identifier, connection_method, connection_status,
    integration_available, last_synced_at, last_attempted_at, health_message,
    error_status, authorized_scopes
  ) values (
    p_user_id, 'gmail', '', 'google_oauth', 'not_connected',
    coalesce(p_integration_available, false), null, null, '', '', '{}'
  )
  on conflict (user_id, provider) do update
    set account_identifier = '',
        connection_status = 'not_connected',
        integration_available = coalesce(p_integration_available, false),
        last_synced_at = null,
        last_attempted_at = null,
        health_message = '',
        error_status = '',
        authorized_scopes = '{}';
end;
$$;

revoke all on function public.disconnect_gmail_account(uuid, boolean)
  from public, anon, authenticated;
grant execute on function public.disconnect_gmail_account(uuid, boolean)
  to service_role;

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
    and not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public'
        and tablename = 'connected_accounts'
    ) then
    alter publication supabase_realtime add table public.connected_accounts;
  end if;
end $$;
