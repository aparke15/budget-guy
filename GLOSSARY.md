# budget-guy

A personal budgeting app: accounts, categories, transactions, budgets and recurring rules, kept on-device and synced between a user's devices.

## Language

### Changing the budget data

**Mutation**:
A pure change to the budget data: given the current collections, an input and a context (clock, id source), it yields either the next collections or the issues explaining why it can't apply.
_Avoid_: reducer, updater, action (an action is the store entry point that runs a mutation)

**Commit**:
The single path by which a mutation's result becomes the app's current state; a commit either lands whole or not at all.
_Avoid_: save, write, set

**Store issue**:
The reason a commit was rejected, carried as a stable code plus a sentence a user can read.
_Avoid_: error, validation error, zod issue
