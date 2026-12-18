# The iPhone app is a second client, on the same data layer

Budget guy gets an iPhone app, built with Expo (React Native), in `apps/budget-native`. It doesn't replace the web app: both are clients of the same database commands ([0001](0001-server-first-with-an-outbox.md)), and the web app keeps deploying.

A home-screen web app can lose what it stores when it goes unused, and a waiting change exists nowhere else. It also can't have a widget or a native sign-in. Those are the reasons for a real app, and a web view in a wrapper would only fix the first.

Swift would mean writing the data layer a second time. React Native runs the one there is, so the two clients can't come to disagree about what a waiting change looks like or when it's sent.

## Consequences

- The data layer is a package, `@kit/budget-core`, and no longer part of the web app. So are the rules that aren't about a screen: money, dates, and what a form's values mean.
- What differs between a browser and a phone is behind three small adapters (`packages/budget-core/src/data/device.ts`): where things are kept, whether there's a connection, and when the app comes back to the front. The browser's are IndexedDB, tabs and page visibility. The phone's are SQLite, the network's state and the app's.
- The outbox stays our own ([0007](0007-the-outbox-is-our-own.md)), once for both. Each client keeps its own queue in its own storage, and each has to keep reading what its older versions queued.
- Sign-in is split the same way: `@kit/auth-core` is who is signed in and whose data is on the device, in plain TypeScript, and `@kit/auth` is the web's screens on top of it. The color palettes are data, in `@kit/palettes`.
- The whole workspace uses one version of React: the one the React Native in use is built for. Shared packages hold React code, and two copies of React in one app don't work. So the web app's React moves when React Native's does.
- Screens aren't shared. The web's are HTML and Tailwind, the phone's are native views, and each is tested where it runs.
- iPhone only. Nothing in the database changes for it.
