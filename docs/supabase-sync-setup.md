# Supabase sync setup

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

In the Supabase dashboard, open **Authentication → Emails → Magic Link** and make sure the template includes the code, for example:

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
- Sync status is decided from snapshot hashes only, never from timestamps. A device that has never synced is reported as "first sync" and must choose push or pull explicitly; "sync now" will not push or pull for it.
- Pull replaces local state through the existing `replacePersistedState` path after confirmation.
- Sync metadata is stored locally outside the domain schema: device id, snapshot hash, snapshot timestamp, and last synced hash metadata.
- Snapshot hashes are computed over a key-sorted serialization (prefix `fnv1a-c1-`). Hashes from older builds (plain `fnv1a-` prefix) are still recognized, so upgrading does not register as a conflict.