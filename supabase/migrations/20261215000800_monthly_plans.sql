-- Monthly plans: a planned amount for a category in a month, and what really happened against it.
--
-- A month is given as its first day. There is no rollover and there are no envelopes: each month
-- stands alone, and what wasn't spent doesn't move to the next.

create table budget.plan (
  ledger_id uuid not null references budget.ledger on delete cascade,
  category_id uuid not null,
  month date not null check (month between '1900-01-01' and '2999-12-01' and extract(day from month) = 1),
  -- What the person means to spend on an expense category, or to earn on an income one.
  planned_cents bigint not null check (planned_cents between 0 and 10000000000000),
  version int not null default 1,
  updated_at timestamptz not null default now(),
  primary key (category_id, month),
  foreign key (ledger_id, category_id) references budget.category (ledger_id, id)
);
create index on budget.plan (ledger_id, month);

alter table budget.plan enable row level security;
create policy "members read plans" on budget.plan
  for select to authenticated using (ledger_id in (select budget.my_ledger_ids()));
grant select on budget.plan to authenticated;

-- An issue if a date isn't the first day of a month.
create function budget.month_issue(month date, field text) returns jsonb
language sql immutable set search_path = '' as $$
  select case when month is null or month not between '1900-01-01' and '2999-12-01' or extract(day from month) <> 1 then
    budget.issue('invalid-input', 'give a month as its first day, like 2026-03-01.', jsonb_build_array(field))
  end;
$$;

-- Sets planned amounts for a month. `amounts` is a JSON list of
-- { category_id, planned_cents, expected_version }, and only the categories in it change, so one
-- amount or the whole month can be sent. An amount is never deleted: set it to 0.
--
-- expected_version works as it does for a record: leave it out for a category that has no amount
-- in this month yet, and send the version being edited otherwise. If any of them is stale, nothing
-- is saved. Returns { plan: [the rows that were set] }.
create function budget.set_plan(command_id uuid, ledger_id uuid, month date, amounts jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  result jsonb := budget.begin_command(command_id, 'set_plan', jsonb_build_object('ledger_id', ledger_id, 'month', month, 'amounts', amounts));
  parsed jsonb;
  issues jsonb;
begin
  if result is not null then return result; end if;
  if not budget.is_my_ledger(ledger_id) then
    return budget.finish_command(command_id, budget.ledger_not_found());
  end if;

  issues := coalesce(budget.month_issue(month, 'month'), case
    when amounts is null or jsonb_typeof(amounts) <> 'array' or jsonb_array_length(amounts) = 0 then
      budget.issue('invalid-input', 'a plan needs at least one amount.', '["amounts"]')
    when jsonb_array_length(amounts) > 1000 then
      budget.issue('invalid-input', 'a plan can set at most 1000 amounts at a time.', '["amounts"]')
  end);
  if issues is not null then
    return budget.finish_command(command_id, budget.refusal(issues), ledger_id);
  end if;

  begin
    select jsonb_agg(jsonb_build_object(
        'category_id', (a ->> 'category_id')::uuid,
        'planned_cents', trim_scale((a ->> 'planned_cents')::numeric),
        'expected_version', (a ->> 'expected_version')::int
      ) order by n)
      into parsed from jsonb_array_elements(amounts) with ordinality e (a, n);
  exception when data_exception then
    return budget.finish_command(command_id, budget.refusal(
      budget.issue('invalid-input', 'that plan''s amounts couldn''t be read.', '["amounts"]')), ledger_id);
  end;

  -- One at a time per ledger and month, so two devices setting the same amount can't both find it missing.
  perform pg_advisory_xact_lock(hashtextextended('budget.plan ' || ledger_id || ' ' || month, 0));

  select jsonb_agg(budget.issue(p.code, p.message, jsonb_build_array('amounts', n - 1, p.field)) order by n, p.field)
    into issues
    from (
      select a, n, count(*) over (partition by a ->> 'category_id') as uses,
        (select s.version from budget.plan s where s.category_id = (a ->> 'category_id')::uuid and s.month = set_plan.month) as stored_version
      from jsonb_array_elements(parsed) with ordinality e (a, n)
    ) e
    cross join lateral (
      select 'invalid-input', 'pick a category for this amount.', 'category_id'
        where a ->> 'category_id' is null
      union all
      select 'invalid-input', 'a category can have one planned amount in a month.', 'category_id'
        where uses > 1 and a ->> 'category_id' is not null
      union all
      select 'not-found', 'that category no longer exists.', 'category_id'
        where a ->> 'category_id' is not null and not exists (
          select from budget.category c where c.id = (a ->> 'category_id')::uuid and c.ledger_id = set_plan.ledger_id)
      union all
      select 'invalid-input', 'a planned amount is whole cents, from zero to 100 billion.', 'planned_cents'
        where a ->> 'planned_cents' is null or (a ->> 'planned_cents')::numeric % 1 <> 0
          or (a ->> 'planned_cents')::numeric not between 0 and 10000000000000
      union all
      select 'stale', 'this amount was changed somewhere else. check the latest version and try again.', 'expected_version'
        where stored_version is distinct from (a ->> 'expected_version')::int
          and exists (select from budget.category c where c.id = (a ->> 'category_id')::uuid and c.ledger_id = set_plan.ledger_id)
    ) p (code, message, field);
  if issues is not null then
    return budget.finish_command(command_id, budget.refusal(issues), ledger_id);
  end if;

  with saved as (
    insert into budget.plan as p (ledger_id, category_id, month, planned_cents)
      select set_plan.ledger_id, (a ->> 'category_id')::uuid, set_plan.month, (a ->> 'planned_cents')::bigint
      from jsonb_array_elements(parsed) a
    -- By name: "month" here would be read as this function's argument.
    on conflict on constraint plan_pkey do update
      set planned_cents = excluded.planned_cents, version = p.version + 1, updated_at = now()
    returning p.*
  )
  select jsonb_build_object('plan', jsonb_agg(to_jsonb(s) order by s.category_id)) into result from saved s;
  return budget.finish_command(command_id, result, ledger_id);
end $$;
grant execute on function budget.set_plan(uuid, uuid, date, jsonb) to authenticated;

-- Copies one month's plan to another. It fills in the categories that have no amount in to_month
-- yet and leaves the ones that do, so it can't overwrite anything and needs no versions. Archived
-- categories aren't copied. Returns { plan: [the rows it made] }, which is empty when to_month
-- already had them all.
create function budget.copy_plan(command_id uuid, ledger_id uuid, from_month date, to_month date) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  result jsonb := budget.begin_command(command_id, 'copy_plan', jsonb_build_object('ledger_id', ledger_id, 'from_month', from_month, 'to_month', to_month));
  issue jsonb;
begin
  if result is not null then return result; end if;
  if not budget.is_my_ledger(ledger_id) then
    return budget.finish_command(command_id, budget.ledger_not_found());
  end if;

  issue := coalesce(budget.month_issue(from_month, 'from_month'), budget.month_issue(to_month, 'to_month'), case
    when from_month = to_month then
      budget.issue('invalid-input', 'pick a different month to copy to.', '["to_month"]')
    when not exists (select from budget.plan p where p.ledger_id = copy_plan.ledger_id and p.month = copy_plan.from_month) then
      budget.issue('not-found', 'there is no plan for that month to copy.', '["from_month"]')
  end);
  if issue is not null then
    return budget.finish_command(command_id, budget.refusal(issue), ledger_id);
  end if;

  perform pg_advisory_xact_lock(hashtextextended('budget.plan ' || ledger_id || ' ' || to_month, 0));
  with saved as (
    insert into budget.plan (ledger_id, category_id, month, planned_cents)
      select p.ledger_id, p.category_id, copy_plan.to_month, p.planned_cents
      from budget.plan p join budget.category c on c.id = p.category_id
      where p.ledger_id = copy_plan.ledger_id and p.month = copy_plan.from_month and c.archived_at is null
    on conflict (category_id, month) do nothing
    returning *
  )
  select jsonb_build_object('plan', coalesce(jsonb_agg(to_jsonb(s) order by s.category_id), '[]')) into result from saved s;
  return budget.finish_command(command_id, result, ledger_id);
end $$;
grant execute on function budget.copy_plan(uuid, uuid, date, date) to authenticated;

-- Plan against actual for a month: one row for each category that has a planned amount in it or a
-- line dated in it. It runs as the caller.
--
-- actual_cents is the sum of the category's lines dated in the month, up to today, turned so that
-- it reads the way the plan does: money spent for an expense category, money earned for an income
-- one. A refund is a positive line on an expense category, so it lowers what was spent. Transfers
-- and opening balances have no category and never count. Transactions dated after today aren't
-- actual yet. planned_cents is null for a category with lines and no plan.
create function budget.plan_vs_actual(month date)
returns table (ledger_id uuid, month date, category_id uuid, kind text, planned_cents bigint, actual_cents bigint)
language sql stable set search_path = '' as $$
  with span as (
    select date_trunc('month', plan_vs_actual.month::timestamp)::date as first,
      (date_trunc('month', plan_vs_actual.month::timestamp) + interval '1 month' - interval '1 day')::date as last
  ), actual as (
    select l.category_id, sum(l.amount_cents) as cents
    from span
    join budget.txn t on t.date between span.first and span.last and t.deleted_at is null
    join budget.txn_line l on l.txn_id = t.id
    where l.category_id is not null and t.date <= budget.today(t.ledger_id)
    group by l.category_id
  )
  select c.ledger_id, span.first, c.id, c.kind, p.planned_cents,
    (coalesce(a.cents, 0) * case c.kind when 'expense' then -1 else 1 end)::bigint
  from span
  cross join budget.category c
  left join budget.plan p on p.category_id = c.id and p.month = span.first
  left join actual a on a.category_id = c.id
  where p.category_id is not null or a.category_id is not null;
$$;
grant execute on function budget.plan_vs_actual(date) to authenticated;


-- Backup -----------------------------------------------------------------------------------------

create or replace function budget.backup_tables() returns text[]
language sql immutable set search_path = '' as $$
  select array[
    'public.profile', 'budget.ledger', 'budget.ledger_member',
    'budget.account', 'budget.category', 'budget.recurring_rule', 'budget.txn', 'budget.txn_line',
    'budget.occurrence_skip', 'budget.plan', 'budget.command_log', 'budget.export_log'
  ];
$$;

create or replace function budget.backup_version() returns int
language sql immutable set search_path = '' as $$
  select 4;
$$;
