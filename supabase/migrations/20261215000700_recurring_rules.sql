-- Recurring rules, and what they say is coming.
--
-- A rule belongs to an account and says what should happen there and when. Each date it falls on is
-- an occurrence. Occurrences are worked out from the rule every time and never stored. One is
-- pending until it is posted, which makes a transaction carrying the rule and the occurrence date,
-- or skipped, which makes a row in occurrence_skip.
--
-- Editing a rule changes what is worked out from then on. Transactions it already made are not
-- touched. Changing when a rule repeats works out every date again from start_date, and the dates
-- that weren't posted under the old schedule show as overdue. Move start_date forward in the same
-- edit to leave them behind.
--
-- What the reads return is written down in supabase/README.md.

create table budget.recurring_rule (
  id uuid primary key,
  ledger_id uuid not null references budget.ledger on delete cascade,
  -- The account it belongs to. A transfer takes the money from here.
  account_id uuid not null,
  kind text not null check (kind in ('standard', 'transfer')),
  to_account_id uuid,
  category_id uuid,
  name text not null check (budget.clean(name) is not null and char_length(name) <= 200),
  payee text check (char_length(payee) <= 200),
  -- Negative is money out. A transfer's amount is always positive: it leaves account_id and
  -- arrives in to_account_id.
  amount_cents bigint not null check (amount_cents <> 0 and abs(amount_cents) <= 10000000000000),
  frequency text not null check (frequency in ('weekly', 'biweekly', 'monthly', 'yearly')),
  day_of_month int check (day_of_month between 1 and 31),
  -- 0 is Sunday, as in JavaScript.
  day_of_week int check (day_of_week between 0 and 6),
  start_date date not null check (start_date between '1900-01-01' and '2999-12-31'),
  -- The last date it can fall on. Stopping a rule sets this.
  end_date date check (end_date between start_date and '2999-12-31'),
  posting text not null default 'confirm' check (posting in ('confirm', 'auto')),
  -- A removed rule has no occurrences. The row stays, because its transactions still point at it.
  removed_at timestamptz,
  version int not null default 1,
  updated_at timestamptz not null default now(),
  check (case kind
    when 'standard' then category_id is not null and to_account_id is null
    else to_account_id is not null and to_account_id <> account_id and category_id is null and payee is null and amount_cents > 0
  end),
  check ((day_of_month is not null) = (frequency = 'monthly')),
  check ((day_of_week is not null) = (frequency in ('weekly', 'biweekly'))),
  unique (ledger_id, id),
  foreign key (ledger_id, account_id) references budget.account (ledger_id, id),
  foreign key (ledger_id, to_account_id) references budget.account (ledger_id, id),
  foreign key (ledger_id, category_id) references budget.category (ledger_id, id)
);
create index on budget.recurring_rule (ledger_id);
create index on budget.recurring_rule (account_id);
create index on budget.recurring_rule (to_account_id);
create index on budget.recurring_rule (category_id);

create table budget.occurrence_skip (
  ledger_id uuid not null references budget.ledger on delete cascade,
  rule_id uuid not null,
  occurrence_date date not null,
  created_at timestamptz not null default now(),
  primary key (rule_id, occurrence_date),
  foreign key (ledger_id, rule_id) references budget.recurring_rule (ledger_id, id) on delete cascade
);
create index on budget.occurrence_skip (ledger_id);

alter table budget.recurring_rule enable row level security;
alter table budget.occurrence_skip enable row level security;
create policy "members read recurring rules" on budget.recurring_rule
  for select to authenticated using (ledger_id in (select budget.my_ledger_ids()));
create policy "members read skipped occurrences" on budget.occurrence_skip
  for select to authenticated using (ledger_id in (select budget.my_ledger_ids()));
grant select on budget.recurring_rule, budget.occurrence_skip to authenticated;

-- A posted transaction says which occurrence it is. occurrence_date is the date the rule fell on,
-- and it stays when the transaction's own date is changed.
alter table budget.txn
  add column rule_id uuid,
  add column occurrence_date date,
  add constraint txn_occurrence check ((rule_id is null) = (occurrence_date is null)),
  add constraint txn_rule foreign key (ledger_id, rule_id) references budget.recurring_rule (ledger_id, id);
-- Each occurrence is posted once, whoever tries and however many times. A deleted transaction
-- doesn't count, so deleting one makes its occurrence pending again.
create unique index txn_occurrence_once on budget.txn (rule_id, occurrence_date) where deleted_at is null;
create index on budget.txn (rule_id, occurrence_date) where deleted_at is not null;


-- Dates -------------------------------------------------------------------------------------------

-- The dates a rule falls on from from_date to to_date, both included. Use '-infinity' to start at
-- the rule's own start. It looks only at the schedule: not at removed_at, and not at what was
-- posted or skipped.
--   weekly, biweekly: every 7 or 14 days from the first day_of_week on or after start_date.
--   monthly: on day_of_month, or the last day of a month that is shorter.
--   yearly: on start_date's month and day. One that starts on 29 February falls on 28 February in
--     other years.
create function budget.rule_dates(rule budget.recurring_rule, from_date date, to_date date) returns setof date
language sql immutable set search_path = '' as $$
  with span as (
    select greatest(from_date, (rule).start_date) as first, least(to_date, (rule).end_date, date '2999-12-31') as last
    where from_date is not null and to_date is not null
  ), weekly as (
    select (rule).start_date + ((rule).day_of_week - extract(dow from (rule).start_date)::int + 7) % 7 as anchor,
      case (rule).frequency when 'weekly' then 7 else 14 end as step
  )
  select d
  from span cross join lateral (
    select w.anchor + n * w.step
      from weekly w, generate_series(greatest(0, ceil((span.first - w.anchor)::numeric / w.step))::int, floor((span.last - w.anchor)::numeric / w.step)::int) n
      where (rule).frequency in ('weekly', 'biweekly')
    union all
    select least(m::date + ((rule).day_of_month - 1), (m + interval '1 month' - interval '1 day')::date)
      from generate_series(date_trunc('month', span.first::timestamp), span.last::timestamp, interval '1 month') m
      where (rule).frequency = 'monthly'
    union all
    select least(m + (extract(day from (rule).start_date)::int - 1), (m + interval '1 month' - interval '1 day')::date)
      from generate_series(extract(year from span.first)::int, extract(year from span.last)::int) y,
        make_date(y, extract(month from (rule).start_date)::int, 1) m
      where (rule).frequency = 'yearly'
  ) dates (d)
  where d between span.first and span.last
  order by d;
$$;
grant execute on function budget.rule_dates(budget.recurring_rule, date, date) to authenticated;

-- An id for a row the server makes, shaped like the app's: a UUIDv7, which sorts by time.
create function budget.new_id() returns uuid
language sql volatile set search_path = '' as $$
  select encode(
    set_bit(set_bit(
      overlay(uuid_send(gen_random_uuid()) placing substring(int8send(floor(extract(epoch from clock_timestamp()) * 1000)::bigint) from 3) from 1 for 6),
      52, 1), 53, 1),
    'hex')::uuid;
$$;


-- Rules -------------------------------------------------------------------------------------------

-- Like the other saves: the whole record, with expected_version left out to create it. `posting`
-- left out is 'confirm'. Unlike them it returns every issue it finds, for a form with many fields.
create function budget.save_rule(
  command_id uuid, ledger_id uuid, id uuid, account_id uuid, kind text, name text, amount_cents bigint,
  frequency text, start_date date,
  to_account_id uuid default null, category_id uuid default null, payee text default null,
  day_of_month int default null, day_of_week int default null, end_date date default null,
  posting text default null, expected_version int default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  result jsonb := budget.begin_command(command_id, 'save_rule', jsonb_build_object(
    'ledger_id', ledger_id, 'id', id, 'account_id', account_id, 'kind', kind, 'name', name, 'amount_cents', amount_cents,
    'frequency', frequency, 'start_date', start_date, 'to_account_id', to_account_id, 'category_id', category_id,
    'payee', payee, 'day_of_month', day_of_month, 'day_of_week', day_of_week, 'end_date', end_date,
    'posting', posting, 'expected_version', expected_version));
  clean_name text := budget.clean(name);
  clean_payee text := budget.clean(payee);
  how text := coalesce(posting, 'confirm');
  stored budget.recurring_rule;
  issues jsonb;
begin
  if result is not null then return result; end if;
  if not budget.is_my_ledger(ledger_id) then
    return budget.finish_command(command_id, budget.ledger_not_found());
  end if;

  select * into stored from budget.recurring_rule r
    where r.id = save_rule.id and r.ledger_id = save_rule.ledger_id for update;
  issues := coalesce(budget.version_issue('recurring rule', stored.version, expected_version), case
    when id is null then
      budget.issue('invalid-input', 'a recurring rule needs an id.', '["id"]')
    when stored.id is null and exists (select from budget.recurring_rule r where r.id = save_rule.id) then
      budget.issue('invalid-input', 'that id is already in use.', '["id"]')
    when stored.removed_at is not null then
      budget.issue('not-found', 'this recurring rule was removed.')
  end);
  if issues is null then
    select jsonb_agg(i order by n) into issues
    from unnest(array[
      case when clean_name is null then
        budget.issue('invalid-input', 'a recurring rule needs a name.', '["name"]')
      end,
      budget.length_issue(clean_name, 'name'),
      budget.length_issue(clean_payee, 'payee'),
      case when kind is null or kind not in ('standard', 'transfer') then
        budget.issue('invalid-input', 'pick whether this repeats as a transaction or as a transfer.', '["kind"]')
      end,
      case
        when account_id is null then
          budget.issue('invalid-input', 'a recurring rule needs an account.', '["account_id"]')
        when not exists (select from budget.account a where a.id = save_rule.account_id and a.ledger_id = save_rule.ledger_id) then
          budget.issue('not-found', 'that account no longer exists.', '["account_id"]')
      end,
      case
        when kind = 'standard' and to_account_id is not null then
          budget.issue('invalid-input', 'only recurring transfers can have a destination account.', '["to_account_id"]')
        when kind = 'transfer' and to_account_id is null then
          budget.issue('invalid-input', 'pick the account this recurring transfer goes to.', '["to_account_id"]')
        when kind = 'transfer' and to_account_id = account_id then
          budget.issue('invalid-input', 'a recurring transfer needs two different accounts.', '["to_account_id"]')
        when kind = 'transfer' and not exists (select from budget.account a where a.id = save_rule.to_account_id and a.ledger_id = save_rule.ledger_id) then
          budget.issue('not-found', 'that account no longer exists.', '["to_account_id"]')
      end,
      case
        when kind = 'standard' and category_id is null then
          budget.issue('invalid-input', 'pick a category for this recurring transaction.', '["category_id"]')
        when kind = 'transfer' and category_id is not null then
          budget.issue('invalid-input', 'a recurring transfer can''t have a category.', '["category_id"]')
        when kind = 'standard' and not exists (select from budget.category c where c.id = save_rule.category_id and c.ledger_id = save_rule.ledger_id) then
          budget.issue('not-found', 'that category no longer exists.', '["category_id"]')
      end,
      case when kind = 'transfer' and clean_payee is not null then
        budget.issue('invalid-input', 'a recurring transfer can''t have a payee.', '["payee"]')
      end,
      case
        when amount_cents is null or amount_cents = 0 then
          budget.issue('invalid-input', 'a recurring rule needs an amount.', '["amount_cents"]')
        when abs(amount_cents) > 10000000000000 then
          budget.issue('invalid-input', 'amounts must be at most 100 billion.', '["amount_cents"]')
        when kind = 'transfer' and amount_cents < 0 then
          budget.issue('invalid-input', 'a recurring transfer needs an amount above zero.', '["amount_cents"]')
      end,
      case when frequency is null or frequency not in ('weekly', 'biweekly', 'monthly', 'yearly') then
        budget.issue('invalid-input', 'pick how often this repeats.', '["frequency"]')
      end,
      case
        when frequency = 'monthly' and day_of_month is null then
          budget.issue('invalid-input', 'pick a day of the month for a monthly rule.', '["day_of_month"]')
        when frequency in ('weekly', 'biweekly', 'yearly') and day_of_month is not null then
          budget.issue('invalid-input', 'only monthly rules have a day of the month.', '["day_of_month"]')
        when day_of_month not between 1 and 31 then
          budget.issue('invalid-input', 'a day of the month is from 1 to 31.', '["day_of_month"]')
      end,
      case
        when frequency in ('weekly', 'biweekly') and day_of_week is null then
          budget.issue('invalid-input', 'pick a day of the week for this rule.', '["day_of_week"]')
        when frequency in ('monthly', 'yearly') and day_of_week is not null then
          budget.issue('invalid-input', 'only weekly and biweekly rules have a day of the week.', '["day_of_week"]')
        when day_of_week not between 0 and 6 then
          budget.issue('invalid-input', 'a day of the week is from 0, for sunday, to 6.', '["day_of_week"]')
      end,
      case when start_date is null or start_date not between '1900-01-01' and '2999-12-31' then
        budget.issue('invalid-input', 'pick the date this rule starts.', '["start_date"]')
      end,
      case
        when end_date < start_date then
          budget.issue('invalid-input', 'a rule can''t end before it starts.', '["end_date"]')
        when end_date not between '1900-01-01' and '2999-12-31' then
          budget.issue('invalid-input', 'pick the date this rule ends, or leave it out.', '["end_date"]')
      end,
      case when how not in ('confirm', 'auto') then
        budget.issue('invalid-input', 'pick whether this posts by itself or waits to be confirmed.', '["posting"]')
      end
    ]) with ordinality found (i, n)
    where i is not null;
  end if;
  if issues is not null then
    return budget.finish_command(command_id, budget.refusal(issues), ledger_id);
  end if;

  if stored.id is null then
    insert into budget.recurring_rule (
        id, ledger_id, account_id, kind, to_account_id, category_id, name, payee, amount_cents,
        frequency, day_of_month, day_of_week, start_date, end_date, posting)
      values (
        save_rule.id, save_rule.ledger_id, save_rule.account_id, save_rule.kind, save_rule.to_account_id, save_rule.category_id,
        clean_name, clean_payee, save_rule.amount_cents, save_rule.frequency, save_rule.day_of_month, save_rule.day_of_week,
        save_rule.start_date, save_rule.end_date, how)
      returning * into stored;
  else
    update budget.recurring_rule r
      set account_id = save_rule.account_id, kind = save_rule.kind, to_account_id = save_rule.to_account_id,
        category_id = save_rule.category_id, name = clean_name, payee = clean_payee, amount_cents = save_rule.amount_cents,
        frequency = save_rule.frequency, day_of_month = save_rule.day_of_month, day_of_week = save_rule.day_of_week,
        start_date = save_rule.start_date, end_date = save_rule.end_date, posting = how,
        version = r.version + 1, updated_at = now()
      where r.id = save_rule.id
      returning * into stored;
  end if;
  return budget.finish_command(command_id, jsonb_build_object('recurring_rule', to_jsonb(stored)), ledger_id);
end $$;
grant execute on function budget.save_rule(uuid, uuid, uuid, uuid, text, text, bigint, text, date, uuid, uuid, text, int, int, date, text, int) to authenticated;

-- Stops a rule: last_date is the last date it can fall on, and today if left out. What is pending
-- up to then stays pending. Saving the rule without an end date starts it again.
create function budget.stop_rule(command_id uuid, id uuid, expected_version int, last_date date default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  result jsonb := budget.begin_command(command_id, 'stop_rule', jsonb_build_object(
    'id', id, 'expected_version', expected_version, 'last_date', last_date));
  stored budget.recurring_rule;
  last date;
  issue jsonb;
begin
  if result is not null then return result; end if;

  select * into stored from budget.recurring_rule r
    where r.id = stop_rule.id and budget.is_my_ledger(r.ledger_id) for update;
  last := coalesce(last_date, budget.today(stored.ledger_id));
  issue := coalesce(budget.version_issue('recurring rule', stored.version, coalesce(expected_version, 0)), case
    when stored.removed_at is not null then
      budget.issue('not-found', 'this recurring rule was removed.')
    when last < stored.start_date then
      budget.issue('invalid-input', 'this rule hasn''t started by then. remove it instead.', '["last_date"]')
    when last > '2999-12-31' then
      budget.issue('invalid-input', 'pick the last date for this rule.', '["last_date"]')
  end);
  if issue is not null then
    return budget.finish_command(command_id, budget.refusal(issue), stored.ledger_id);
  end if;

  update budget.recurring_rule r
    set end_date = last, version = r.version + 1, updated_at = now()
    where r.id = stored.id
    returning * into stored;
  return budget.finish_command(command_id, jsonb_build_object('recurring_rule', to_jsonb(stored)), stored.ledger_id);
end $$;
grant execute on function budget.stop_rule(uuid, uuid, int, date) to authenticated;

-- Removes a rule: nothing is pending for it any more, and it can't be edited or posted. The
-- transactions it made stay, and still say which rule they came from.
create function budget.remove_rule(command_id uuid, id uuid, expected_version int) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  result jsonb := budget.begin_command(command_id, 'remove_rule', jsonb_build_object('id', id, 'expected_version', expected_version));
  stored budget.recurring_rule;
  issue jsonb;
begin
  if result is not null then return result; end if;

  select * into stored from budget.recurring_rule r
    where r.id = remove_rule.id and budget.is_my_ledger(r.ledger_id) for update;
  issue := budget.version_issue('recurring rule', stored.version, coalesce(expected_version, 0));
  if issue is not null then
    return budget.finish_command(command_id, budget.refusal(issue), stored.ledger_id);
  end if;

  update budget.recurring_rule r
    set removed_at = coalesce(r.removed_at, now()), version = r.version + 1, updated_at = now()
    where r.id = stored.id
    returning * into stored;
  return budget.finish_command(command_id, jsonb_build_object('recurring_rule', to_jsonb(stored)), stored.ledger_id);
end $$;
grant execute on function budget.remove_rule(uuid, uuid, int) to authenticated;


-- Occurrences -------------------------------------------------------------------------------------

-- The one place an occurrence becomes a transaction. The caller holds the rule's row and has
-- checked that the occurrence can be posted.
create function budget.post(rule budget.recurring_rule, occurrence_date date, txn_id uuid, amount_cents bigint, date date) returns budget.txn
language plpgsql set search_path = '' as $$
declare
  posted budget.txn;
begin
  insert into budget.txn (id, ledger_id, kind, date, payee, rule_id, occurrence_date)
    values (post.txn_id, rule.ledger_id, rule.kind, post.date, rule.payee, rule.id, post.occurrence_date)
    returning * into posted;
  if rule.kind = 'transfer' then
    insert into budget.txn_line (id, ledger_id, txn_id, account_id, amount_cents)
      values (budget.new_id(), rule.ledger_id, posted.id, rule.account_id, -post.amount_cents),
        (budget.new_id(), rule.ledger_id, posted.id, rule.to_account_id, post.amount_cents);
  else
    insert into budget.txn_line (id, ledger_id, txn_id, account_id, category_id, amount_cents)
      values (budget.new_id(), rule.ledger_id, posted.id, rule.account_id, rule.category_id, post.amount_cents);
  end if;
  return posted;
end $$;

-- Why an occurrence can't be posted or skipped, or null if it can. The caller holds the rule's row,
-- so nothing else can post or skip it meanwhile.
create function budget.occurrence_issue(rule budget.recurring_rule, occurrence_date date) returns jsonb
language sql stable set search_path = '' as $$
  select case
    when rule.id is null then
      budget.issue('not-found', 'that recurring rule no longer exists.', '["rule_id"]')
    when rule.removed_at is not null then
      budget.issue('not-found', 'this recurring rule was removed.', '["rule_id"]')
    when not exists (select from budget.rule_dates(rule, occurrence_issue.occurrence_date, occurrence_issue.occurrence_date)) then
      budget.issue('invalid-input', 'this rule doesn''t fall on that date.', '["occurrence_date"]')
    when exists (
      select from budget.txn t
      where t.rule_id = rule.id and t.occurrence_date = occurrence_issue.occurrence_date and t.deleted_at is null
    ) then
      budget.issue('already-posted', 'this one has already been posted.', '["occurrence_date"]')
  end;
$$;

-- Posts one occurrence: makes its transaction, with txn_id as its id. amount_cents and date are for
-- what really happened, and default to the rule's amount and the occurrence date. A transfer's
-- amount stays positive. The new transaction is edited and deleted like any other.
create function budget.post_occurrence(
  command_id uuid, rule_id uuid, occurrence_date date, txn_id uuid, amount_cents bigint default null, date date default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  result jsonb := budget.begin_command(command_id, 'post_occurrence', jsonb_build_object(
    'rule_id', rule_id, 'occurrence_date', occurrence_date, 'txn_id', txn_id, 'amount_cents', amount_cents, 'date', date));
  rule budget.recurring_rule;
  amount bigint;
  on_date date := coalesce(date, occurrence_date);
  posted budget.txn;
  issue jsonb;
begin
  if result is not null then return result; end if;

  select * into rule from budget.recurring_rule r
    where r.id = post_occurrence.rule_id and budget.is_my_ledger(r.ledger_id) for update;
  amount := coalesce(amount_cents, rule.amount_cents);
  issue := coalesce(budget.occurrence_issue(rule, occurrence_date), case
    when exists (select from budget.occurrence_skip s where s.rule_id = rule.id and s.occurrence_date = post_occurrence.occurrence_date) then
      budget.issue('skipped', 'this one was skipped. undo the skip to post it.', '["occurrence_date"]')
    when txn_id is null then
      budget.issue('invalid-input', 'a transaction needs an id.', '["txn_id"]')
    when exists (select from budget.txn t where t.id = post_occurrence.txn_id) then
      budget.issue('invalid-input', 'that id is already in use.', '["txn_id"]')
    when amount = 0 then
      budget.issue('invalid-input', 'a transaction needs an amount.', '["amount_cents"]')
    when abs(amount) > 10000000000000 then
      budget.issue('invalid-input', 'amounts must be at most 100 billion.', '["amount_cents"]')
    when rule.kind = 'transfer' and amount < 0 then
      budget.issue('invalid-input', 'a transfer needs an amount above zero.', '["amount_cents"]')
    when on_date not between '1900-01-01' and '2999-12-31' then
      budget.issue('invalid-input', 'pick a date for this transaction.', '["date"]')
  end);
  if issue is not null then
    return budget.finish_command(command_id, budget.refusal(issue), rule.ledger_id);
  end if;

  -- In a statement of its own: txn_result wouldn't see lines made in the statement that calls it.
  posted := budget.post(rule, occurrence_date, txn_id, amount, on_date);
  return budget.finish_command(command_id, budget.txn_result(posted), rule.ledger_id);
end $$;
grant execute on function budget.post_occurrence(uuid, uuid, date, uuid, bigint, date) to authenticated;

-- Skips one occurrence: it is no longer pending and nothing counts it. Skipping one that is already
-- skipped changes nothing and is accepted, so two devices can both do it.
create function budget.skip_occurrence(command_id uuid, rule_id uuid, occurrence_date date) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  result jsonb := budget.begin_command(command_id, 'skip_occurrence', jsonb_build_object('rule_id', rule_id, 'occurrence_date', occurrence_date));
  rule budget.recurring_rule;
  skip budget.occurrence_skip;
  issue jsonb;
begin
  if result is not null then return result; end if;

  select * into rule from budget.recurring_rule r
    where r.id = skip_occurrence.rule_id and budget.is_my_ledger(r.ledger_id) for update;
  issue := budget.occurrence_issue(rule, occurrence_date);
  if issue is not null then
    return budget.finish_command(command_id, budget.refusal(issue), rule.ledger_id);
  end if;

  insert into budget.occurrence_skip (ledger_id, rule_id, occurrence_date)
    values (rule.ledger_id, rule.id, skip_occurrence.occurrence_date)
    on conflict do nothing;
  select * into skip from budget.occurrence_skip s
    where s.rule_id = rule.id and s.occurrence_date = skip_occurrence.occurrence_date;
  return budget.finish_command(command_id, jsonb_build_object('occurrence_skip', to_jsonb(skip)), rule.ledger_id);
end $$;
grant execute on function budget.skip_occurrence(uuid, uuid, date) to authenticated;

-- Undoes a skip, so the occurrence is pending again. Like skipping, it is accepted when there is
-- nothing to undo. Returns which row is gone: { deleted_occurrence_skip: { rule_id, occurrence_date } }.
create function budget.unskip_occurrence(command_id uuid, rule_id uuid, occurrence_date date) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  result jsonb := budget.begin_command(command_id, 'unskip_occurrence', jsonb_build_object('rule_id', rule_id, 'occurrence_date', occurrence_date));
  rule budget.recurring_rule;
begin
  if result is not null then return result; end if;

  select * into rule from budget.recurring_rule r
    where r.id = unskip_occurrence.rule_id and budget.is_my_ledger(r.ledger_id) for update;
  if rule.id is null then
    return budget.finish_command(command_id, budget.refusal(
      budget.issue('not-found', 'that recurring rule no longer exists.', '["rule_id"]')));
  end if;

  delete from budget.occurrence_skip s
    where s.rule_id = rule.id and s.occurrence_date = unskip_occurrence.occurrence_date;
  return budget.finish_command(command_id, jsonb_build_object('deleted_occurrence_skip',
    jsonb_build_object('rule_id', rule.id, 'occurrence_date', occurrence_date)), rule.ledger_id);
end $$;
grant execute on function budget.unskip_occurrence(uuid, uuid, date) to authenticated;

-- As before, and now restoring a posted transaction is refused when its occurrence was posted again
-- or skipped while it was deleted. Without this the unique index would refuse it with an error
-- nobody can read.
create or replace function budget.set_txn_deleted(command_id uuid, command text, id uuid, expected_version int, deleted boolean) returns jsonb
language plpgsql set search_path = '' as $$
declare
  result jsonb := budget.begin_command(command_id, command, jsonb_build_object('id', id, 'expected_version', expected_version));
  stored budget.txn;
  issues jsonb;
begin
  if result is not null then return result; end if;

  select * into stored from budget.txn t
    where t.id = set_txn_deleted.id and budget.is_my_ledger(t.ledger_id) for update;
  issues := budget.version_issue('transaction', stored.version, coalesce(expected_version, 0));
  if issues is null and not deleted and stored.deleted_at is not null and stored.rule_id is not null then
    -- Posting and skipping hold this row too, so neither can happen between the check and the update.
    perform from budget.recurring_rule r where r.id = stored.rule_id for update;
    issues := case
      when exists (
        select from budget.txn t
        where t.rule_id = stored.rule_id and t.occurrence_date = stored.occurrence_date and t.deleted_at is null and t.id <> stored.id
      ) then
        budget.issue('already-posted', 'this was posted again after it was deleted. delete the newer transaction to restore this one.')
      when exists (select from budget.occurrence_skip s where s.rule_id = stored.rule_id and s.occurrence_date = stored.occurrence_date) then
        budget.issue('skipped', 'this was skipped after it was deleted. undo the skip to restore it.')
    end;
  end if;
  if issues is null then
    select nullif(budget.txn_issues(stored.ledger_id, stored.id, stored.kind, deleted, jsonb_agg(to_jsonb(l) order by l.id)), '[]')
      into issues from budget.txn_line l where l.txn_id = stored.id;
  end if;
  if issues is not null then
    return budget.finish_command(command_id, budget.refusal(issues), stored.ledger_id);
  end if;

  update budget.txn t
    set deleted_at = case when deleted then coalesce(t.deleted_at, now()) end, version = t.version + 1, updated_at = now()
    where t.id = stored.id
    returning * into stored;
  return budget.finish_command(command_id, budget.txn_result(stored), stored.ledger_id);
end $$;

-- For a scheduled job: posts what rules with posting = 'auto' have due, each on its date and for
-- the rule's amount. "Due" goes by the date in each ledger's time zone. Returns { posted: n }.
--
-- It can run as often as you like, and two runs at once make one transaction per occurrence. It
-- leaves an occurrence to the person when:
--   * it was posted before, even if that transaction was deleted since. Otherwise deleting an
--     automatic transaction would bring it straight back.
--   * it was skipped.
--   * it fell before the day the rule was last saved. A rule made or changed today is not a reason
--     to make transactions for last month. Those show as overdue, to be posted or skipped by hand.
-- A job that missed some days catches up on the next run.
create function budget.post_due_occurrences(as_of timestamptz default now()) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  due record;
  occurrence date;
  posted int := 0;
begin
  for due in
    select r as rule, (r.updated_at at time zone l.time_zone)::date as since, (as_of at time zone l.time_zone)::date as today
    from budget.recurring_rule r join budget.ledger l on l.id = r.ledger_id
    where r.posting = 'auto' and r.removed_at is null
    order by r.id
    for update of r
  loop
    for occurrence in
      select d from budget.rule_dates(due.rule, due.since, due.today) d
      where not exists (select from budget.txn t where t.rule_id = (due.rule).id and t.occurrence_date = d)
        and not exists (select from budget.occurrence_skip s where s.rule_id = (due.rule).id and s.occurrence_date = d)
    loop
      perform budget.post(due.rule, occurrence, budget.new_id(), (due.rule).amount_cents, occurrence);
      posted := posted + 1;
    end loop;
  end loop;
  return jsonb_build_object('posted', posted);
end $$;
grant execute on function budget.post_due_occurrences(timestamptz) to service_role;


-- What's coming -----------------------------------------------------------------------------------
--
-- These run as the caller, like the balances. Each takes the first and last date to look at, both
-- included; '-infinity' reaches back to every rule's start.

-- One row for each transaction, whatever it is made of. For a transfer, account_id is where the
-- money leaves, to_account_id is where it arrives, and amount_cents is positive. Otherwise
-- amount_cents is the total of its lines, and category_id is null when they don't share one.
create view budget.txn_summary with (security_invoker = true) as
  select
    t.ledger_id, t.id as txn_id, t.kind, t.date, t.payee, t.memo, t.cleared, t.rule_id, t.occurrence_date,
    (case when t.kind = 'transfer' then min(l.account_id::text) filter (where l.amount_cents < 0) else min(l.account_id::text) end)::uuid as account_id,
    (min(l.account_id::text) filter (where t.kind = 'transfer' and l.amount_cents > 0))::uuid as to_account_id,
    (case when count(distinct l.category_id) = 1 and count(l.category_id) = count(*) then min(l.category_id::text) end)::uuid as category_id,
    (case when t.kind = 'transfer' then sum(l.amount_cents) filter (where l.amount_cents > 0) else sum(l.amount_cents) end)::bigint as amount_cents,
    count(*)::int as line_count
  from budget.txn t join budget.txn_line l on l.txn_id = t.id
  where t.deleted_at is null
  group by t.id;
grant select on budget.txn_summary to authenticated;

-- Pending occurrences: the dates rules fall on that are neither posted nor skipped. amount_cents is
-- the rule's: negative is money out, and a transfer's is positive.
create function budget.pending_occurrences(from_date date, to_date date)
returns table (
  ledger_id uuid, rule_id uuid, occurrence_date date, kind text, name text, payee text,
  account_id uuid, to_account_id uuid, category_id uuid, amount_cents bigint, posting text
)
language sql stable set search_path = '' as $$
  select r.ledger_id, r.id, d, r.kind, r.name, r.payee, r.account_id, r.to_account_id, r.category_id, r.amount_cents, r.posting
  from budget.recurring_rule r
  cross join lateral budget.rule_dates(r, pending_occurrences.from_date, pending_occurrences.to_date) d
  where r.removed_at is null
    and not exists (select from budget.txn t where t.rule_id = r.id and t.occurrence_date = d and t.deleted_at is null)
    and not exists (select from budget.occurrence_skip s where s.rule_id = r.id and s.occurrence_date = d);
$$;
grant execute on function budget.pending_occurrences(date, date) to authenticated;

-- Coming up: pending occurrences, plus transactions dated after today. One row for each, so a
-- transfer is one row. `pending` tells the two apart: a pending row has no txn_id, and a
-- transaction has a rule only if it was posted from one. `overdue` is a pending occurrence from
-- before today.
create function budget.coming_up(from_date date, to_date date)
returns table (
  ledger_id uuid, date date, pending boolean, overdue boolean, rule_id uuid, occurrence_date date, txn_id uuid,
  kind text, name text, payee text, account_id uuid, to_account_id uuid, category_id uuid, amount_cents bigint, posting text
)
language sql stable set search_path = '' as $$
  with ledger_day as materialized (select l.id as ledger_id, budget.today(l.id) as today from budget.ledger l)
  select o.ledger_id, o.occurrence_date, true, o.occurrence_date < d.today, o.rule_id, o.occurrence_date, null::uuid,
    o.kind, o.name, o.payee, o.account_id, o.to_account_id, o.category_id, o.amount_cents, o.posting
  from budget.pending_occurrences(coming_up.from_date, coming_up.to_date) o
  join ledger_day d on d.ledger_id = o.ledger_id
  union all
  select s.ledger_id, s.date, false, false, s.rule_id, s.occurrence_date, s.txn_id,
    s.kind, r.name, s.payee, s.account_id, s.to_account_id, s.category_id, s.amount_cents, null
  from budget.txn_summary s
  join ledger_day d on d.ledger_id = s.ledger_id
  left join budget.recurring_rule r on r.id = s.rule_id
  where s.date > d.today and s.date between coming_up.from_date and coming_up.to_date;
$$;
grant execute on function budget.coming_up(date, date) to authenticated;

-- Coming up, as each account sees it: a transfer is a row on both of its accounts. amount_cents is
-- what the row does to this account's balance, and other_account_id is a transfer's other side.
create function budget.coming_up_by_account(from_date date, to_date date)
returns table (
  ledger_id uuid, account_id uuid, date date, amount_cents bigint, pending boolean, overdue boolean,
  rule_id uuid, occurrence_date date, txn_id uuid, kind text, name text, payee text,
  other_account_id uuid, category_id uuid, posting text
)
language sql stable set search_path = '' as $$
  select c.ledger_id, side.account_id, c.date, side.amount_cents, c.pending, c.overdue,
    c.rule_id, c.occurrence_date, c.txn_id, c.kind, c.name, c.payee, side.other_account_id, c.category_id, c.posting
  from budget.coming_up(coming_up_by_account.from_date, coming_up_by_account.to_date) c
  cross join lateral (
    values
      (c.account_id, case when c.kind = 'transfer' then -c.amount_cents else c.amount_cents end, c.to_account_id),
      (c.to_account_id, c.amount_cents, c.account_id)
  ) side (account_id, amount_cents, other_account_id)
  where side.account_id is not null;
$$;
grant execute on function budget.coming_up_by_account(date, date) to authenticated;

-- For each ledger, today and the last day a forecast of `days` looks at. `days` is 30 if left out,
-- and at most 3660.
create function budget.forecast_window(days int) returns table (ledger_id uuid, today date, through date)
language sql stable set search_path = '' as $$
  select l.id, t.today, t.today + least(greatest(coalesce(forecast_window.days, 30), 0), 3660)
  from budget.ledger l, budget.today(l.id) t (today);
$$;
grant execute on function budget.forecast_window(int) to authenticated;

-- An account's projected balance day by day, from today to today + days: one row for each date
-- something is coming up, with the balance after it. The projected balance on a date is the current
-- balance, plus transactions dated after today and up to that date, plus pending occurrences up to
-- that date. Overdue occurrences count, on today's row.
create function budget.account_forecast(days int default 30)
returns table (ledger_id uuid, account_id uuid, date date, change_cents bigint, balance_cents bigint, overdue_count int)
language sql stable set search_path = '' as $$
  with change as (
    select c.ledger_id, c.account_id, greatest(c.date, w.today) as date, sum(c.amount_cents) as change_cents,
      count(*) filter (where c.overdue) as overdue_count
    from budget.forecast_window(account_forecast.days) w
    cross join lateral budget.coming_up_by_account('-infinity', w.through) c
    where c.ledger_id = w.ledger_id
    group by c.ledger_id, c.account_id, greatest(c.date, w.today)
  )
  select c.ledger_id, c.account_id, c.date, c.change_cents::bigint,
    (b.current_cents + sum(c.change_cents) over (partition by c.account_id order by c.date))::bigint,
    c.overdue_count::int
  from change c
  join budget.account_balance b on b.account_id = c.account_id;
$$;
grant execute on function budget.account_forecast(int) to authenticated;

-- Every account's projection: where its balance is today, where it will be at today + days, and
-- its low point on the way. The low point is the lesser of the current balance and the lowest
-- projected balance from today through today + days. low_date is the first date the balance is
-- that low, and today when it never drops below the current balance.
create function budget.account_projection(days int default 30)
returns table (
  ledger_id uuid, account_id uuid, today date, through date, current_cents bigint, projected_cents bigint,
  low_cents bigint, low_date date, overdue_count int
)
language sql stable set search_path = '' as $$
  select b.ledger_id, b.account_id, w.today, w.through, b.current_cents,
    (b.current_cents + coalesce(f.change_cents, 0))::bigint,
    least(b.current_cents, f.low_cents),
    case when f.low_cents < b.current_cents then f.low_date else w.today end,
    coalesce(f.overdue_count, 0)::int
  from budget.account_balance b
  join budget.forecast_window(account_projection.days) w on w.ledger_id = b.ledger_id
  left join (
    select f.account_id, sum(f.change_cents) as change_cents, min(f.balance_cents) as low_cents,
      (array_agg(f.date order by f.balance_cents, f.date))[1] as low_date, sum(f.overdue_count) as overdue_count
    from budget.account_forecast(account_projection.days) f
    group by f.account_id
  ) f on f.account_id = b.account_id;
$$;
grant execute on function budget.account_projection(int) to authenticated;


-- Backup -----------------------------------------------------------------------------------------

create or replace function budget.backup_tables() returns text[]
language sql immutable set search_path = '' as $$
  select array[
    'public.profile', 'budget.ledger', 'budget.ledger_member',
    'budget.account', 'budget.category', 'budget.recurring_rule', 'budget.txn', 'budget.txn_line',
    'budget.occurrence_skip', 'budget.command_log', 'budget.export_log'
  ];
$$;

create or replace function budget.backup_version() returns int
language sql immutable set search_path = '' as $$
  select 3;
$$;
