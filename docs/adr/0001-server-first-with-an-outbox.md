# The server holds the record; the client caches reads and queues writes

Postgres is the one record of the budget. The client keeps a cache of what it has read, so it opens offline, and puts writes in an outbox that is sent when there's a connection. It is not local-first: the device never holds a copy that counts as much as the server's.

The current app does the opposite. Each device keeps a whole snapshot of the budget, and syncing merges snapshots. Every feature then has to work out how two edited copies combine, and balances are worked out again on each device.

## Consequences

- Writes are commands: database functions that either apply in full and return rows, or change nothing and return a list of issues. The outbox holds commands, not changed records, so nothing is ever merged on the client.
- A command can be sent twice when a reply is lost, so each one has to be safe to repeat.
- A queued command can be refused later, after the person has moved on. The app has to show that and let them fix or drop it.
- Balances and projections are computed in SQL. The client shows a figure from the cache as it was last read, and doesn't recompute it.
