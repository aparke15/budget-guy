-- The dashboard, in one call.
--
-- It runs as the caller and works nothing out itself: every number comes from the function or view
-- that owns it (account_balance, account_projection, coming_up, plan_vs_actual, txn_summary), so the
-- dashboard can't disagree with the screens behind it. The shape of what it returns is written down
-- in supabase/README.md.
--
-- Null if the ledger isn't the caller's.
create function budget.dashboard(ledger_id uuid) returns jsonb
language sql stable set search_path = '' as $$
  with day as materialized (
    select l.id as ledger_id, budget.today(l.id) as today
    from budget.ledger l where l.id = dashboard.ledger_id
  ), account as materialized (
    select a.id, a.name, a.type, a.sort, a.credit_limit_cents, b.current_cents, b.cleared_cents,
      -- What is left to spend on a card: its limit, less what is owed. A card in credit has its whole limit.
      case when a.type = 'credit' then a.credit_limit_cents + least(b.current_cents, 0) end as available_credit_cents,
      p.projected_cents, p.low_cents, p.low_date, p.overdue_count
    from day d
    join budget.account a on a.ledger_id = d.ledger_id and a.archived_at is null
    join budget.account_balance b on b.account_id = a.id
    join budget.account_projection(30) p on p.account_id = a.id
  ), next_item as (
    -- The first thing coming to each account from today on. Overdue ones are counted, not shown here.
    select distinct on (c.account_id) c.account_id, to_jsonb(c) - 'ledger_id' - 'account_id' as item
    from day d
    cross join lateral budget.coming_up_by_account(d.today, d.today + 30) c
    where c.ledger_id = d.ledger_id
    order by c.account_id, c.date, c.pending desc, c.name, c.rule_id, c.txn_id
  ), coming as materialized (
    select c.*
    from day d
    cross join lateral budget.coming_up(d.today - 60, d.today + 14) c
    where c.ledger_id = d.ledger_id
  ), planned as materialized (
    select v.category_id, c.name, c.kind, c.group_name, c.color, c.archived_at is not null as archived, v.planned_cents, v.actual_cents
    from day d
    cross join lateral budget.plan_vs_actual(d.today) v
    join budget.category c on c.id = v.category_id
    where v.ledger_id = d.ledger_id
  ), recent as (
    select s.*
    from day d
    join budget.txn_summary s on s.ledger_id = d.ledger_id and s.date <= d.today
    order by s.date desc, s.txn_id desc
    limit 10
  )
  select jsonb_build_object(
    'ledger_id', d.ledger_id,
    'today', d.today,
    'totals', (
      select jsonb_build_object(
        'through', d.today + 30,
        'now', jsonb_build_object(
          'cash_cents', coalesce(sum(a.current_cents) filter (where a.type <> 'credit'), 0),
          'owed_cents', coalesce(-sum(a.current_cents) filter (where a.type = 'credit'), 0),
          'net_cents', coalesce(sum(a.current_cents), 0)),
        'projected', jsonb_build_object(
          'cash_cents', coalesce(sum(a.projected_cents) filter (where a.type <> 'credit'), 0),
          'owed_cents', coalesce(-sum(a.projected_cents) filter (where a.type = 'credit'), 0),
          'net_cents', coalesce(sum(a.projected_cents), 0)))
      from account a),
    'accounts', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', a.id, 'name', a.name, 'type', a.type, 'credit_limit_cents', a.credit_limit_cents,
        'current_cents', a.current_cents, 'cleared_cents', a.cleared_cents, 'available_credit_cents', a.available_credit_cents,
        'projected_cents', a.projected_cents, 'low_cents', a.low_cents, 'low_date', a.low_date,
        'overdue_count', a.overdue_count, 'next', n.item
      ) order by a.sort, a.name, a.id), '[]')
      from account a left join next_item n on n.account_id = a.id),
    'coming_up', jsonb_build_object(
      'overdue', (
        select coalesce(jsonb_agg(to_jsonb(c) - 'ledger_id' order by c.date, c.name, c.rule_id), '[]')
        from coming c where c.overdue),
      'next', (
        select coalesce(jsonb_agg(to_jsonb(c) - 'ledger_id' order by c.date, c.pending desc, c.name, c.rule_id, c.txn_id), '[]')
        from coming c where not c.overdue)),
    'plan', jsonb_build_object(
      'month', date_trunc('month', d.today::timestamp)::date,
      'categories', (select coalesce(jsonb_agg(to_jsonb(p) order by p.kind, p.name, p.category_id), '[]') from planned p),
      'totals', (
        select jsonb_build_object(
          'income', jsonb_build_object(
            'planned_cents', coalesce(sum(p.planned_cents) filter (where p.kind = 'income'), 0),
            'actual_cents', coalesce(sum(p.actual_cents) filter (where p.kind = 'income'), 0)),
          'expense', jsonb_build_object(
            'planned_cents', coalesce(sum(p.planned_cents) filter (where p.kind = 'expense'), 0),
            'actual_cents', coalesce(sum(p.actual_cents) filter (where p.kind = 'expense'), 0)))
        from planned p)),
    'recent', (select coalesce(jsonb_agg(to_jsonb(r) - 'ledger_id' order by r.date desc, r.txn_id desc), '[]') from recent r)
  )
  from day d;
$$;
grant execute on function budget.dashboard(uuid) to authenticated;
