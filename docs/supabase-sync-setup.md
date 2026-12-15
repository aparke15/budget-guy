# Supabase sync setup

> This is how the old app, at the root of the repo, syncs. The app that replaced it uses the same project and the same sign-in emails, so the [email template](#sign-in-email-template-required-for-the-installed-app) still has to be right. Its database is described in [`supabase/README.md`](../supabase/README.md).

Phase 1 keeps the app local-first. Local storage stays primary, auth is optional, and cloud sync only stores the latest persisted snapshot as a single blob per signed-in user.

## Required env vars

- `vite_supabase_url`
- `vite_supabase_anon_key`

The Vite config also accepts the conventional uppercase variants as a fallback:

- `VITE_SUPABASE_URL`
- `VITE_SUPABASE_ANON_KEY`

If these env vars are missing, the app still runs locally and the settings sync section stays disabled with a clear message.

## Sign-in email template (required for the installed app)

Sign-in uses a one-time code typed into the app. This matters on iPhone: an app added to the home screen keeps its own storage, separate from Safari, so a magic link (which opens in Safari) would sign in the wrong place.

Supabase picks the email template by account state, so the code has to be in two templates:

- **Confirm signup**: sent the first time an email address signs in (the account doesn't exist yet), and again until that first sign-in completes.
- **Magic Link**: sent on every sign-in after that.

In the Supabase dashboard, open **Authentication → Emails** and make sure both templates include the code, for example:

```html
<h2>Sign in to budget guy</h2>
<p>Your sign-in code: <strong>{{ .Token }}</strong></p>
<p>Or <a href="{{ .ConfirmationURL }}">sign in with this link</a> in this browser.</p>
```

If the template only contains `{{ .ConfirmationURL }}`, no code is shown and only the link works. Also add every URL the app is served from (for example your production domain and `http://localhost:5173`) under **Authentication → URL Configuration → Redirect URLs** so the link keeps working.

## Recommended table + RLS setup

```sql
create table if not exists public.user_snapshots (
  user_id uuid primary key references auth.users(id) on delete cascade,
  schema_version integer not null,
  snapshot jsonb not null,
  updated_at timestamptz not null default now(),
  device_id text,
  snapshot_hash text not null
);

alter table public.user_snapshots enable row level security;

create policy "users can read own snapshot"
on public.user_snapshots
for select
to authenticated
using (auth.uid() = user_id);

create policy "users can insert own snapshot"
on public.user_snapshots
for insert
to authenticated
with check (auth.uid() = user_id);

create policy "users can update own snapshot"
on public.user_snapshots
for update
to authenticated
using (auth.uid() = user_id)
with check (auth.uid() = user_id);
```

## Current behavior

- Auth is optional and only used from settings. Users request an emailed code and type it into the app (`verifyOtp` with type `email`); the link in the same email still works when opened in the same browser.
- Remote reads go through the same migration-aware persisted-state parse path used by local storage and backup import.
- Push uploads a single latest-version snapshot row for the signed-in user. The upload only succeeds if the cloud row still has the hash this device last saw (or, for a first push, if no row exists yet). Otherwise it is refused as a conflict, so two devices cannot silently overwrite each other.
- Sync status is decided from snapshot hashes only, never from timestamps.
- Manual pull replaces local state through the existing `replacePersistedState` path after confirmation. Manual push and pull remain available in settings as overrides.
- Sync metadata is stored locally outside the domain schema: device id, snapshot hash, snapshot timestamp, and last synced hash metadata.

## Automatic sync

`src/app/sync-engine.ts` syncs while signed in: when the app opens, when it returns to the foreground or comes back online, every 5 minutes while visible, and 2 seconds after an edit. It can be turned off per device in settings ("sync automatically"); "sync now" runs the same logic on demand.

Each run takes the one safe action for the current state:

| state | action |
| --- | --- |
| identical | nothing |
| no cloud copy | push (insert) |
| only this device changed | push (conditional on the cloud hash) |
| only the cloud changed | pull |
| never synced, and this device is empty or untouched demo data | pull |
| never synced, with real local data | stop and ask for push or pull |
| both changed | three-way merge, apply locally, push (conditional) |

The merge (`src/app/sync-merge.ts`) uses the snapshot from the last successful sync as the common ancestor. It is stored locally under `budget-mvp-sync-base`, tagged with the cloud hash it belongs to. Per record (by `id`):

- changed on one side only: that side wins
- changed on both sides: the newer `updatedAt` wins
- deleted on one side, untouched on the other: deleted
- deleted on one side, edited on the other: the edit is kept
- the two halves of a transfer merge as one unit

Afterwards, accounts and categories that one side deleted but the other still references are restored, and duplicate budgets (same month and category) or opening balances (same account) keep the newest. If the result still fails validation, or there is no stored base for the last sync (for example the first sync after upgrading from a build without automatic sync), the run stops and asks for push or pull instead.

If the cloud changes during a run (the conditional upload is refused) or the local data changes while a run is waiting on the network, the run starts over, up to 3 times.

New devices start with empty data rather than the demo data, so a first sync can pull safely. Demo data can still be loaded from the dashboard's welcome card or settings.
- Snapshot hashes are computed over a key-sorted serialization (prefix `fnv1a-c1-`). Hashes from older builds (plain `fnv1a-` prefix) are still recognized, so upgrading does not register as a conflict.