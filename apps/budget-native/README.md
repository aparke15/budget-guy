# budget guy for iPhone

The iPhone app, being built up screen by screen beside the web app. So far: sign-in with an emailed code, the dashboard, accounts and their registers, everything about transactions (adding, editing, deleting, splits, transfers), recurring transactions (adding and editing them, and posting or skipping each date they fall on), the plan for each month, categories, themes, and deleting the budget or the login itself. It all works offline and is sent later, except those two, which need a connection. Not here yet: making a theme of your own (one made in the web app isn't carried over). Why there's an iPhone app, and how it shares code with the web app, is in [ADR 0008](../../docs/adr/0008-a-native-client-beside-the-web-app.md).

It runs on the same data layer as the web app (`@kit/budget-core`): the same reads, kept on the phone so the app opens offline, and the same outbox for changes made without a connection. On a phone those are kept in SQLite (`packages/budget-core/src/sqlite`), one file per person. The session is kept in the keychain. Screens are in `src/app` (Expo Router), built from `@kit/ui-native`.

iPhone only. Expo SDK 58, React Native 0.88, React 19.3.0.

## Run it on your iPhone (no Mac, no Apple account)

1. Install **Expo Go** from the App Store.
2. Copy `.env.example` to `.env.local` and fill in the project's URL and publishable key (the same ones the web app is built with).
3. From the repo root:

   ```sh
   pnpm install
   pnpm --filter @app/budget-native start
   ```

   If the phone isn't on the same Wi-Fi as the computer, or Windows' firewall blocks port 8081, use `pnpm --filter @app/budget-native start --tunnel`.
4. Scan the QR code with the iPhone's Camera app. It opens in Expo Go.

Everything this app uses (Expo Router, expo-sqlite, the keychain, the network's state, iOS' date picker) is in Expo Go, so it doesn't need a build.

## Tests that use the app

[Maestro](https://maestro.dev) opens the app in an iPhone simulator and uses it the way a person would: it signs in with an emailed code, adds an account and a transaction, adds a category, plans a month, and deletes a login. The flows are in `e2e/`, one YAML file each, and every one starts as someone new with an empty budget.

They run against the fake Supabase from `@kit/testing`, the one the web app's browser tests use, so nothing reaches a real project. The app is built with the fake's address in it, which is why this needs a build of its own and can't use Expo Go. A build for the simulator needs Xcode, and no Apple account.

CI runs them on a Mac (`.github/workflows/iphone.yml`) when the iPhone app or what it's made of changes. It keeps the compiled native part between runs and puts the app's own code in each time (`e2e/embed-js.sh`), so only a change to `pnpm-lock.yaml`, `app.json` and the like compiles everything again. To run them yourself, on a Mac with Xcode and [Maestro installed](https://docs.maestro.dev/getting-started/installing-maestro):

```sh
cd apps/budget-native
export E2E=1 EXPO_PUBLIC_SUPABASE_URL=http://127.0.0.1:54331 EXPO_PUBLIC_SUPABASE_ANON_KEY=fake-anon-key
npx expo prebuild --platform ios --clean
npx expo run:ios --configuration Release
pnpm e2e                # every flow
pnpm e2e e2e/plan.yaml  # one of them
```

`expo run:ios` builds the app, starts a simulator and installs it there; it only has to be run again when the app changes. `pnpm e2e` starts the fake Supabase and runs the flows in whichever simulator is booted. `E2E=1` makes it an app of its own, "budget guy tests", beside the real one (`app.config.ts`): the flows wipe the app they run, and it talks to the fake only. To build the real app on that Mac again, run the `prebuild` line in a new terminal, without those settings.

A flow finds things by the words on them, which are the labels VoiceOver reads. A field's own label is also its id (`tapOn: { id: amount }`), because the same words are in the text above it.

## What to check on the phone

Signing in and the shell:

- [ ] The email code arrives, and iOS offers it above the keyboard.
- [ ] Signing in shows the four tabs, on iOS' own tab bar, with the right one lit.
- [ ] Pull to refresh works on each tab.
- [ ] Force-quit and reopen: still signed in (the session is in the keychain), with no flash of the sign-in screen.
- [ ] Airplane mode, force-quit and reopen: the dashboard and accounts still show, from what the phone last read.
- [ ] Open the app on a new phone in airplane mode, turn it off, press `try again`: the budget opens.
- [ ] Sign out returns to the sign-in screen. Signing in again shows everything again.
- [ ] Light and dark mode follow the phone (paper and midnight from `@kit/palettes`), tab bar included.
- [ ] Nothing sits under the notch or the home bar, and the keyboard doesn't cover the sign-in button.

The dashboard:

- [ ] Cash, owed and net, with "in 30 days" under each, match the web app's dashboard. Big amounts shrink to fit instead of being cut off.
- [ ] Overdue, accounts, coming up, the month's plan and recent all match the web app.
- [ ] Amounts show with their sign and color (`-$4.50` in red, `+$20.00` in green).

Adding a transaction:

- [ ] The round `+` button sits clear of the tab bar on every tab, and isn't covered by it or by a toast.
- [ ] It opens a sheet with the number pad up. Swiping the sheet down closes it.
- [ ] Typing in `paid to` offers earlier payees, and picking one brings its category.
- [ ] The category and account lists open as sheets over the form, and picking closes them.
- [ ] The date opens iOS' calendar, in the app's colors, and the day picked is the day saved.
- [ ] Saving closes the sheet, shows `added …` with `undo`, and the dashboard's figures change. Undo takes it back.
- [ ] Saving with no amount, or no category, says what's missing under the field and keeps the sheet open.
- [ ] In airplane mode: saving still works, the row says `not sent yet`, and `more` counts it as waiting. Back online, it's sent without doing anything.
- [ ] A transfer asks for both accounts and shows as one row in recent.
- [ ] The keyboard doesn't cover the field being typed in, down to `note`.

Accounts and their transactions:

- [ ] Tapping an account, on the dashboard or the accounts tab, opens it with iOS' own bar. The back button and a swipe from the left edge both go back to the list of accounts, from either tab.
- [ ] The account shows current and cleared balances, "in 30 days" and the low point when something is coming up, and its transactions under their dates with the balance after each.
- [ ] `show older` loads more of a long register.
- [ ] On an account, the `+` button starts a transaction on that account.
- [ ] Tapping a transaction, in a register, in recent or in coming up, opens it to edit. Saving changes the row; `delete` removes it and offers `undo`.
- [ ] `split between categories` shares an amount out: it says what's left, won't save until it adds up, and a part can have a minus in front.
- [ ] An opening balance and an adjustment open with their own wording, and no payee or account to change.
- [ ] `add account` makes one, with an opening balance if one is typed; a date after today can't be picked.
- [ ] `edit` on an account changes its name, type and limit. `archive this account` asks first when recurring transactions still use it, and it then shows under `archived`, where it can be brought back.
- [ ] `change the order` moves accounts up and down, and the dashboard follows.
- [ ] `adjust balance` says what saving will add or take off, and offline it says that it needs a connection.

Recurring transactions:

- [ ] Tapping something overdue or coming up that a recurring transaction made opens it: `post it` adds the transaction with the amount and date typed, and offers `undo`; `skip this one` takes it off the list, with `undo`.
- [ ] `edit recurring transaction` on that sheet turns it into the recurring transaction's own form, in place.
- [ ] An account's `recurring transactions` button lists them with when they fall next, and adds one for that account.
- [ ] Adding one: the next date starts on today, `set a last date` and `no last date` work, and a monthly one on the last day of a short month offers `on the last day of every month`.
- [ ] Changing the next date of one with overdue dates says that they'll go away.
- [ ] `skipped` on a recurring transaction lists the skipped dates, and `bring back` puts one back in coming up.
- [ ] `stop after today` ends it, with `undo`; `remove` asks first.
- [ ] `recurring transactions` on the more tab lists every account's, and an account's name there opens that account's list, with back going to the list of accounts.
- [ ] Ordinals read right in the lists: "the 1st of every month", "the 22nd", "the 13th".

## Install it from a Mac

With Xcode on a Mac (Gaius) and the iPhone plugged in, this builds the app and installs it directly, no Expo Go needed. It's also how the app gets native modules Expo Go doesn't have, such as Google sign-in or a widget.

```sh
pnpm install
cd apps/budget-native
npx expo run:ios --device
```

Pick the iPhone when asked. Xcode can sign with a free Apple ID (Xcode → Settings → Accounts), and the iPhone needs Developer Mode on (Settings → Privacy & Security). A build signed this way stops opening after 7 days; build again to renew it. The first run writes an `ios/` folder, which is generated and ignored.

## A real install (later)

Needs the Apple Developer Program ($99 a year) and an Expo account. Then `npx eas-cli build --platform ios --profile preview` builds in the cloud, and `eas submit` sends it to TestFlight. Change `ios.bundleIdentifier` in `app.json` (a placeholder for now) to a reverse domain you own first.

## Checks

`pnpm --filter @app/budget-native typecheck`, `lint` and `test` run in CI like every other package. Only the plain TypeScript is unit tested; screens need a phone.

After a change to what the app depends on, also run `npx expo-doctor` and `npx expo export --platform ios` here: the first checks the versions against the Expo SDK, the second that the iOS bundle still builds.

React's version comes from the workspace catalog (`pnpm-workspace.yaml`), and has to be exactly the one this React Native is built for. `npx expo install --check` says when they disagree.

The plan:

- [ ] The plan tab shows this month: what is spent and earned against the plan, and what is left to plan, then every category with a bar, and they match the web app.
- [ ] The arrows go to other months, and `back to this month` returns. A past month says what was spent, not what's left.
- [ ] Tapping a category opens the plan with the number pad up on that category's amount. `left to plan` stays at the top and changes as amounts are typed.
- [ ] `save` at the top saves and closes. Something that isn't an amount is said under its category and nothing is saved.
- [ ] `fill in …'s amounts` copies last month's plan into the empty ones only.
- [ ] Offline: saving a plan works, and it's sent later.
- [ ] The dashboard's plan rows look the same as the plan tab's, and tapping one goes to the plan tab.

Categories:

- [ ] `more`, then `categories`, lists them by kind and group. Tapping one opens it to rename, regroup or archive.
- [ ] The groups there already are sit under the group field, and tapping one fills it in.
- [ ] An archived category leaves the lists, shows under `archived`, and can be brought back.
- [ ] In a transaction, the category list ends with `add a category…`: it closes the list, opens the category form over the transaction, and saving it puts the new category on the transaction with everything else typed still there.

Themes and the budget:

- [ ] `more` shows the themes, light and dark. Picking one changes every screen at once, tab bar included, and it's still picked after a force-quit.
- [ ] `system` follows light and dark mode again.
- [ ] `budget` says when it was last backed up, the same as the web app's settings.
- [ ] `delete budget` asks for the word `delete`. A wrong word deletes nothing. The right one empties everything and says so, still signed in. In airplane mode it says that the server can't be reached, and nothing is deleted. Try this on a budget you can lose.
- [ ] `delete account` is at the end of `more`, in a red-edged `danger zone`, and asks for the word `delete` too. A wrong word deletes nothing, and the button is still in view, not behind the tab bar. The right one goes to the sign-in screen, which says that it's deleted, and signing in with the same email starts an empty budget. In airplane mode it says that the phone can't tell, and you stay signed in. Try this with a login you can lose: it goes from every app that uses it.
