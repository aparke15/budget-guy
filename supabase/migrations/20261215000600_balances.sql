-- The numbers worked out from transactions. They run as the caller, so row-level security applies:
-- nobody sees a balance for someone else's account.

-- The current date where the ledger is kept. Null if it isn't the caller's ledger.
create function budget.today(ledger uuid) returns date
language sql stable set search_path = '' as $$
  select (now() at time zone l.time_zone)::date from budget.ledger l where l.id = today.ledger;
$$;
grant execute on function budget.today(uuid) to authenticated;

-- current_cents: everything dated today or earlier, the opening balance included.
-- cleared_cents: everything marked as cleared, whatever its date.
create view budget.account_balance with (security_invoker = true) as
  -- Worked out once per ledger instead of once per line.
  with ledger_day as materialized (select l.id as ledger_id, budget.today(l.id) as today from budget.ledger l)
  select
    a.ledger_id,
    a.id as account_id,
    coalesce(sum(l.amount_cents) filter (where t.date <= d.today), 0)::bigint as current_cents,
    coalesce(sum(l.amount_cents) filter (where t.cleared), 0)::bigint as cleared_cents
  from budget.account a
  join ledger_day d on d.ledger_id = a.ledger_id
  left join (budget.txn_line l join budget.txn t on t.id = l.txn_id and t.deleted_at is null) on l.account_id = a.id
  group by a.id;
grant select on budget.account_balance to authenticated;

-- One row for each transaction on each account, like a bank statement: a split is one row with its
-- total, a transfer is a row on both accounts. balance_cents is the balance after that row, and
-- position counts the account's rows from 1 in the same order. Sort by position: the other columns
-- can't put an opening balance first on its day. Future transactions are included, so the last row
-- dated today or earlier has the current balance.
create view budget.account_register with (security_invoker = true) as
  select
    r.*,
    sum(r.amount_cents) over statement::bigint as balance_cents,
    row_number() over statement as position
  from (
    select l.ledger_id, l.account_id, l.txn_id, t.kind, t.date, t.payee, t.memo, t.cleared,
      sum(l.amount_cents)::bigint as amount_cents
    from budget.txn_line l join budget.txn t on t.id = l.txn_id
    where t.deleted_at is null
    group by l.ledger_id, l.account_id, t.id, l.txn_id
  ) r
  -- Within a day the opening balance comes first, then the order they were entered: ids are UUIDv7,
  -- which sort by time.
  window statement as (partition by r.account_id order by r.date, r.kind <> 'opening', r.txn_id);
grant select on budget.account_register to authenticated;
