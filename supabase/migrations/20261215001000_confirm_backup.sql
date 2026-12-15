-- When a backup was stored, and not only read. export_all() can't know: it records its run while the
-- rows are still on their way, and everything after that can fail.

alter table budget.export_log add column stored_at timestamptz;

-- Says that the export made at `exported_at` is safely stored. The app's "last backup" is the newest
-- one with a stored_at. Saying it again changes nothing, so the job can when it isn't sure it did.
create function budget.confirm_export(exported_at timestamptz) returns void
language plpgsql security definer set search_path = '' set timezone = 'UTC' as $$
begin
  update budget.export_log e set stored_at = coalesce(e.stored_at, now()) where e.exported_at = confirm_export.exported_at;
  if not found then
    raise exception 'no export was made at %.', coalesce(exported_at::text, 'an unknown time');
  end if;
end $$;
grant execute on function budget.confirm_export(timestamptz) to service_role;

create or replace function budget.backup_version() returns int
language sql immutable set search_path = '' as $$
  select 5;
$$;
