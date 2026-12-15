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

**A new command:**
- `security definer set search_path = ''`, with `execute` granted to `authenticated`.
- The first argument is `command_id`. Start with `budget.begin_command`, passing it every other argument, and end every path with `budget.finish_command`. A resend then returns the first result, and an id that comes back with different arguments is refused.
- An argument added later is optional and defaults to null. Otherwise a resend from before the change would be refused.
- Check membership with `budget.my_ledger_ids()` before anything else. It skips row-level security, so nothing else will.
- Return the new rows, keyed by table name, or `budget.refusal(budget.issue(code, message, path))`.

The tests fail if a table is missing from the backup, and the security lint fails on missing row-level security or anything `anon` can reach.

## Letting the app reach it

The API only serves the schemas listed in the project's API settings, so `budget` has to be added there before the new app can connect. Change that setting and nothing else. Supabase's guide for it goes on to grant everything in the schema to `anon`, which would let anyone with the public key run `budget.export_all()` and read every budget. The migrations already grant what's needed.

## Backups

`budget.export_all()` returns every row as JSON and `budget.restore_all(payload)` loads that into an empty database. Only `service_role` can run them.

[The nightly backup](../apps/backup) stores an export in R2 every night, and its README says how to get a copy back.

To restore into a new project:

1. Apply the migrations up to the backup's `schema_version`, and no further.
2. Recreate the logins with the same ids. They live in Supabase's `auth` schema, so the backup has only their ids. `restore_all` names any that are missing.
3. Run `restore_all` over a direct database connection, because the API gives up on slow requests. Then apply the remaining migrations.
