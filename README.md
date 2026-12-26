# budget guy

A personal budgeting app. [The user guide](docs/user-guide.md) says how to use it. It was rebuilt in place, so for now two things live here at once:

| Where | What |
| --- | --- |
| `apps/*`, `packages/*`, `supabase` | the app, which is what's live, as a pnpm workspace |
| the root: `src/`, `public/`, `index.html`, `vite.config.ts` | the old app, which it replaced |

One Cloudflare Pages project builds the app, with `pnpm build` at the root (see `scripts/build.sh`): `main` is the live site, and every other branch is a preview.

The old app stays here, and CI still checks it, until it's clear that nobody needs to go back to it. To go back, revert the commit that changed `scripts/build.sh`, or roll back to an older deployment in the Pages project. Phones that have the app installed are offered either one as an update, and what the old app saved on a device is left alone.

## Commands

`pnpm install` once, at the root, installs everything.

| | Old app | Workspace packages |
| --- | --- | --- |
| Typecheck | `pnpm typecheck` | `pnpm -r run typecheck` |
| Lint | `pnpm lint` | `pnpm -r run lint` |
| Test | `pnpm test:run` | `pnpm -r run test` |
| Build | `pnpm build` | `pnpm -r --if-present run build` |

`node scripts/check.mjs` typechecks, lints and tests only what your branch can have broken, side by side, and prints only what failed. `--all` checks everything, `--no-test` skips the tests, and naming packages checks just those. CI runs the commands above.

For one package: `pnpm --filter @kit/theme test`. The app also has [browser tests](#browser-tests).

To work on the app, run `pnpm dev` in `apps/budget`. `pnpm preview` there builds it and serves it the way Cloudflare does, with its headers, redirects and 404s.

## Packages

| Package | What it has |
| --- | --- |
| `@kit/palettes` | Color themes as JSON, and the math that checks one can be read. Data only, so the iPhone app uses it too. |
| `@kit/theme` | The web's side of themes: the CSS tokens written from the palettes, and the theme picker. After changing the JSON, run `pnpm --filter @kit/theme tokens`. |
| `@kit/ui` | Sheet, toast, button, field, segmented control and bottom nav. Styled only with `@kit/theme`'s color tokens. |
| `@kit/auth-core` | Who is signed in and whose data is on the device, in plain TypeScript: the Supabase clients, signing in with an email code or Google, and signing out, which clears the device. |
| `@kit/auth` | The web's sign-in screens on top of `@kit/auth-core`, and the gate that keeps an app closed until someone is signed in. |
| `@kit/budget-core` | Budget guy's data layer and rules, for the web app and the iPhone app: commands, the outbox, what's read and how waiting changes show over it. See [ADR 0008](docs/adr/0008-a-native-client-beside-the-web-app.md). |
| `@kit/ui-native` | The iPhone app's parts: text, buttons, fields, cards and toasts in the colors of `@kit/palettes`. |
| `@kit/platform` | What every app needs around it: Vite plugins for security headers, the privacy page and installing as an app, and what to do when part of the app won't load. |
| `@kit/testing` | For tests only: the real migrations running in PGlite, and a fake Supabase in front of them that `supabase-js` can't tell from a project. |

### Settings for the app

A build reads these from its environment. All of them end up in the page, so none is a secret. Without the first two the app still opens, and says that sign-in isn't set up.

| Name | What it's for |
| --- | --- |
| `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` | The Supabase project. |
| `VITE_GOOGLE_CLIENT_ID` | Google's OAuth client id for the site. Unset: no Google sign-in. |
| `VITE_TURNSTILE_SITE_KEY` | Cloudflare Turnstile's site key. Unset: no check before a code is emailed. |
| `CONTACT_EMAIL` | The address on the privacy page. |

Each one also opens up the security headers for what it turns on, and nothing more. The tests run sign-in against a stand-in for the server, so none of this is needed to work on it: `pnpm --filter @kit/auth test`.

Why things are the way they are: [`docs/adr/`](docs/adr/).

## Browser tests

Playwright runs the app in Chromium and WebKit at phone size. It tests the build, served by Wrangler the way Cloudflare Pages serves it, so headers, 404s and the service worker are the real ones. The tests are in `apps/budget/e2e/`, named `*.e2e.ts`.

```sh
pnpm --filter @app/budget exec playwright install chromium webkit   # once, and after Playwright is updated
pnpm --filter @app/budget e2e                                        # builds, serves and tests
pnpm --filter @app/budget e2e --project=chromium update.e2e.ts       # one browser, one file
pnpm --filter @app/budget e2e --ui                                   # watch a test run, step by step
```

WebKit also needs system libraries, which `playwright install-deps webkit` installs with the system's package manager. Without them, run Chromium here and leave WebKit to CI. A failed test leaves a trace and a screenshot in `apps/budget/test-results/`; from CI, they're in the run's `browser-test-results` artifact. Open a trace with `playwright show-trace`.

The tests start two servers and stop them afterwards: the app on port 4183 and the fake Supabase on 4184. `E2E_PORT=5000` moves them to 5000 and 5001. A server that's already on those ports is used as it is, so stop a stale one before testing a new build. At most six tests run at once; `--workers=2` leaves more of the machine to other work.

### Writing one

Import `test` and `expect` from `./fixtures.ts`. Each test gets:

| Fixture | What it is |
| --- | --- |
| `app` | `app.open('/accounts')` opens the app and waits for it. `app.tab('plan')` is a tab in the tab bar. |
| `person` | Someone of the test's own in the fake Supabase, already signed in. `person.email`, `person.sentCode()`, `person.requests('/rpc/save_account')`, and `person.trouble(...)` (below). |
| `problems` | Every test fails if the page logged an error, threw, or had something blocked by the content security policy. A test that breaks things on purpose calls `problems.expectSome()`. A browser logs every refused or dropped request, so that includes most tests of trouble. |

`test.use({ signedIn: false })` starts signed out. `test.use({ ownSite: true })` gives the test a site of its own, which it can `site.deploy()` a new version to or `site.stop()`.

```ts
import { expect, test } from './fixtures.ts'

test('saves an account when the reply is lost', async ({ app, page, person, problems }) => {
  problems.expectSome()
  await person.trouble({ kind: 'lose-reply', path: '/rpc/save_account', times: 1 })
  await app.open('/accounts')
  // ...add an account through the screen...
  await expect(page.getByText('checking')).toBeVisible()
  await expect.poll(async () => (await person.requests('/rpc/save_account')).map((r) => r.outcome)).toEqual(['lost', 200])
})
```

Wait for what the person would see, or poll for a condition, and never for an amount of time. Tests run side by side against one fake Supabase, so make trouble through `person`, which keeps it to that person's requests.

### The fake Supabase

`@kit/testing` runs the real migrations in PGlite and puts Supabase's HTTP API in front of them. Requests run as the person in their token, so row-level security and the commands' own checks apply. A unit test uses it without a server:

```ts
import { createClient } from '@supabase/supabase-js'
import { startFakeSupabase } from '@kit/testing'

const fake = await startFakeSupabase()
const supabase = createClient(fake.url, fake.anonKey, { db: { schema: 'budget' }, global: { fetch: fake.fetch } })

await supabase.auth.signInWithOtp({ email })
await supabase.auth.verifyOtp({ email, token: (await fake.sentCode(email))!, type: 'email' })
// or skip the screens: await supabase.auth.setSession(await fake.signIn(email))
```

Trouble, from `fake.trouble(...)` or a browser test's `person.trouble(...)`. Each takes an optional `path`, `method`, `email` and `times`:

| `kind` | What happens |
| --- | --- |
| `offline` | No answer, and the request never arrived. |
| `lose-reply` | The work is done, then the connection drops. The app has to send the command again, and gets the first answer. |
| `error` | A 500, or the `status` and `body` given, without doing the work. |
| `hold` | No answer until `clearTrouble`. For looking at the app while it waits. |
| `slow` | An answer after `ms`. |

`fake.expireTokens(email)` makes their access token run out, so the app has to refresh it. `fake.endSessions(email)` makes it sign in again.

It supports what the app uses and refuses the rest with a 501 that says what was asked, so a query never runs without a filter the app was counting on. A browser test fails if its person got one. Add what's missing in `packages/testing/src/fake-supabase-rest.ts` (data) or `fake-supabase-auth.ts` (sign-in), with a test in `fake-supabase.test.ts`.

Two things Supabase's client does that show up in tests of trouble: it sends a read again by itself, up to three times over seven seconds, when there's no answer or a 503, and it never does that for a command.

## Adding a package

Shared packages are named `@kit/<name>` and live in `packages/<name>`. They are used as TypeScript source, so they have no build step. CI finds them on its own, and fails one that is missing a `typecheck`, `lint` or `test` script.

`package.json`:

```json
{
  "name": "@kit/example",
  "version": "0.0.0",
  "private": true,
  "type": "module",
  "exports": "./src/index.ts",
  "scripts": {
    "typecheck": "tsc",
    "lint": "eslint .",
    "test": "vitest run"
  },
  "devDependencies": {
    "typescript": "catalog:",
    "vitest": "catalog:"
  }
}
```

`tsconfig.json` (the comments in `tsconfig.base.json` say what browser and Node code add):

```json
{ "extends": "../../tsconfig.base.json", "include": ["src"] }
```

`eslint.config.js` (`react` instead of `base` for React code):

```js
export { base as default } from '../../eslint.base.js'
```

Versions that several packages share are in the `catalog` in `pnpm-workspace.yaml`. Depend on another package with `"@kit/theme": "workspace:*"`. Packages never import from apps.
