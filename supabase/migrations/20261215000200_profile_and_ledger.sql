-- The shared profile, and the base of the budget app: who owns which ledger, and how commands run.
--
-- How every app schema works:
--   * People read tables and views directly. Row-level security decides which rows.
--   * People write only through commands: functions that run as their owner, check membership,
--     and return the new rows or { "issues": [{ "code", "message", "path" }] }.
--   * Data hangs off auth.users, so deleting a login deletes it. See public.delete_account().

create table public.profile (
  user_id uuid primary key references auth.users on delete cascade,
  theme jsonb check (jsonb_typeof(theme) = 'object'),
  updated_at timestamptz not null default now()
);

alter table public.profile enable row level security;
create policy "people read their own profile" on public.profile
  for select to authenticated using (user_id = (select auth.uid()));
grant select on public.profile to authenticated;

-- Removes the caller's login. Every app's rows go with it: they reference auth.users with
-- "on delete cascade", directly or through something that does.
create function public.delete_account() returns void
language sql security definer set search_path = '' as $$
  delete from auth.users where id = auth.uid();
$$;
grant execute on function public.delete_account() to authenticated;


create schema budget;
grant usage on schema budget to authenticated, service_role;

create table budget.ledger (
  id uuid primary key,
  name text not null check (btrim(name) <> ''),
  currency text not null default 'USD' check (currency ~ '^[A-Z]{3}$'),
  time_zone text not null,
  created_at timestamptz not null default now()
);

create table budget.ledger_member (
  ledger_id uuid not null references budget.ledger on delete cascade,
  user_id uuid not null references auth.users on delete cascade,
  role text not null default 'owner' check (role in ('owner', 'editor')),
  primary key (ledger_id, user_id)
);
create index on budget.ledger_member (user_id);

-- The membership check. Policies and commands both use it. It runs as its owner because a policy
-- on ledger_member can't read ledger_member itself.
create function budget.my_ledger_ids() returns setof uuid
language sql stable security definer set search_path = '' as $$
  select ledger_id from budget.ledger_member where user_id = auth.uid();
$$;
grant execute on function budget.my_ledger_ids() to authenticated;

alter table budget.ledger enable row level security;
create policy "members read their ledger" on budget.ledger
  for select to authenticated using (id in (select budget.my_ledger_ids()));
grant select on budget.ledger to authenticated;

alter table budget.ledger_member enable row level security;
create policy "members see who shares their ledger" on budget.ledger_member
  for select to authenticated using (ledger_id in (select budget.my_ledger_ids()));
grant select on budget.ledger_member to authenticated;

-- A ledger goes when its last owner does, however that happens: delete_account(), or someone
-- deleting the login in the Supabase dashboard. It waits for the end of the transaction, so
-- ownership can be handed over in one.
create function budget.delete_ownerless_ledger() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  -- One at a time, or two owners leaving at once would each still see the other.
  perform from budget.ledger l where l.id = old.ledger_id for update;
  delete from budget.ledger l
  where l.id = old.ledger_id
    and not exists (select from budget.ledger_member m where m.ledger_id = l.id and m.role = 'owner');
  return null;
end $$;

create constraint trigger ownerless_ledger after delete on budget.ledger_member
  deferrable initially deferred for each row execute function budget.delete_ownerless_ledger();


-- Commands ---------------------------------------------------------------------------------------

-- What each command answered. An offline client sends a command again when it didn't hear back, and
-- gets the first answer instead of running it twice. Refusals are kept too: a refused command stays
-- refused, and trying again means a new command. Nobody reads this table directly.
create table budget.command_log (
  user_id uuid not null references auth.users on delete cascade,
  command_id uuid not null,
  -- Set when the result holds a ledger's rows, so they are deleted with the ledger.
  ledger_id uuid references budget.ledger on delete cascade,
  command text not null,
  -- Tells a resend from an id that was reused for a different change. See begin_command.
  args_hash text not null,
  result jsonb,
  created_at timestamptz not null default now(),
  primary key (user_id, command_id)
);
create index on budget.command_log (ledger_id);
alter table budget.command_log enable row level security;

create function budget.issue(code text, message text, path jsonb default null) returns jsonb
language sql immutable set search_path = '' as $$
  select jsonb_strip_nulls(jsonb_build_object('code', code, 'message', message, 'path', path));
$$;

create function budget.refusal(issues jsonb) returns jsonb
language sql immutable set search_path = '' as $$
  select jsonb_build_object('issues', case jsonb_typeof(issues) when 'array' then issues else jsonb_build_array(issues) end);
$$;

create function budget.signed_in_user() returns uuid
language plpgsql stable set search_path = '' as $$
declare
  caller uuid := auth.uid();
begin
  if caller is null then
    raise insufficient_privilege using message = 'sign in first.';
  end if;
  -- A token outlives the login it was made for by up to an hour.
  if not exists (select from auth.users u where u.id = caller) then
    raise insufficient_privilege using message = 'this login no longer exists.';
  end if;
  return caller;
end $$;

-- The first line of every command. Returns null when the command should run, or else the result to
-- return right away. If the same command is still running in another request, this waits for it.
--
-- `args` holds every other argument, by name. An id that comes back with different ones isn't a
-- resend, and answering it with the first result would lose the change while reporting it saved. An
-- argument that is null counts the same as one left out, so a command can gain an optional one later
-- without refusing resends from before.
create function budget.begin_command(command_id uuid, command text, args jsonb) returns jsonb
language plpgsql set search_path = '' as $$
declare
  caller uuid := budget.signed_in_user();
  hash text := encode(sha256(convert_to(jsonb_strip_nulls(args)::text, 'UTF8')), 'hex');
  earlier budget.command_log;
begin
  insert into budget.command_log (user_id, command_id, command, args_hash)
    values (caller, begin_command.command_id, begin_command.command, hash)
    on conflict do nothing;
  if found then return null; end if;

  select * into earlier from budget.command_log l
    where l.user_id = caller and l.command_id = begin_command.command_id;
  if (earlier.command, earlier.args_hash) is distinct from (begin_command.command, hash) then
    return budget.refusal(budget.issue('invalid-input', 'this command id was already used for something else.', '["command_id"]'));
  end if;
  return earlier.result;
end $$;

-- The last line of every command: keeps the result and returns it. Pass the ledger unless the
-- caller isn't a member of it.
create function budget.finish_command(command_id uuid, result jsonb, ledger_id uuid default null) returns jsonb
language plpgsql set search_path = '' as $$
begin
  update budget.command_log l
    set result = finish_command.result, ledger_id = finish_command.ledger_id
    where l.user_id = auth.uid() and l.command_id = finish_command.command_id;
  return result;
end $$;


-- Returns the caller's own ledger, and makes it the first time. It carries no command id because
-- calling it again is already harmless. The time zone is only used when the ledger is made, so
-- opening the app while travelling doesn't change what "today" means. The server makes this one id:
-- two devices signing in for the first time would each bring their own.
create function budget.ensure_ledger(time_zone text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  caller uuid := budget.signed_in_user();
  mine budget.ledger;
begin
  -- One call at a time per person. The second one waits here, then finds the first one's ledger.
  perform pg_advisory_xact_lock(hashtextextended('budget.ensure_ledger ' || caller, 0));

  select l.* into mine from budget.ledger l
    join budget.ledger_member m on m.ledger_id = l.id
    where m.user_id = caller and m.role = 'owner'
    order by l.created_at, l.id limit 1;

  if not found then
    if not exists (select from pg_catalog.pg_timezone_names z where z.name = ensure_ledger.time_zone) then
      return budget.refusal(budget.issue('invalid-input', 'that time zone isn''t one we know.', '["time_zone"]'));
    end if;
    insert into budget.ledger (id, name, time_zone)
      values (gen_random_uuid(), 'my budget', ensure_ledger.time_zone)
      returning * into mine;
    insert into budget.ledger_member (ledger_id, user_id, role) values (mine.id, caller, 'owner');
  end if;

  return jsonb_build_object('ledger', to_jsonb(mine));
end $$;
grant execute on function budget.ensure_ledger(text) to authenticated;

-- Deletes the ledgers the caller owns, with everything in them, and keeps the login. It needs a
-- command id: without one, a resend that arrives after a fresh start would delete the new ledger.
-- A ledger with a second owner goes for both. Nothing can add one yet. Decide whether that's right
-- before something can: delete_account() leaves such a ledger to the other owner.
create function budget.delete_budget_data(command_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  result jsonb := budget.begin_command(command_id, 'delete_budget_data', '{}');
begin
  if result is not null then return result; end if;

  with deleted as (
    delete from budget.ledger l
    using budget.ledger_member m
    where m.ledger_id = l.id and m.user_id = auth.uid() and m.role = 'owner'
    returning l.id
  )
  select jsonb_build_object('deleted_ledgers', coalesce(jsonb_agg(id), '[]')) into result from deleted;
  return budget.finish_command(command_id, result);
end $$;
grant execute on function budget.delete_budget_data(uuid) to authenticated;
