# Scheduled occurrences aren't transactions until they're posted

A recurring rule produces scheduled occurrences: what should happen, and when. An occurrence becomes a transaction only when it is posted, and each one can be posted once. Balances count transactions only. Projections add the scheduled occurrences to them.

Creating the transactions ahead of time would be simpler to list, but the record would then hold money that hasn't moved, and changing a rule would mean finding and rewriting transactions it had already made.

## Consequences

- "Once" is enforced by the database, so posting the same occurrence from two devices, or twice from an outbox ([0001](./0001-server-first-with-an-outbox.md)), makes one transaction.
- Changing a rule changes what is scheduled from then on. What was posted stays as it was.
- The app always shows scheduled amounts as scheduled, in words and not by color alone.
