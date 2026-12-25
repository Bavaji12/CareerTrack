-- Durable single-use task instruction claims for the isolated browser runner.
-- This migration is forward-only and must be applied only after reviewed history reconciliation.

create table if not exists public.application_execution_task_nonces (
  nonce uuid primary key,
  task_id uuid not null references public.application_execution_tasks(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  expires_at timestamptz not null,
  claimed_at timestamptz not null default now()
);

create index if not exists idx_application_execution_task_nonces_expiry
  on public.application_execution_task_nonces(expires_at);

alter table public.application_execution_task_nonces enable row level security;
revoke all on public.application_execution_task_nonces from public, anon, authenticated;
grant all on public.application_execution_task_nonces to service_role;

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
set search_path = public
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

  if not exists (
    select 1
    from public.application_execution_tasks task
    where task.id = p_task_id
      and task.user_id = p_user_id
      and task.status = 'running'
      and task.action in ('prepare', 'submit')
      and task.locked_by = p_worker_id
      and task.locked_at >= now() - interval '5 minutes'
      and task.locked_at <= now()
      and task.attempts between 1 and task.max_attempts
  ) then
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
