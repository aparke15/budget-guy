# budget guy

A personal budgeting app. It is being rebuilt in place, so two things live here at once:

| Where | What |
| --- | --- |
| the root: `src/`, `public/`, `index.html`, `vite.config.ts` | the current app, which is what's live |
| `apps/*`, `packages/*`, `supabase` | the rebuild, as a pnpm workspace |

The current app stays at the root and keeps working as it is until the rebuild replaces it. `main` deploys it.

One Cloudflare Pages project builds both, with `pnpm build` at the root: `main` is the current app, and every other branch is a preview of the new one (see `scripts/build.sh`).

## Commands

`pnpm install` once, at the root, installs everything.

| | Current app | Workspace packages |
| --- | --- | --- |
| Typecheck | `pnpm typecheck` | `pnpm -r run typecheck` |
| Lint | `pnpm lint` | `pnpm -r run lint` |
| Test | `pnpm test:run` | `pnpm -r run test` |
| Build | `pnpm build` | `pnpm -r --if-present run build` |

For one package: `pnpm --filter @kit/theme test`.

To work on the new app, run `pnpm dev` in `apps/budget`. `pnpm preview` there builds it and serves it the way Cloudflare does, with its headers, redirects and 404s.

## Packages

| Package | What it has |
| --- | --- |
| `@kit/theme` | Color themes as JSON, the CSS tokens written from them, and the theme picker. After changing the JSON, run `pnpm --filter @kit/theme tokens`. |
| `@kit/ui` | Sheet, toast, button, field, segmented control and bottom nav. Styled only with `@kit/theme`'s color tokens. |
| `@kit/auth` | Sign-in for every app: an email code or Google, the gate that keeps an app closed until someone is signed in, and signing out, which clears the device. |
| `@kit/platform` | What every app needs around it: Vite plugins for security headers, the privacy page and installing as an app, and what to do when part of the app won't load. |

### Settings for the new app

A build reads these from its environment. All of them end up in the page, so none is a secret. Without the first two the app still opens, and says that sign-in isn't set up.

| Name | What it's for |
| --- | --- |
| `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` | The Supabase project. |
| `VITE_GOOGLE_CLIENT_ID` | Google's OAuth client id for the site. Unset: no Google sign-in. |
| `VITE_TURNSTILE_SITE_KEY` | Cloudflare Turnstile's site key. Unset: no check before a code is emailed. |
| `CONTACT_EMAIL` | The address on the privacy page. |

Each one also opens up the security headers for what it turns on, and nothing more. The tests run sign-in against a stand-in for the server, so none of this is needed to work on it: `pnpm --filter @kit/auth test`.

Why things are the way they are: [`docs/adr/`](docs/adr/).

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
