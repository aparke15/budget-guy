-- Accounts, categories, and transactions with their lines.
--
-- A transaction has no amount of its own. Its lines do, and every balance is a sum of lines.
--
-- Every text has a limit: 200 characters, or 2000 for a memo. A command's result is kept in the log,
-- so each edit would store a copy of something huge.

-- Text as it's stored: without whitespace around it, and null when nothing is left. It removes what
-- JavaScript's trim() does, where Postgres's own btrim() only knows the plain space.
create function budget.clean(value text) returns text
language sql immutable set search_path = '' as $$
  select nullif(btrim(value, E' \t\n\u000b\f\r\u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000\ufeff'), '');
$$;

create table budget.account (
  id uuid primary key,
  ledger_id uuid not null references budget.ledger on delete cascade,
  name text not null check (budget.clean(name) is not null and char_length(name) <= 200),
  type text not null check (type in ('checking', 'savings', 'cash', 'credit')),
  credit_limit_cents bigint check (credit_limit_cents between 1 and 10000000000000),
  sort int not null default 0,
  archived_at timestamptz,
  version int not null default 1,
  updated_at timestamptz not null default now(),
  check (type = 'credit' or credit_limit_cents is null),
  unique (ledger_id, id)
);

create table budget.category (
  id uuid primary key,
  ledger_id uuid not null references budget.ledger on delete cascade,
  name text not null check (budget.clean(name) is not null and char_length(name) <= 200),
  kind text not null check (kind in ('income', 'expense')),
  group_name text check (char_length(group_name) <= 200),
  color text check (char_length(color) <= 200),
  archived_at timestamptz,
  version int not null default 1,
  updated_at timestamptz not null default now(),
  unique (ledger_id, id)
);
-- "Food" and "food" are the same category.
create unique index category_name on budget.category (ledger_id, lower(name));

create table budget.txn (
  id uuid primary key,
  ledger_id uuid not null references budget.ledger on delete cascade,
  kind text not null check (kind in ('standard', 'transfer', 'opening', 'adjustment')),
  -- The range rules out 'infinity' and a mistyped year like 0026.
  date date not null check (date between '1900-01-01' and '2999-12-31'),
  payee text check (char_length(payee) <= 200),
  memo text check (char_length(memo) <= 2000),
  cleared boolean not null default false,
  deleted_at timestamptz,
  version int not null default 1,
  updated_at timestamptz not null default now(),
  unique (ledger_id, id)
);
create index on budget.txn (ledger_id, date);

-- A line repeats its transaction's ledger, so that the foreign keys below can require the account
-- and category to be from the same one. They don't cascade: an account or category that's in use
-- can't be deleted, only archived.
create table budget.txn_line (
  id uuid primary key,
  ledger_id uuid not null references budget.ledger on delete cascade,
  txn_id uuid not null,
  account_id uuid not null,
  category_id uuid,
  -- The limit keeps sums exact in JavaScript, where the app reads them.
  amount_cents bigint not null check (amount_cents <> 0 and abs(amount_cents) <= 10000000000000),
  memo text check (char_length(memo) <= 2000),
  foreign key (ledger_id, txn_id) references budget.txn (ledger_id, id) on delete cascade,
  foreign key (ledger_id, account_id) references budget.account (ledger_id, id),
  foreign key (ledger_id, category_id) references budget.category (ledger_id, id)
);
create index on budget.txn_line (ledger_id);
create index on budget.txn_line (txn_id);
create index on budget.txn_line (account_id);
create index on budget.txn_line (category_id);

alter table budget.account enable row level security;
alter table budget.category enable row level security;
alter table budget.txn enable row level security;
alter table budget.txn_line enable row level security;
create policy "members read accounts" on budget.account
  for select to authenticated using (ledger_id in (select budget.my_ledger_ids()));
create policy "members read categories" on budget.category
  for select to authenticated using (ledger_id in (select budget.my_ledger_ids()));
create policy "members read transactions" on budget.txn
  for select to authenticated using (ledger_id in (select budget.my_ledger_ids()));
create policy "members read transaction lines" on budget.txn_line
  for select to authenticated using (ledger_id in (select budget.my_ledger_ids()));
grant select on budget.account, budget.category, budget.txn, budget.txn_line to authenticated;


-- Line rules -------------------------------------------------------------------------------------

-- What's wrong with a transaction, as a list of issues; empty when it's fine. `lines` is a JSON
-- list of { account_id, category_id, amount_cents }. Commands call this before writing, and a
-- trigger calls it on what was written, so there is one copy of the rules.
create function budget.txn_issues(ledger_id uuid, txn_id uuid, kind text, deleted boolean, lines jsonb) returns jsonb
language plpgsql set search_path = '' as $$
declare
  line_count int := jsonb_array_length(lines);
  -- How a message names the thing that is wrong.
  thing text := case
    when kind = 'transfer' then 'a transfer'
    when kind = 'opening' then 'an opening balance'
    when kind = 'adjustment' then 'an adjustment'
    when jsonb_array_length(lines) > 1 then 'each split'
    else 'a transaction'
  end;
  account_count int;
  total numeric;
  opening_account uuid;
  account_name text;
  whole jsonb;
  each_line jsonb;
begin
  -- On its own, before anything looks at the lines. The trigger checks all of them once per line, so
  -- without a limit a huge split would take minutes, after its command had already answered.
  if line_count > 100 then
    return jsonb_build_array(budget.issue('invalid-input', 'a split can have at most 100 parts.', '["lines"]'));
  end if;

  select count(distinct l ->> 'account_id'), sum((l ->> 'amount_cents')::numeric)
    into account_count, total from jsonb_array_elements(lines) l;

  whole := case
    when line_count = 0 then
      budget.issue('invalid-input', thing || ' needs an amount.', '["lines"]')
    when kind = 'standard' and account_count > 1 then
      budget.issue('invalid-input', 'every part of a split must be on the same account.', '["lines"]')
    when kind = 'transfer' and line_count <> 2 then
      budget.issue('invalid-input', 'a transfer needs exactly two sides.', '["lines"]')
    when kind = 'transfer' and account_count < 2 then
      budget.issue('invalid-input', 'a transfer must move money between two different accounts.', '["lines"]')
    when kind = 'transfer' and total <> 0 then
      budget.issue('invalid-input', 'a transfer must take the same amount out of one account as it puts in the other.', '["lines"]')
    when kind in ('opening', 'adjustment') and line_count <> 1 then
      budget.issue('invalid-input', thing || ' can''t be split.', '["lines"]')
  end;

  select jsonb_agg(budget.issue(p.code, p.message, jsonb_build_array('lines', n - 1, p.field)) order by n, p.field)
    into each_line
    from jsonb_array_elements(lines) with ordinality e (l, n)
    cross join lateral (
      select 'invalid-input', thing || ' needs an amount.', 'amount_cents'
        where (l ->> 'amount_cents')::numeric = 0
      union all
      select 'invalid-input', thing || ' needs an account.', 'account_id'
        where l ->> 'account_id' is null
      union all
      select 'not-found', 'that account no longer exists.', 'account_id'
        where l ->> 'account_id' is not null and not exists (
          select from budget.account a where a.id = (l ->> 'account_id')::uuid and a.ledger_id = txn_issues.ledger_id)
      union all
      select 'invalid-input', case line_count when 1 then 'pick a category for this transaction.' else 'each split needs a category.' end, 'category_id'
        where l ->> 'category_id' is null and txn_issues.kind = 'standard'
      union all
      select 'invalid-input', thing || ' can''t have a category.', 'category_id'
        where l ->> 'category_id' is not null and txn_issues.kind in ('transfer', 'opening')
      union all
      select 'not-found', 'that category no longer exists.', 'category_id'
        where l ->> 'category_id' is not null and txn_issues.kind in ('standard', 'adjustment') and not exists (
          select from budget.category c where c.id = (l ->> 'category_id')::uuid and c.ledger_id = txn_issues.ledger_id)
    ) p (code, message, field);

  if whole is null and kind = 'opening' and not deleted then
    opening_account := (lines -> 0 ->> 'account_id')::uuid;
    -- Holding the account's row makes two openings saved at the same moment go one after the other.
    select a.name into account_name from budget.account a
      where a.id = opening_account and a.ledger_id = txn_issues.ledger_id for no key update;
    if found and exists (
      select from budget.txn t join budget.txn_line l on l.txn_id = t.id
      where l.account_id = opening_account and t.kind = 'opening' and t.deleted_at is null and t.id <> txn_issues.txn_id
    ) then
      whole := budget.issue('invalid-input', account_name || ' already has an opening balance.', '["lines", 0, "account_id"]');
    end if;
  end if;

  return case when whole is null then '[]' else jsonb_build_array(whole) end || coalesce(each_line, '[]');
end $$;

-- Refuses a write that leaves a transaction breaking the rules, whoever made it. It looks at the end
-- of the database transaction, once all the lines are in.
create function budget.enforce_txn_rules() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  touched uuid[];
  t budget.txn;
  issues jsonb;
begin
  if tg_table_name = 'txn' then
    touched := array[new.id];
  elsif tg_op = 'INSERT' then
    touched := array[new.txn_id];
  elsif tg_op = 'DELETE' then
    touched := array[old.txn_id];
  else
    touched := array[old.txn_id, new.txn_id];
  end if;

  for t in select * from budget.txn x where x.id = any (touched) loop
    select budget.txn_issues(t.ledger_id, t.id, t.kind, t.deleted_at is not null, coalesce(jsonb_agg(to_jsonb(l) order by l.id), '[]'))
      into issues from budget.txn_line l where l.txn_id = t.id;
    if issues <> '[]' then
      raise check_violation using message = issues -> 0 ->> 'message', detail = 'transaction ' || t.id;
    end if;
  end loop;
  return null;
end $$;

create constraint trigger txn_rules after insert or update on budget.txn
  deferrable initially deferred for each row execute function budget.enforce_txn_rules();
create constraint trigger txn_line_rules after insert or update or delete on budget.txn_line
  deferrable initially deferred for each row execute function budget.enforce_txn_rules();


-- Backup -----------------------------------------------------------------------------------------

create or replace function budget.backup_tables() returns text[]
language sql immutable set search_path = '' as $$
  select array[
    'public.profile', 'budget.ledger', 'budget.ledger_member',
    'budget.account', 'budget.category', 'budget.txn', 'budget.txn_line',
    'budget.command_log', 'budget.export_log'
  ];
$$;

create or replace function budget.backup_version() returns int
language sql immutable set search_path = '' as $$
  select 2;
$$;
