# The nightly backup

A Cloudflare Worker on a cron trigger. Every night it asks Supabase for `budget.export_all()` and stores the answer in a private R2 bucket, byte for byte. It has no address: no `fetch` handler, no workers.dev URL and no preview URL.

| Key | Written | Deleted by the bucket's lifecycle rule |
| --- | --- | --- |
| `daily/2026-12-15.json` | every night | after 30 days |
| `monthly/2026-12.json` | by the first good run of the month | after 365 days, which leaves 12 |

The date is the night the cron was due, in UTC. A run that finds its copy already there stores nothing, so the second cron of the night (`wrangler.jsonc`) is the retry, and a cron that fires twice is harmless.

## What a run checks

The answer is sent to R2 in parts as it arrives and is never parsed, so memory stays at one part (8 MiB) however big the budget gets. R2 shows nothing under a key until the upload is completed, and a run completes it only when:

- Supabase answered with a success status, within five minutes;
- the answer starts with `{"tables": {` and ends with `}, "exported_at": "…", "schema_version": n}`, which is how Postgres orders the keys of an export;
- its length matches `Content-Length`, when the answer has one and isn't compressed;
- R2 reports the size that was sent.

Anything else throws: the upload is aborted, the bucket is as it was, and the run is marked as failed.

What that can't catch:

- Bytes changed or lost in the middle of an answer that still has both ends. Nothing is hashed, and Postgres sends no checksum to compare with.
- An export that is whole but wrong, because of a bug in `export_all()` or damage that is already in the database. A damaged budget is backed up as it is. The older copies are what's for that.
- JSON that doesn't parse. Only reading it does that, and a restore reads it.
- An answer that stops exactly after a row holding JSON shaped like the end of an export. No table has such a row now. `profile.theme` could, if someone wrote it that way on purpose.

So restore a copy into a scratch database now and then. It is the only full check.

## Noticing a failed run

A failed run shows as an error in the Worker's logs and under its cron events in the Cloudflare dashboard. The app says when the last backup was, under more, and warns on the dashboard once that is over three days ago. That only helps someone who opens it. To be told without opening it, set `HEARTBEAT_URL` to a check at a monitor that raises the alarm when its pings stop (a "dead man's switch"), with a period of a day and a few hours' grace. The Worker fetches it after every run that leaves the night's copy in place. That also covers what the Worker can't report itself: a cron that never fires, a Worker that was deleted, a run killed for taking too long.

Once the copy is stored, the run also calls `budget.confirm_export()`, which is what the "last backup" time in the app goes by. If that call fails, the copy is kept and the run is marked as failed. The night's second run finds the copy and confirms it then.

## Setting it up

Run these in `apps/backup`. `pnpm wrangler login` first.

1. Turn R2 on for the account, once, on the R2 page of the Cloudflare dashboard. Until then no bucket can be created. Then create the bucket and its rules; Wrangler asks before it replaces the rules a new bucket comes with, and the answer is yes. A new bucket is private: leave its public development URL and custom domains off.

   ```sh
   pnpm wrangler r2 bucket create budget-backups --update-config=false
   pnpm wrangler r2 bucket lifecycle set budget-backups --file lifecycle.json
   pnpm wrangler r2 bucket lifecycle list budget-backups
   ```

   To use another name, change it in `wrangler.jsonc` too.

2. In Supabase, check that the migrations are applied and that `budget` is one of the schemas the API serves ([the database's README](../../supabase/README.md#letting-the-app-reach-it)). Then make a secret key for this job alone (Settings, API keys), so it can be replaced without touching anything else. Don't use the older `service_role` key: Supabase is retiring it.

3. Put both settings in `.dev.vars`, which git ignores:

   ```
   SUPABASE_URL=https://<project ref>.supabase.co
   SUPABASE_SECRET_KEY=sb_secret_…
   ```

4. Try it. This exports the real database, which notes there that a backup was made, and writes the copy to a bucket on this machine, under `.wrangler/`:

   ```sh
   pnpm wrangler dev
   curl "http://localhost:8787/cdn-cgi/local/scheduled"
   pnpm wrangler r2 object get budget-backups/daily/<today>.json --local --file backup.json
   ```

   The log line says how many bytes were stored, and `backup.json` should be the budget. It holds everyone's data: delete it and `.wrangler/` afterwards.

5. Deploy. The first deploy takes the secrets from the file; later ones are plain `pnpm run deploy`.

   ```sh
   pnpm wrangler deploy --secrets-file .dev.vars
   ```

   Then delete `.dev.vars`. The Worker has its own copy, and the key can read and change everyone's data.

6. Create the check at the monitor: a period of one day, and four hours' grace, so that the night's second run gets its chance before anyone is told. Open its URL once. That starts the check, and shows that the address is right: the answer has to be exactly `OK`, because Healthchecks.io answers 200 to an address it doesn't know as well, with `OK (not found)`. Then give the Worker the URL, which works straight away, without a deploy:

   ```sh
   pnpm wrangler secret put HEARTBEAT_URL
   ```

   Last, see an alert arrive. At Healthchecks.io, opening the URL with `/fail` after it sends one, and opening it without sends the all-clear.

7. The morning after, look for the copy: `pnpm wrangler r2 object get budget-backups/daily/<date>.json --remote --file backup.json`.

On the Workers free plan a run gets 10 ms of CPU, and an account five cron triggers. This uses one trigger, and its CPU time grows slowly with the budget's size, since waiting on Supabase and R2 doesn't count. If runs start failing with `exceededCpu`, that is the limit.

## Getting a copy back

The keys are the dates, and the bucket's page in the Cloudflare dashboard lists what is there.

```sh
pnpm wrangler r2 object get budget-backups/daily/2026-12-15.json --remote --file backup.json
tail -c 100 backup.json   # ends with exported_at and schema_version
jq '.tables | map_values(length)' backup.json   # parses, and how many rows of each table
```

`jq` reads large amounts as floating point, so use it to look, never to rewrite the file.

Then follow [Backups in the database's README](../../supabase/README.md#backups) for the migrations and the logins. Its last step, over a direct connection as `postgres`:

```sh
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 <<'SQL'
\set payload `cat backup.json`
select budget.restore_all(:'payload'::jsonb);
SQL
```

It returns the number of rows loaded per table, or changes nothing and says why.
