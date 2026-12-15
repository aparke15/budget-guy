# Nothing works without signing in

The app needs an account, by email code or Google, before it shows or stores anything. The current app works signed out and lets a person connect an account later, which means deciding what happens to local data on the first sign-in, and keeping a mode in which none of the server's rules apply. With the server holding the record ([0001](./0001-server-first-with-an-outbox.md)), a signed-out mode would be a second app to build and test.

## Consequences

- Every row belongs to a user from the moment it exists, so access rules have no unowned case.
- Signing out clears the device: the cached reads and the outbox. Commands still waiting in the outbox would go with it, so the app has to deal with them before it clears anything.
- Opening the app offline works only on a device that is already signed in.
