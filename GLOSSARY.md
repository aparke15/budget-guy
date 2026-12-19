# budget-guy

A personal budgeting app: accounts, categories, transactions, budgets and recurring transactions, kept on-device and synced between a user's devices.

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

### The ledger

**Ledger**:
Everything one budget holds: its accounts, categories and transactions, in one currency and one time zone. A person owns exactly one.
_Avoid_: budget (the planned amount for a category in a month), workspace, household

**Member**:
Someone who can read and change a ledger. The owner is the member it belongs to: it is deleted with them.
_Avoid_: user, collaborator

**Account**:
A place money is kept or owed: checking, savings, cash or a credit card. It has no stored balance.
_Avoid_: wallet

**Category**:
What a line was for, or where it came from. Each one is either income or expense.
_Avoid_: tag, envelope

**Transaction**:
One thing that happened to money on one date, made of one or more lines. Its kind is standard, transfer, opening balance or adjustment. In the database it is a `txn`.
_Avoid_: entry, record, posting

**Line**:
One amount on one account, with a category if its transaction's kind calls for one. Lines are the only place an amount is stored.
_Avoid_: leg, split (a whole transaction), row

**Split**:
A standard transaction with more than one line: one payment on one account, shared out between categories.
_Avoid_: split transaction, child transaction

**Transfer**:
A transaction with exactly two lines, on different accounts of the same ledger, that add up to zero.
_Avoid_: transfer pair, transfer group

**Opening balance**:
A transaction with one line that says what an account held when it was added. An account has at most one.
_Avoid_: starting balance, initial balance

**Adjustment**:
A transaction with one line that brings an account's balance back in step with the real one.
_Avoid_: correction, reconciliation

**Archive**:
To stop offering an account or category for new transactions. Its history and balance stay, and it can come back.
_Avoid_: delete, hide, close

**Delete**:
To take a transaction out of every balance and list. It can be restored.
_Avoid_: remove, archive (accounts and categories are archived)

### Balances

**Today**:
The current date in the ledger's time zone, whatever the device says.
_Avoid_: now, local date

**Current balance**:
What an account holds today: the sum of its lines dated today or earlier, opening balance included.
_Avoid_: ledger balance, actual balance

**Cleared**:
Said of a transaction that has shown up on the bank's side.
_Avoid_: posted (that is turning an expected transaction into a real one), reconciled, settled

**Cleared balance**:
The sum of an account's lines on cleared transactions, whatever their dates.
_Avoid_: bank balance

**Available credit**:
What is left to spend on a credit card: its limit, less what it owes.
_Avoid_: remaining credit, headroom

**Cash**:
In a total, what the checking, savings and cash accounts hold between them. Archived accounts aren't counted.
_Avoid_: assets, liquid

**Owed**:
In a total, what the credit cards owe between them, as a positive amount.
_Avoid_: debt, liabilities

**Net**:
Cash less owed.
_Avoid_: net worth, total balance

**Register**:
An account's transactions in date order, each with the balance after it.
_Avoid_: history, statement, feed

### Recurring transactions

**Recurring transaction**:
Something that happens to an account on a schedule: pay, rent, a subscription, or a transfer to another account. It belongs to that account, and it isn't itself a transaction: posting one of its occurrences makes one. The code and the database call it a rule.
_Avoid_: recurring rule (in anything a person reads), schedule, template

**Occurrence**:
One date a recurring transaction falls on. It is worked out each time and never stored.
_Avoid_: instance, scheduled transaction, expected transaction

**Pending**:
Said of an occurrence that is neither posted nor skipped.
_Avoid_: due, unpaid, upcoming (a pending occurrence can be in the past)

**Post**:
To turn an occurrence into a transaction, by a person confirming it or by itself on the day. Each occurrence can be posted once.
_Avoid_: generate, pay, match

**Skip**:
To say an occurrence won't happen. It stops being pending and no transaction is made. It can be undone.
_Avoid_: dismiss, ignore, delete

**Overdue**:
Said of a pending occurrence dated before today.
_Avoid_: late, missed

**Stop**:
To give a recurring transaction a last date. Nothing falls after it, and what was pending before it stays pending.
_Avoid_: pause, deactivate, end

**Remove**:
To take a recurring transaction out of use. Nothing is pending for it any more, and the transactions it made stay.
_Avoid_: delete (transactions are deleted), archive (accounts and categories are archived)

**Coming up**:
Pending occurrences, plus transactions dated after today.
_Avoid_: upcoming, scheduled, forecast

**Projected balance**:
What an account would hold on a date: its current balance, plus transactions dated after today and up to that date, plus pending occurrences up to that date, the overdue ones included.
_Avoid_: forecast, expected balance

**Low point**:
The lesser of an account's current balance and its lowest projected balance over the next 30 days, with the date it is reached.
_Avoid_: minimum balance, lowest balance

### Monthly plans

**Plan**:
The planned amounts for one month. Each month stands alone: nothing left over moves to the next.
_Avoid_: budget (that is the whole ledger, to the people using it), envelope, allocation

**Planned amount**:
What a person means to spend on an expense category in a month, or to earn on an income one. Zero or more.
_Avoid_: budgeted, target, limit

**Actual**:
What really happened in a category in a month: the sum of its lines dated in the month, up to today. A refund lowers actual spending. Transfers and opening balances are never part of it.
_Avoid_: spent (an income category has an actual too), activity

### Commands

**Command**:
The only way to change a ledger: a database function that checks membership, then does all of its work or none of it.
_Avoid_: RPC, mutation (the current app's word), action

**Refusal**:
A command's answer when it can't be done: one or more issues, with nothing changed. It is final, so trying again is a new command.
_Avoid_: error, failure

**Issue**:
One reason in a refusal: a stable code, a sentence a person can read, and the path of the input it is about.
_Avoid_: error, validation error

**Replay**:
The same command sent again with the same command id, because the first answer never arrived. It changes nothing and returns the first answer.
_Avoid_: retry, duplicate

**Version**:
How many times a record has been saved. An edit names the version it was made from.
_Avoid_: revision, etag

**Stale**:
Said of an edit made from a version that is no longer the latest. It is refused.
_Avoid_: conflict, outdated

**Client**:
An app a person uses their ledger through: the web app or the iPhone app. Both send the same commands.
_Avoid_: frontend, platform

**Outbox**:
The commands a client has made that the server hasn't answered yet, kept on the device in the order they were made, and sent in that order.
_Avoid_: queue, sync queue

**Waiting**:
Said of a command in the outbox that hasn't been answered. What it changes already shows, marked as waiting.
_Avoid_: pending (that is an occurrence's word), unsynced, offline change

**Export**:
Every row of every ledger as one file, which can be restored into an empty database.
_Avoid_: snapshot (the current app's synced copy), dump

**Backup**:
An export that is known to be stored somewhere safe. One is made every night, and the app shows when the last one was.
_Avoid_: export (it may have been made and then lost), sync
