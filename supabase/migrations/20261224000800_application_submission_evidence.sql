-- Forward-only evidence guard for application submission statuses.
-- This migration changes no existing application rows.
-- It only rejects future insert/update operations that omit submission evidence.

create or replace function public.require_application_submission_evidence()
returns trigger
language plpgsql
security invoker
set search_path = pg_catalog, pg_temp
as $$
begin
  if pg_catalog.lower(pg_catalog.btrim(coalesce(new.current_status, '')))
      in ('applied', 'application submitted')
    and (
      pg_catalog.length(pg_catalog.btrim(coalesce(new.application_id, ''))) not between 3 and 120
      or pg_catalog.lower(pg_catalog.btrim(coalesce(new.application_id, '')))
        in ('n/a','na','unknown','tbd','none','test','sample','placeholder','-')
    )
  then
    raise exception 'A verified application confirmation/reference is required';
  end if;
  return new;
end;
$$;

revoke all on function public.require_application_submission_evidence()
  from public, anon, authenticated;

drop trigger if exists trg_require_application_submission_evidence
  on public.applications;
create trigger trg_require_application_submission_evidence
  before insert or update of current_status, application_id
  on public.applications
  for each row
  execute function public.require_application_submission_evidence();
