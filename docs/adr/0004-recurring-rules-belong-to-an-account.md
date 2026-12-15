# A recurring rule belongs to one account

Every recurring rule is owned by an account, and is added and edited from that account. Pay, rent and subscriptions are facts about where the money lands or leaves, and the app covers several accounts that each have their own. Owning them there is what lets one account be projected forward without the others.

The alternative is one list of rules for the whole budget, with the account as a field on each. It makes the account look optional, and it hides which rules an account's projection depends on.

## Consequences

- A rule can't exist without an account. Moving a bill to another account means changing the rule's owner, which changes both accounts' projections.
- A view of every rule is a query across accounts, not a place where rules live.
