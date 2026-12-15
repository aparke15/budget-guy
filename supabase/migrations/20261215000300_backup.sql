-- Backup and restore. Only service_role can run these, from a scheduled job or by hand.

-- When each export ran, so the app can show the last backup time.
create table budget.export_log (
  id uuid primary key default gen_random_uuid(),
  exported_at timestamptz not null default now(),
  schema_version int not null
);
alter table budget.export_log enable row level security;
create policy "everyone signed in sees when backups ran" on budget.export_log
  for select to authenticated using (true);
grant select on budget.export_log to authenticated;

-- What a backup holds, parents before children. A migration that adds a budget table replaces this
-- with the longer list. A migration that changes any of these tables raises backup_version().
create function budget.backup_tables() returns text[]
language sql immutable set search_path = '' as $$
  select array['public.profile', 'budget.ledger', 'budget.ledger_member', 'budget.command_log', 'budget.export_log'];
$$;

create function budget.backup_version() returns int
language sql immutable set search_path = '' as $$
  select 1;
$$;

-- Every row of those tables: { schema_version, exported_at, tables: { "budget.ledger": [...] } }.
-- Logins live in Supabase's auth schema and aren't included, only their ids.
create function budget.export_all() returns jsonb
language plpgsql security definer set search_path = '' set timezone = 'UTC' as $$
declare
  members text;
  tables jsonb;
begin
  insert into budget.export_log (schema_version) values (budget.backup_version());

  -- One statement reads every table, so a command that finishes meanwhile is in all of them or none.
  select string_agg(format('%L, (select coalesce(jsonb_agg(to_jsonb(r)), ''[]'') from %s r)', name, name::regclass), ', ')
    into members from unnest(budget.backup_tables()) name;
  execute format('select jsonb_build_object(%s)', members) into tables;

  return jsonb_build_object('schema_version', budget.backup_version(), 'exported_at', now(), 'tables', tables);
end $$;
grant execute on function budget.export_all() to service_role;

-- Loads an export into an empty database, all of it or nothing, and returns the number of rows per
-- table. The same logins have to exist first, with the same ids.
create function budget.restore_all(payload jsonb) returns jsonb
language plpgsql security definer set search_path = '' set timezone = 'UTC' as $$
declare
  wanted text[] := budget.backup_tables();
  name text;
  has_rows boolean;
  columns text[];
  missing text;
  loaded bigint;
  counts jsonb := '{}';
begin
  if payload ->> 'schema_version' is distinct from budget.backup_version()::text then
    raise exception 'this backup has schema version %, and the database has %.', coalesce(payload ->> 'schema_version', 'none'), budget.backup_version()
      using hint = 'Restore into a database migrated to the same version, then apply the later migrations.';
  end if;
  if jsonb_typeof(payload -> 'tables') is distinct from 'object'
    or (select array_agg(k order by k) from jsonb_object_keys(payload -> 'tables') k)
      is distinct from (select array_agg(t order by t) from unnest(wanted) t) then
    raise exception 'this backup doesn''t hold the tables it should: %.', array_to_string(wanted, ', ');
  end if;

  foreach name in array wanted loop
    execute format('select exists (select from %s)', name::regclass) into has_rows;
    if has_rows then
      raise exception 'a backup can only be restored into an empty database, and % has rows.', name;
    end if;

    -- The insert below would drop a value whose column is gone, and leave a new column empty.
    select array_agg(a.attname::text order by a.attname::text collate "C") into columns
      from pg_catalog.pg_attribute a where a.attrelid = name::regclass and a.attnum > 0 and not a.attisdropped;
    if exists (
      select from jsonb_array_elements(payload -> 'tables' -> name) r
      where (select array_agg(k order by k collate "C") from jsonb_object_keys(r) k) is distinct from columns
    ) then
      raise exception 'this backup has rows of % that don''t match its columns: %.', name, array_to_string(columns, ', ')
        using hint = 'The table changed after the backup was made. Restore before applying the migration that changed it.';
    end if;
  end loop;

  select string_agg(distinct r ->> 'user_id', ', ') into missing
    from jsonb_each(payload -> 'tables') t, jsonb_array_elements(t.value) r
    where r ? 'user_id' and not exists (select from auth.users u where u.id::text = r ->> 'user_id');
  if missing is not null then
    raise exception 'create these logins first, with the same ids: %.', missing;
  end if;

  foreach name in array wanted loop
    execute format('insert into %1$s select * from jsonb_populate_recordset(null::%1$s, $1)', name::regclass)
      using payload -> 'tables' -> name;
    get diagnostics loaded = row_count;
    counts := counts || jsonb_build_object(name, loaded);
  end loop;
  return counts;
end $$;
grant execute on function budget.restore_all(jsonb) to service_role;
