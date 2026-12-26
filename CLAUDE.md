# budget-guy

## Checking a change

Run `node scripts/check.mjs` instead of `pnpm -r run typecheck`, `lint` and `test`. It works out which packages the branch can have broken, runs all three side by side in one call, and prints only failures. `--no-test` is quicker while you're still editing. The app's browser tests are separate: see the README.

`npx -y pnpm@12.29.0` takes about three seconds to start, every time. It's only needed for `install`, `add` and anything else that writes the lockfile. To run a script or a tool, use the `pnpm` on the PATH, whatever its version.

On Windows, the `@app/backup` worker test and two of the old app's test files fail on main too. CI runs them on Linux.

## Agent skills

### Issue tracker

Issues are tracked in GitHub Issues for this repo (via the `gh` CLI). See `docs/agents/issue-tracker.md`.

### Triage labels

Uses the five default labels: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: one `GLOSSARY.md` and `docs/adr/` at the repo root. See `docs/agents/domain.md`.
