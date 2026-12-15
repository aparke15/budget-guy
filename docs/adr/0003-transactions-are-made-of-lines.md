# A transaction is made of lines

A transaction has one or more lines, and the amounts live on the lines. A plain purchase has one line. A split has several. A transfer is one transaction with two lines, one in each account, that add up to zero.

In the current app a transfer is a pair of transactions joined by a shared id, and a split is a separate list attached to a transaction. Editing or deleting either half of a pair has to keep the other in step, and every total has to know about both special cases. With lines there is one shape: an account's balance is the sum of its lines, and a transfer can't lose half of itself.

## Consequences

- Code that lists or sums money reads lines. A transaction has no amount of its own.
- That a transfer's lines add up to zero is checked where the write happens, in the database, not only in a form.
