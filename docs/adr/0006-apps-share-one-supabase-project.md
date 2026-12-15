# Apps share one Supabase project, with a schema each

Budget and the apps after it use one Supabase project. Each app has its own Postgres schema, and sign-in is shared, so one account works in all of them. This is also why the repo is a workspace: the apps share packages as well as a database.

A project per app would keep them fully apart, at the price of a separate sign-in, and separate settings and upkeep, for each one.

## Consequences

- An app reads and writes only its own schema. Anything two apps need goes through something made to be shared, not through one app's tables.
- The project's limits, settings and outages are shared. A change to sign-in affects every app, so it isn't one app's decision.
- Migrations for every app live together in `supabase/` and run in one order.
