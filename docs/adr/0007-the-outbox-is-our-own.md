# The outbox is our own code, and the cache is never edited

TanStack DB was the first choice for the client's data. It keeps collections, shows a change before the server has it, and has an offline queue. It was still a release candidate in December 2026. The queue holds changes that exist nowhere else until they're sent, so a new version that reads an old queue differently could lose them. Changing libraries later would have the same problem.

So the outbox is a small module of our own (`packages/budget-core/src/data/outbox.ts`) on IndexedDB, and on SQLite in the iPhone app ([0008](0008-a-native-client-beside-the-web-app.md)). Reads use TanStack Query, whose saved copy can be thrown away at any time.

The two are kept apart. The cache holds only what the server said. A screen shows that with the waiting changes laid over it, worked out each time it reads.

## Consequences

- A refused change needs no undoing, and a restart gives the same screen, because both come from the same two parts.
- The shape of a queued change has to stay readable by later versions of the app. The shape of the cache doesn't: raising `CACHE_VERSION` drops it.
- Every command builds the records as they will look once it's accepted. The tests run each one on the real SQL and compare, so the two can't drift apart.
- Changes go one at a time, in order, from one tab at a time. When one is refused, later changes to the same record are held with it, because they were made on top of it.
- Balances are only marked as out of date while changes wait ([0001](0001-server-first-with-an-outbox.md)).
