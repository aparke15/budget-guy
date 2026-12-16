# The database

Postgres on Supabase is the record for the rebuild. One project is shared by this app and later ones: each app has its own schema (`budget` here), and `public` holds only the shared `profile`.

- `migrations/` is the schema, applied in name order.
- `tests/` runs those migrations in PGlite, with [`@kit/testing`](../packages/testing) standing in for what Supabase adds. `pnpm --filter @budget/database test` runs them. They never touch a real project.

## Rules for a migration

Never edit one that has been applied. Add another.

**A new table in `budget`:**
- Turn on row-level security, add a `select` policy with `ledger_id in (select budget.my_ledger_ids())`, and grant `select` to `authenticated`. Never grant writes.
- Add it to `budget.backup_tables()`, after the tables it references, and raise `budget.backup_version()`. Changing the columns of a table that's already there raises it too.

**A new view:** `with (security_invoker = true)`, so row-level security still applies.

**A new read that takes arguments:** a `stable` SQL function with `set search_path = ''` and no `security definer`, so it runs as the caller and row-level security still applies. Grant `execute` to `authenticated`, on it and on any function it calls.

**A new command:**
- `security definer set search_path = ''`, with `execute` granted to `authenticated`.
- The first argument is `command_id`. Start with `budget.begin_command`, passing it every other argument, and end every path with `budget.finish_command`. A resend then returns the first result, and an id that comes back with different arguments is refused.
- An argument added later is optional and defaults to null. Otherwise a resend from before the change would be refused.
- Check membership with `budget.my_ledger_ids()` before anything else. It skips row-level security, so nothing else will.
- Return the new rows, keyed by table name, or `budget.refusal(budget.issue(code, message, path))`.

The tests fail if a table is missing from the backup, and the security lint fails on missing row-level security or anything `anon` can reach.

## Recurring transactions

People call these recurring transactions, and here they are rules. A rule belongs to an account and says what should happen there and when. The dates it falls on are occurrences. They are worked out from the rule each time and never stored. An occurrence is pending until it is posted, which makes a transaction with `rule_id` and `occurrence_date` on it, or skipped, which makes a row in `occurrence_skip`.

The commands are `save_rule`, `stop_rule`, `remove_rule`, `post_occurrence`, `skip_occurrence` and `unskip_occurrence`. Besides the usual codes, a refusal can carry `already-posted` or `skipped`.

What the app reads, all as the caller. `from_date` and `to_date` are both included, and `'-infinity'` reaches back to every rule's start. Amounts follow the rule's convention unless a column says otherwise: negative is money out, and a transfer's amount is positive, leaving `account_id` for `to_account_id`.

| Read | One row for each | Columns |
| --- | --- | --- |
| `pending_occurrences(from_date, to_date)` | pending occurrence | `ledger_id`, `rule_id`, `occurrence_date`, `kind`, `name`, `payee`, `account_id`, `to_account_id`, `category_id`, `amount_cents`, `posting` |
| `coming_up(from_date, to_date)` | pending occurrence, and transaction dated after today | the same, and `date`, `pending`, `overdue`, `txn_id`. A transaction has `pending` false, and a rule only if it was posted from one. `overdue` is a pending occurrence from before today. |
| `coming_up_by_account(from_date, to_date)` | account each of those touches, so a transfer is two rows | `account_id`, `amount_cents` as it changes that account's balance, `other_account_id` for a transfer's other side, and the rest of `coming_up` |
| `account_forecast(days)` | account and date with something coming up, from today to today + `days` | `ledger_id`, `account_id`, `date`, `change_cents`, `balance_cents` after that date, `overdue_count`. Overdue occurrences are on today's row. |
| `account_projection(days)` | account | `ledger_id`, `account_id`, `today`, `through`, `current_cents`, `projected_cents` on `through`, `low_cents`, `low_date`, `overdue_count` |
| `txn_summary` (a view) | transaction | `ledger_id`, `txn_id`, `kind`, `date`, `payee`, `memo`, `cleared`, `rule_id`, `occurrence_date`, `account_id`, `to_account_id`, `category_id` (null for a split across categories), `amount_cents`, `line_count` |

`days` is 30 when left out. The low point is the lesser of the current balance and the lowest projected balance through that day. `low_date` is the first date the balance is that low, and today if it never drops below the current balance.

### The job that posts automatic rules

`budget.post_due_occurrences()` posts what rules with `posting = 'auto'` have due, by the date in each ledger's time zone. Only `service_role` and the database owner can run it. The migrations don't schedule it: PGlite has no `pg_cron`, so no migration can set it up and be tested. To turn it on, run this once in the project, as `postgres`:

```sql
create extension if not exists pg_cron with schema pg_catalog;
select cron.schedule('budget-post-due-occurrences', '*/15 * * * *', 'select budget.post_due_occurrences()');
```

Every 15 minutes, because a day starts at a different moment in each time zone, some of them on the half or quarter hour. Running it more or less often is safe: it never posts an occurrence twice, and a run after an outage catches up. Until it is scheduled, automatic rules behave like the others: their occurrences stay pending and can be posted by hand.

## Monthly plans

`budget.plan` holds a planned amount for a category in a month. A month is always given as its first day. `set_plan` sets one amount or many, each with its own `expected_version`, and `copy_plan` fills the gaps in one month from another without overwriting anything.

`plan_vs_actual(month)` returns one row for each category that has a planned amount in the month or a line dated in it: `ledger_id`, `month`, `category_id`, `kind`, `planned_cents` and `actual_cents`.

- `actual_cents` is the sum of the category's lines dated in the month, up to today. It reads the way the plan does: money spent for an expense category, money earned for an income one. A refund lowers what was spent, and can take it below zero.
- `planned_cents` is null for a category with lines and no planned amount.
- Transfers and opening balances have no category, so they are never in it. Neither is anything pending or dated after today.

## The dashboard

`budget.dashboard(ledger_id)` returns the whole dashboard as one JSON object, as the caller. It is null if the ledger isn't theirs. It works nothing out itself: each part comes from the read that owns it, so it can't disagree with the screens behind it.

```jsonc
{
  "ledger_id": "…",
  "today": "2026-12-15",                      // in the ledger's time zone
  "totals": {
    "through": "2027-01-14",                  // today + 30
    "now":       { "cash_cents": 170000, "owed_cents": 25000, "net_cents": 145000 },
    "projected": { "cash_cents": 192186, "owed_cents": 0, "net_cents": 192186 }   // on "through"
  },
  "accounts": [                               // not archived, in the order of `sort`
    {
      "id": "…", "name": "card", "type": "credit", "credit_limit_cents": 100000,
      "current_cents": -25000, "cleared_cents": 0,
      "available_credit_cents": 75000,        // null unless it's a card with a limit
      "projected_cents": 0,                   // on today + 30
      "low_cents": -25000, "low_date": "2026-12-15",
      "overdue_count": 0,                     // every overdue occurrence, however old
      "next": {                               // null if nothing is coming in the next 30 days
        "date": "2026-12-25", "amount_cents": 25000,   // as it changes this account
        "other_account_id": "…",              // a transfer's other side
        "pending": true, "overdue": false, "rule_id": "…", "occurrence_date": "2026-12-25", "txn_id": null,
        "kind": "transfer", "name": "card payment", "payee": null, "category_id": null, "posting": "confirm"
      }
    }
  ],
  "coming_up": {                              // rows of coming_up, without ledger_id
    "overdue": [ /* pending, from the last 60 days, oldest first */ ],
    "next":    [ /* today through today + 14, soonest first */
      {
        "date": "2026-12-20", "pending": true, "overdue": false,
        "rule_id": "…", "occurrence_date": "2026-12-20", "txn_id": null,
        "kind": "standard", "name": "payday", "payee": null,
        "account_id": "…", "to_account_id": null, "category_id": "…",
        "amount_cents": 50000, "posting": "confirm"
      }
    ]
  },
  "plan": {
    "month": "2026-12-01",
    "categories": [                           // expense first, then income, by name
      { "category_id": "…", "name": "food", "kind": "expense", "group_name": null, "color": null,
        "archived": false, "planned_cents": 40000, "actual_cents": 25000 }
    ],
    "totals": {
      "income":  { "planned_cents": 300000, "actual_cents": 20000 },
      "expense": { "planned_cents": 130000, "actual_cents": 25000 }
    }
  },
  "recent": [                                 // the 10 latest rows of txn_summary up to today, without ledger_id
    { "txn_id": "…", "kind": "standard", "date": "2026-12-15", "payee": "grocer", "memo": null, "cleared": false,
      "rule_id": null, "occurrence_date": null, "account_id": "…", "to_account_id": null,
      "category_id": "…", "amount_cents": -30000, "line_count": 1 }
  ]
}
```

- **Cash** is the balance of checking, savings and cash accounts. **Owed** is what credit cards owe, as a positive number. **Net** is cash less owed. All three count only accounts that aren't archived, so they add up to the accounts listed.
- In `coming_up` and `recent`, a transfer's `amount_cents` is positive and moves from `account_id` to `to_account_id`. In an account's `next`, `amount_cents` is signed for that account.
- A pending item has `rule_id` and `occurrence_date`, which is what `post_occurrence` and `skip_occurrence` take. One with a `txn_id` is a transaction dated after today.
- `planned_cents` is null for a category with spending and no planned amount. The totals count it as zero.
- An overdue occurrence older than 60 days is not in `coming_up.overdue`, but it still counts in `overdue_count` and in every projection, because it is still pending.

## Letting the app reach it

The API only serves the schemas listed in the project's API settings, so `budget` has to be added there before the new app can connect. Change that setting and nothing else. Supabase's guide for it goes on to grant everything in the schema to `anon`, which would let anyone with the public key run `budget.export_all()` and read every budget. The migrations already grant what's needed.

## Backups

`budget.export_all()` returns every row as JSON and `budget.restore_all(payload)` loads that into an empty database. Whoever stores an export calls `budget.confirm_export(exported_at)` once it's safe, with the time that's in the export. Only `service_role` can run them.

`budget.export_log` has a row for each export, which everyone signed in can read. `stored_at` is null until the export is confirmed, so the last backup is the newest row that has one. An export holds its own row too, always unconfirmed.

[The nightly backup](../apps/backup) stores an export in R2 every night, and its README says how to get a copy back.

To restore into a new project:

1. Apply the migrations up to the backup's `schema_version`, and no further.
2. Recreate the logins with the same ids. They live in Supabase's `auth` schema, so the backup has only their ids. `restore_all` names any that are missing.
3. Run `restore_all` over a direct database connection, because the API gives up on slow requests. Then apply the remaining migrations.
