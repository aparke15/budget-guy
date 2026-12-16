-- What people read about a recurring rule now calls it a recurring transaction. In the database it's
-- still a rule: the tables, columns and commands keep their names. Only the sentences below change,
-- so nothing else in these five functions is different.

create or replace function budget.save_rule(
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
  issues := coalesce(budget.version_issue('recurring transaction', stored.version, expected_version), case
    when id is null then
      budget.issue('invalid-input', 'a recurring transaction needs an id.', '["id"]')
    when stored.id is null and exists (select from budget.recurring_rule r where r.id = save_rule.id) then
      budget.issue('invalid-input', 'that id is already in use.', '["id"]')
    when stored.removed_at is not null then
      budget.issue('not-found', 'this recurring transaction was removed.')
  end);
  if issues is null then
    select jsonb_agg(i order by n) into issues
    from unnest(array[
      case when clean_name is null then
        budget.issue('invalid-input', 'a recurring transaction needs a name.', '["name"]')
      end,
      budget.length_issue(clean_name, 'name'),
      budget.length_issue(clean_payee, 'payee'),
      case when kind is null or kind not in ('standard', 'transfer') then
        budget.issue('invalid-input', 'pick whether this repeats as a transaction or as a transfer.', '["kind"]')
      end,
      case
        when account_id is null then
          budget.issue('invalid-input', 'a recurring transaction needs an account.', '["account_id"]')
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
          budget.issue('invalid-input', 'a recurring transaction needs an amount.', '["amount_cents"]')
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
          budget.issue('invalid-input', 'pick a day of the month.', '["day_of_month"]')
        when frequency in ('weekly', 'biweekly', 'yearly') and day_of_month is not null then
          budget.issue('invalid-input', 'only something that repeats monthly has a day of the month.', '["day_of_month"]')
        when day_of_month not between 1 and 31 then
          budget.issue('invalid-input', 'a day of the month is from 1 to 31.', '["day_of_month"]')
      end,
      case
        when frequency in ('weekly', 'biweekly') and day_of_week is null then
          budget.issue('invalid-input', 'pick a day of the week.', '["day_of_week"]')
        when frequency in ('monthly', 'yearly') and day_of_week is not null then
          budget.issue('invalid-input', 'only something that repeats weekly or every 2 weeks has a day of the week.', '["day_of_week"]')
        when day_of_week not between 0 and 6 then
          budget.issue('invalid-input', 'a day of the week is from 0, for sunday, to 6.', '["day_of_week"]')
      end,
      case when start_date is null or start_date not between '1900-01-01' and '2999-12-31' then
        budget.issue('invalid-input', 'pick the date this starts.', '["start_date"]')
      end,
      case
        when end_date < start_date then
          budget.issue('invalid-input', 'this can''t end before it starts.', '["end_date"]')
        when end_date not between '1900-01-01' and '2999-12-31' then
          budget.issue('invalid-input', 'pick the date this ends, or leave it out.', '["end_date"]')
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

create or replace function budget.stop_rule(command_id uuid, id uuid, expected_version int, last_date date default null) returns jsonb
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
  issue := coalesce(budget.version_issue('recurring transaction', stored.version, coalesce(expected_version, 0)), case
    when stored.removed_at is not null then
      budget.issue('not-found', 'this recurring transaction was removed.')
    when last < stored.start_date then
      budget.issue('invalid-input', 'this hasn''t started by then. remove it instead.', '["last_date"]')
    when last > '2999-12-31' then
      budget.issue('invalid-input', 'pick a last date.', '["last_date"]')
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

create or replace function budget.remove_rule(command_id uuid, id uuid, expected_version int) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  result jsonb := budget.begin_command(command_id, 'remove_rule', jsonb_build_object('id', id, 'expected_version', expected_version));
  stored budget.recurring_rule;
  issue jsonb;
begin
  if result is not null then return result; end if;

  select * into stored from budget.recurring_rule r
    where r.id = remove_rule.id and budget.is_my_ledger(r.ledger_id) for update;
  issue := budget.version_issue('recurring transaction', stored.version, coalesce(expected_version, 0));
  if issue is not null then
    return budget.finish_command(command_id, budget.refusal(issue), stored.ledger_id);
  end if;

  update budget.recurring_rule r
    set removed_at = coalesce(r.removed_at, now()), version = r.version + 1, updated_at = now()
    where r.id = stored.id
    returning * into stored;
  return budget.finish_command(command_id, jsonb_build_object('recurring_rule', to_jsonb(stored)), stored.ledger_id);
end $$;

create or replace function budget.occurrence_issue(rule budget.recurring_rule, occurrence_date date) returns jsonb
language sql stable set search_path = '' as $$
  select case
    when rule.id is null then
      budget.issue('not-found', 'that recurring transaction no longer exists.', '["rule_id"]')
    when rule.removed_at is not null then
      budget.issue('not-found', 'this recurring transaction was removed.', '["rule_id"]')
    when not exists (select from budget.rule_dates(rule, occurrence_issue.occurrence_date, occurrence_issue.occurrence_date)) then
      budget.issue('invalid-input', 'this recurring transaction doesn''t fall on that date.', '["occurrence_date"]')
    when exists (
      select from budget.txn t
      where t.rule_id = rule.id and t.occurrence_date = occurrence_issue.occurrence_date and t.deleted_at is null
    ) then
      budget.issue('already-posted', 'this one has already been posted.', '["occurrence_date"]')
  end;
$$;

create or replace function budget.unskip_occurrence(command_id uuid, rule_id uuid, occurrence_date date) returns jsonb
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
      budget.issue('not-found', 'that recurring transaction no longer exists.', '["rule_id"]')));
  end if;

  delete from budget.occurrence_skip s
    where s.rule_id = rule.id and s.occurrence_date = unskip_occurrence.occurrence_date;
  return budget.finish_command(command_id, jsonb_build_object('deleted_occurrence_skip',
    jsonb_build_object('rule_id', rule.id, 'occurrence_date', occurrence_date)), rule.ledger_id);
end $$;
