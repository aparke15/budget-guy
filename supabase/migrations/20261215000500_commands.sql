-- The commands that write accounts, categories and transactions.
--
-- Shared by all of them:
--   * A save holds the whole record. Anything left out is cleared, not kept.
--   * The client makes the record's id. Leave expected_version out to create it, and send the
--     version being edited to change it. Each accepted command raises the version by exactly one, so
--     a client can queue several edits to the same record while offline.
--   * Someone else's record gets the same answer as one that doesn't exist. Only creating a record
--     with an id that is taken says so, because it can't succeed.

-- Compares the version being edited with the stored one, which is null if there's no such record.
-- Returns an issue, or null if the command can go ahead.
create function budget.version_issue(thing text, stored_version int, expected_version int) returns jsonb
language sql immutable set search_path = '' as $$
  select case
    when stored_version is null and expected_version is not null then
      budget.issue('not-found', format('that %s no longer exists.', thing))
    when stored_version is not null and expected_version is null then
      budget.issue('invalid-input', format('this %s already exists.', thing), '["id"]')
    when stored_version <> expected_version then
      budget.issue('stale', format('this %s was changed somewhere else. check the latest version and try again.', thing), '["expected_version"]')
  end;
$$;

-- False, and never null, when there is no ledger id: "if not null" would let the command through.
create function budget.is_my_ledger(ledger_id uuid) returns boolean
language sql stable set search_path = '' as $$
  select coalesce(is_my_ledger.ledger_id in (select budget.my_ledger_ids()), false);
$$;

-- An issue if a text is longer than its column takes.
create function budget.length_issue(value text, field text, longest int default 200) returns jsonb
language sql immutable set search_path = '' as $$
  select case when char_length(value) > longest then
    budget.issue('invalid-input', format('that''s too long. use at most %s characters.', longest), jsonb_build_array(field))
  end;
$$;

create function budget.ledger_not_found() returns jsonb
language sql immutable set search_path = '' as $$
  select budget.refusal(budget.issue('not-found', 'that budget no longer exists.', '["ledger_id"]'));
$$;


-- Accounts ---------------------------------------------------------------------------------------

-- `sort` is the one exception to "left out means cleared": without it, a new account goes last and
-- an existing one stays where it is.
create function budget.save_account(
  command_id uuid, ledger_id uuid, id uuid, name text, type text,
  credit_limit_cents bigint default null, sort int default null, expected_version int default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  result jsonb := budget.begin_command(command_id, 'save_account', jsonb_build_object(
    'ledger_id', ledger_id, 'id', id, 'name', name, 'type', type,
    'credit_limit_cents', credit_limit_cents, 'sort', sort, 'expected_version', expected_version));
  clean_name text := budget.clean(name);
  stored budget.account;
  issue jsonb;
begin
  if result is not null then return result; end if;
  if not budget.is_my_ledger(ledger_id) then
    return budget.finish_command(command_id, budget.ledger_not_found());
  end if;

  select * into stored from budget.account a
    where a.id = save_account.id and a.ledger_id = save_account.ledger_id for update;
  issue := coalesce(budget.version_issue('account', stored.version, expected_version), case
    when id is null then
      budget.issue('invalid-input', 'an account needs an id.', '["id"]')
    when stored.id is null and exists (select from budget.account a where a.id = save_account.id) then
      budget.issue('invalid-input', 'that id is already in use.', '["id"]')
    when clean_name is null then
      budget.issue('invalid-input', 'an account needs a name.', '["name"]')
    when type is null or type not in ('checking', 'savings', 'cash', 'credit') then
      budget.issue('invalid-input', 'pick what kind of account this is.', '["type"]')
    when type <> 'credit' and credit_limit_cents is not null then
      budget.issue('invalid-input', 'only credit card accounts can have a credit limit.', '["credit_limit_cents"]')
    when credit_limit_cents not between 1 and 10000000000000 then
      budget.issue('invalid-input', 'a credit limit must be more than zero, and at most 100 billion.', '["credit_limit_cents"]')
    when sort not between -1000000 and 1000000 then
      budget.issue('invalid-input', 'that place in the list is out of range.', '["sort"]')
  end, budget.length_issue(clean_name, 'name'));
  if issue is not null then
    return budget.finish_command(command_id, budget.refusal(issue), ledger_id);
  end if;

  if stored.id is null then
    insert into budget.account (id, ledger_id, name, type, credit_limit_cents, sort)
      values (
        save_account.id, save_account.ledger_id, clean_name, save_account.type, save_account.credit_limit_cents,
        coalesce(save_account.sort, (select max(a.sort) + 1 from budget.account a where a.ledger_id = save_account.ledger_id), 0)
      )
      returning * into stored;
  else
    update budget.account a
      set name = clean_name, type = save_account.type, credit_limit_cents = save_account.credit_limit_cents,
        sort = coalesce(save_account.sort, a.sort), version = a.version + 1, updated_at = now()
      where a.id = save_account.id
      returning * into stored;
  end if;
  return budget.finish_command(command_id, jsonb_build_object('account', to_jsonb(stored)), ledger_id);
end $$;
grant execute on function budget.save_account(uuid, uuid, uuid, text, text, bigint, int, int) to authenticated;

-- Archives an account, or brings it back with archived => false. It keeps its transactions and
-- balance. Archiving only tells the app to stop offering it: a transaction entered offline against
-- an account that was archived meanwhile is still real spending, so it's accepted.
create function budget.archive_account(command_id uuid, id uuid, expected_version int, archived boolean default true) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  result jsonb := budget.begin_command(command_id, 'archive_account', jsonb_build_object(
    'id', id, 'expected_version', expected_version, 'archived', archived));
  stored budget.account;
  issue jsonb;
begin
  if result is not null then return result; end if;

  select * into stored from budget.account a
    where a.id = archive_account.id and budget.is_my_ledger(a.ledger_id) for update;
  issue := budget.version_issue('account', stored.version, coalesce(expected_version, 0));
  if issue is not null then
    return budget.finish_command(command_id, budget.refusal(issue), stored.ledger_id);
  end if;

  update budget.account a
    set archived_at = case when coalesce(archived, true) then coalesce(a.archived_at, now()) end, version = a.version + 1, updated_at = now()
    where a.id = stored.id
    returning * into stored;
  return budget.finish_command(command_id, jsonb_build_object('account', to_jsonb(stored)), stored.ledger_id);
end $$;
grant execute on function budget.archive_account(uuid, uuid, int, boolean) to authenticated;


-- Categories -------------------------------------------------------------------------------------

create function budget.save_category(
  command_id uuid, ledger_id uuid, id uuid, name text, kind text,
  group_name text default null, color text default null, expected_version int default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  result jsonb := budget.begin_command(command_id, 'save_category', jsonb_build_object(
    'ledger_id', ledger_id, 'id', id, 'name', name, 'kind', kind,
    'group_name', group_name, 'color', color, 'expected_version', expected_version));
  clean_name text := budget.clean(name);
  clean_group text := budget.clean(group_name);
  clean_color text := budget.clean(color);
  stored budget.category;
  issue jsonb;
begin
  if result is not null then return result; end if;
  if not budget.is_my_ledger(ledger_id) then
    return budget.finish_command(command_id, budget.ledger_not_found());
  end if;

  select * into stored from budget.category c
    where c.id = save_category.id and c.ledger_id = save_category.ledger_id for update;
  issue := coalesce(budget.version_issue('category', stored.version, expected_version), case
    when id is null then
      budget.issue('invalid-input', 'a category needs an id.', '["id"]')
    when stored.id is null and exists (select from budget.category c where c.id = save_category.id) then
      budget.issue('invalid-input', 'that id is already in use.', '["id"]')
    when clean_name is null then
      budget.issue('invalid-input', 'a category needs a name.', '["name"]')
    when kind is null or kind not in ('income', 'expense') then
      budget.issue('invalid-input', 'pick income or expense for this category.', '["kind"]')
    when exists (
      select from budget.category c
      where c.ledger_id = save_category.ledger_id and lower(c.name) = lower(clean_name) and c.id <> save_category.id
    ) then
      budget.issue('duplicate-name', 'there is already a category with this name.', '["name"]')
  end, budget.length_issue(clean_name, 'name'), budget.length_issue(clean_group, 'group_name'), budget.length_issue(clean_color, 'color'));
  if issue is not null then
    return budget.finish_command(command_id, budget.refusal(issue), ledger_id);
  end if;

  if stored.id is null then
    insert into budget.category (id, ledger_id, name, kind, group_name, color)
      values (save_category.id, save_category.ledger_id, clean_name, save_category.kind, clean_group, clean_color)
      returning * into stored;
  else
    update budget.category c
      set name = clean_name, kind = save_category.kind, group_name = clean_group, color = clean_color,
        version = c.version + 1, updated_at = now()
      where c.id = save_category.id
      returning * into stored;
  end if;
  return budget.finish_command(command_id, jsonb_build_object('category', to_jsonb(stored)), ledger_id);
end $$;
grant execute on function budget.save_category(uuid, uuid, uuid, text, text, text, text, int) to authenticated;

-- Archives a category, or brings it back with archived => false. See archive_account. An archived
-- category keeps its name, so a new one can't take it.
create function budget.archive_category(command_id uuid, id uuid, expected_version int, archived boolean default true) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  result jsonb := budget.begin_command(command_id, 'archive_category', jsonb_build_object(
    'id', id, 'expected_version', expected_version, 'archived', archived));
  stored budget.category;
  issue jsonb;
begin
  if result is not null then return result; end if;

  select * into stored from budget.category c
    where c.id = archive_category.id and budget.is_my_ledger(c.ledger_id) for update;
  issue := budget.version_issue('category', stored.version, coalesce(expected_version, 0));
  if issue is not null then
    return budget.finish_command(command_id, budget.refusal(issue), stored.ledger_id);
  end if;

  update budget.category c
    set archived_at = case when coalesce(archived, true) then coalesce(c.archived_at, now()) end, version = c.version + 1, updated_at = now()
    where c.id = stored.id
    returning * into stored;
  return budget.finish_command(command_id, jsonb_build_object('category', to_jsonb(stored)), stored.ledger_id);
end $$;
grant execute on function budget.archive_category(uuid, uuid, int, boolean) to authenticated;


-- Transactions -----------------------------------------------------------------------------------

-- What the transaction commands return: { txn: {...}, txn_line: [...] }.
create function budget.txn_result(txn budget.txn) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'txn', to_jsonb(txn),
    'txn_line', (select jsonb_agg(to_jsonb(l) order by l.id) from budget.txn_line l where l.txn_id = (txn).id)
  );
$$;

-- `lines` is a JSON list of { id, account_id, category_id, amount_cents, memo }, with amounts as
-- whole cents: negative is money out. It replaces the transaction's lines. See txn_issues for the
-- rules of each kind.
create function budget.save_transaction(
  command_id uuid, ledger_id uuid, id uuid, kind text, date date, lines jsonb, cleared boolean,
  payee text default null, memo text default null, expected_version int default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  result jsonb := budget.begin_command(command_id, 'save_transaction', jsonb_build_object(
    'ledger_id', ledger_id, 'id', id, 'kind', kind, 'date', date, 'lines', lines, 'cleared', cleared,
    'payee', payee, 'memo', memo, 'expected_version', expected_version));
  clean_payee text := budget.clean(payee);
  clean_memo text := budget.clean(memo);
  stored budget.txn;
  parsed jsonb;
  issues jsonb;
begin
  if result is not null then return result; end if;
  if not budget.is_my_ledger(ledger_id) then
    return budget.finish_command(command_id, budget.ledger_not_found());
  end if;

  select * into stored from budget.txn t
    where t.id = save_transaction.id and t.ledger_id = save_transaction.ledger_id for update;
  issues := coalesce(budget.version_issue('transaction', stored.version, expected_version), case
    when id is null then
      budget.issue('invalid-input', 'a transaction needs an id.', '["id"]')
    when stored.id is null and exists (select from budget.txn t where t.id = save_transaction.id) then
      budget.issue('invalid-input', 'that id is already in use.', '["id"]')
    when stored.deleted_at is not null then
      budget.issue('not-found', 'this transaction was deleted. restore it to make changes.')
    when kind is null or kind not in ('standard', 'transfer', 'opening', 'adjustment') then
      budget.issue('invalid-input', 'pick what kind of transaction this is.', '["kind"]')
    when date is null or date not between '1900-01-01' and '2999-12-31' then
      budget.issue('invalid-input', 'pick a date for this transaction.', '["date"]')
    when cleared is null then
      budget.issue('invalid-input', 'say whether this transaction has cleared.', '["cleared"]')
  end, budget.length_issue(clean_payee, 'payee'), budget.length_issue(clean_memo, 'memo', 2000));
  if issues is not null then
    return budget.finish_command(command_id, budget.refusal(issues), ledger_id);
  end if;

  -- trim_scale turns 5.0 into 5, which is the same whole number but doesn't read as one.
  begin
    select coalesce(jsonb_agg(jsonb_build_object(
        'id', (l ->> 'id')::uuid,
        'account_id', (l ->> 'account_id')::uuid,
        'category_id', (l ->> 'category_id')::uuid,
        'amount_cents', trim_scale(coalesce((l ->> 'amount_cents')::numeric, 0)),
        'memo', budget.clean(l ->> 'memo')
      ) order by n), '[]')
      into parsed from jsonb_array_elements(coalesce(lines, '[]')) with ordinality e (l, n);
  exception when data_exception then
    return budget.finish_command(command_id, budget.refusal(
      budget.issue('invalid-input', 'that transaction''s lines couldn''t be read.', '["lines"]')), ledger_id);
  end;

  select jsonb_agg(budget.issue('invalid-input', p.message, jsonb_build_array('lines', n - 1, p.field)) order by n, p.field)
    into issues
    from (
      select l, n, count(*) over (partition by l ->> 'id') as uses
      from jsonb_array_elements(parsed) with ordinality a (l, n)
    ) e
    cross join lateral (
      select 'amounts must be whole cents, and at most 100 billion.', 'amount_cents'
        where (l ->> 'amount_cents')::numeric % 1 <> 0 or abs((l ->> 'amount_cents')::numeric) > 10000000000000
      union all
      select 'each line needs an id of its own.', 'id'
        where l ->> 'id' is null or uses > 1
          or exists (select from budget.txn_line x where x.id = (l ->> 'id')::uuid and x.txn_id <> save_transaction.id)
      union all
      select budget.length_issue(l ->> 'memo', 'memo', 2000) ->> 'message', 'memo'
        where char_length(l ->> 'memo') > 2000
    ) p (message, field);
  issues := coalesce(issues, '[]') || budget.txn_issues(ledger_id, id, kind, false, parsed);
  if issues <> '[]' then
    return budget.finish_command(command_id, budget.refusal(issues), ledger_id);
  end if;

  if stored.id is null then
    insert into budget.txn (id, ledger_id, kind, date, payee, memo, cleared)
      values (
        save_transaction.id, save_transaction.ledger_id, save_transaction.kind, save_transaction.date,
        clean_payee, clean_memo, save_transaction.cleared
      )
      returning * into stored;
  else
    update budget.txn t
      set kind = save_transaction.kind, date = save_transaction.date, payee = clean_payee, memo = clean_memo,
        cleared = save_transaction.cleared, version = t.version + 1, updated_at = now()
      where t.id = save_transaction.id
      returning * into stored;
    delete from budget.txn_line l where l.txn_id = save_transaction.id;
  end if;
  insert into budget.txn_line (id, ledger_id, txn_id, account_id, category_id, amount_cents, memo)
    select (l ->> 'id')::uuid, stored.ledger_id, stored.id, (l ->> 'account_id')::uuid, (l ->> 'category_id')::uuid,
      (l ->> 'amount_cents')::bigint, l ->> 'memo'
    from jsonb_array_elements(parsed) l;

  return budget.finish_command(command_id, budget.txn_result(stored), ledger_id);
end $$;
grant execute on function budget.save_transaction(uuid, uuid, uuid, text, date, jsonb, boolean, text, text, int) to authenticated;

-- Both directions of a soft delete. The rules are checked again on the way back, because the account
-- may have a different opening balance by then.
create function budget.set_txn_deleted(command_id uuid, command text, id uuid, expected_version int, deleted boolean) returns jsonb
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

create function budget.delete_transaction(command_id uuid, id uuid, expected_version int) returns jsonb
language sql security definer set search_path = '' as $$
  select budget.set_txn_deleted(command_id, 'delete_transaction', id, expected_version, true);
$$;
grant execute on function budget.delete_transaction(uuid, uuid, int) to authenticated;

create function budget.restore_transaction(command_id uuid, id uuid, expected_version int) returns jsonb
language sql security definer set search_path = '' as $$
  select budget.set_txn_deleted(command_id, 'restore_transaction', id, expected_version, false);
$$;
grant execute on function budget.restore_transaction(uuid, uuid, int) to authenticated;
