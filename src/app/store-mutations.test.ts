import { describe, expect, it } from "vitest";

import type { ExpectedOccurrence } from "../lib/expected-occurrences";
import { createSeedState } from "../seed/seed-data";
import type { Account, Transaction } from "../types";
import { checkCollections, type StoreCollections } from "./store-commit";
import * as mutations from "./store-mutations";
import type { MutationContext, MutationResult } from "./store-mutations";

const NOW = "2026-05-01T09:00:00.000Z";

function context(): MutationContext {
  let counter = 0;
  return { now: NOW, createId: (prefix) => `${prefix}-${++counter}` };
}

function seed(): StoreCollections {
  const { version: _version, ...collections } = createSeedState();
  return collections;
}

/** Unwraps a mutation result and runs the commit checks, as the store would. */
function committed(result: MutationResult<object>): StoreCollections {
  if (!result.ok) {
    throw new Error(`expected ok, got ${JSON.stringify(result.issues)}`);
  }
  const checked = checkCollections(result.collections);
  if (!checked.ok) {
    throw new Error(`commit would reject: ${JSON.stringify(checked.issues)}`);
  }
  return checked.collections;
}

function issueCode(result: MutationResult<object>) {
  return result.ok ? null : result.issues[0].code;
}

const newAccount: Account = {
  id: "acct-new",
  name: "brokerage",
  type: "savings",
  createdAt: NOW,
  updatedAt: NOW,
};

describe("account mutations", () => {
  it("creates an account together with its opening balance", () => {
    const next = committed(
      mutations.createAccount(
        seed(),
        { account: newAccount, openingBalance: { amountCents: 5000, date: "2026-05-01" } },
        context()
      )
    );

    expect(next.accounts.map((a) => a.id)).toContain("acct-new");
    expect(next.transactions.find((t) => t.accountId === "acct-new")).toMatchObject({
      id: "txn-1",
      kind: "opening-balance",
      amountCents: 5000,
      createdAt: NOW,
    });
  });

  it("rejects the whole create when the opening balance is invalid", () => {
    const result = mutations.createAccount(
      seed(),
      { account: newAccount, openingBalance: { amountCents: 12.5, date: "2026-05-01" } },
      context()
    );

    expect(issueCode(result)).toBe("invalid-input");
  });

  it("replaces an existing opening balance rather than adding a second", () => {
    const ctx = context();
    const first = committed(
      mutations.upsertAccountOpeningBalance(
        seed(),
        { accountId: "acct-savings", amountCents: 1000, date: "2026-04-01", note: "start" },
        ctx
      )
    );
    const second = committed(
      mutations.upsertAccountOpeningBalance(
        first,
        { accountId: "acct-savings", amountCents: 2000, date: "2026-04-01" },
        ctx
      )
    );

    const openingBalances = second.transactions.filter((t) => t.kind === "opening-balance");
    expect(openingBalances).toHaveLength(1);
    expect(openingBalances[0]).toMatchObject({ amountCents: 2000, note: "start" });
  });

  it("removes the opening balance when set to zero", () => {
    const ctx = context();
    const withBalance = committed(
      mutations.upsertAccountOpeningBalance(
        seed(),
        { accountId: "acct-savings", amountCents: 1000, date: "2026-04-01" },
        ctx
      )
    );
    const cleared = committed(
      mutations.upsertAccountOpeningBalance(
        withBalance,
        { accountId: "acct-savings", amountCents: 0, date: "2026-04-01" },
        ctx
      )
    );

    expect(cleared.transactions.some((t) => t.kind === "opening-balance")).toBe(false);
  });

  it("reports not-found for an opening balance on a missing account", () => {
    const result = mutations.upsertAccountOpeningBalance(
      seed(),
      { accountId: "acct-missing", amountCents: 1000, date: "2026-04-01" },
      context()
    );
    expect(issueCode(result)).toBe("not-found");
  });

  it("edits an account and clears its opening balance in one step", () => {
    const ctx = context();
    const created = committed(
      mutations.createAccount(
        seed(),
        { account: newAccount, openingBalance: { amountCents: 5000, date: "2026-05-01" } },
        ctx
      )
    );

    const edited = committed(
      mutations.editAccount(
        created,
        { id: "acct-new", changes: { name: "renamed" }, openingBalance: null },
        ctx
      )
    );

    expect(edited.accounts.find((a) => a.id === "acct-new")?.name).toBe("renamed");
    expect(edited.transactions.some((t) => t.accountId === "acct-new")).toBe(false);
  });

  it("stamps updatedAt from the context on update", () => {
    const next = committed(
      mutations.updateAccount(seed(), { id: "acct-savings", changes: { name: "rainy day" } }, context())
    );
    expect(next.accounts.find((a) => a.id === "acct-savings")).toMatchObject({
      name: "rainy day",
      updatedAt: NOW,
    });
  });

  it("reports not-found when updating a missing account", () => {
    expect(
      issueCode(mutations.updateAccount(seed(), { id: "nope", changes: {} }, context()))
    ).toBe("not-found");
  });

  it("deleting an account removes its transactions, both sides of its transfers, and its rules", () => {
    const ctx = context();
    const withTransfer = committed(
      mutations.addTransfer(
        seed(),
        { date: "2026-04-15", fromAccountId: "acct-savings", toAccountId: "acct-checking", amountCents: 500 },
        ctx
      )
    );

    const next = committed(mutations.deleteAccount(withTransfer, { id: "acct-savings" }));

    expect(next.accounts.some((a) => a.id === "acct-savings")).toBe(false);
    expect(next.transactions.some((t) => t.kind === "transfer")).toBe(false);
  });

  it("deleting an account removes its opening balance and the rules that use it", () => {
    const ctx = context();
    const withBalance = committed(
      mutations.upsertAccountOpeningBalance(
        seed(),
        { accountId: "acct-credit", amountCents: -2000, date: "2026-04-01" },
        ctx
      )
    );

    const next = committed(mutations.deleteAccount(withBalance, { id: "acct-credit" }));

    expect(next.transactions.some((t) => t.accountId === "acct-credit")).toBe(false);
    expect(next.recurringRules.map((r) => r.id)).not.toContain("rule-streaming");
    expect(next.recurringRules.map((r) => r.id)).toContain("rule-rent");
  });
});

describe("category mutations", () => {
  it("refuses to delete a category that is still in use", () => {
    const result = mutations.deleteCategory(seed(), { id: "cat-rent" });
    expect(issueCode(result)).toBe("category-in-use");
    expect(result.ok ? "" : result.issues[0].message).toMatch(/archive it instead/i);
  });

  it("deletes an unused category", () => {
    const added = committed(
      mutations.addCategory(seed(), {
        id: "cat-unused",
        name: "unused",
        kind: "expense",
        createdAt: NOW,
        updatedAt: NOW,
      })
    );
    const next = committed(mutations.deleteCategory(added, { id: "cat-unused" }));
    expect(next.categories.some((c) => c.id === "cat-unused")).toBe(false);
  });

  it("archives and unarchives using the context clock", () => {
    const ctx = context();
    const archived = committed(mutations.archiveCategory(seed(), { id: "cat-fun" }, ctx));
    expect(archived.categories.find((c) => c.id === "cat-fun")).toMatchObject({
      archivedAt: NOW,
      updatedAt: NOW,
    });

    const restored = committed(mutations.unarchiveCategory(archived, { id: "cat-fun" }, ctx));
    expect(restored.categories.find((c) => c.id === "cat-fun")?.archivedAt).toBeUndefined();
  });
});

describe("transaction mutations", () => {
  it("refuses to add a transfer half as a plain transaction", () => {
    const transferHalf = {
      ...seed().transactions[0],
      id: "txn-x",
      kind: "transfer",
    } as Transaction;
    expect(issueCode(mutations.addTransaction(seed(), transferHalf))).toBe("invalid-input");
  });

  it("an expense moved onto an income category fails the commit checks", () => {
    const result = mutations.updateTransaction(
      seed(),
      { id: "txn-groceries-2026-04-05", changes: { categoryId: "cat-salary" } },
      context()
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(checkCollections(result.collections).ok).toBe(false);
  });

  it("switching a transaction to splits drops its parent category", () => {
    const next = committed(
      mutations.updateTransaction(
        seed(),
        {
          id: "txn-groceries-2026-04-05",
          changes: {
            splits: [
              { id: "s1", categoryId: "cat-groceries", amountCents: -10000 },
              { id: "s2", categoryId: "cat-dining", amountCents: -2450 },
            ],
          },
        },
        context()
      )
    );
    const updated = next.transactions.find((t) => t.id === "txn-groceries-2026-04-05");
    expect(updated?.categoryId).toBeUndefined();
    expect(updated?.splits).toHaveLength(2);
  });

  it("editing one side of a transfer rebuilds the pair and is validated", () => {
    const ctx = context();
    const withTransfer = committed(
      mutations.addTransfer(
        seed(),
        { date: "2026-04-15", fromAccountId: "acct-checking", toAccountId: "acct-savings", amountCents: 500 },
        ctx
      )
    );
    const toSide = withTransfer.transactions.find(
      (t) => t.kind === "transfer" && t.amountCents > 0
    )!;

    const edited = committed(
      mutations.updateTransaction(withTransfer, { id: toSide.id, changes: { amountCents: 750 } }, ctx)
    );
    const amounts = edited.transactions
      .filter((t) => t.kind === "transfer")
      .map((t) => t.amountCents)
      .sort((a, b) => a - b);
    expect(amounts).toEqual([-750, 750]);

    const broken = mutations.updateTransaction(
      withTransfer,
      { id: toSide.id, changes: { accountId: "acct-checking" } },
      ctx
    );
    expect(issueCode(broken)).toBe("invalid-input");
  });

  it("reports a broken transfer pair instead of silently doing nothing", () => {
    const ctx = context();
    const withTransfer = committed(
      mutations.addTransfer(
        seed(),
        { date: "2026-04-15", fromAccountId: "acct-checking", toAccountId: "acct-savings", amountCents: 500 },
        ctx
      )
    );
    const [fromSide] = withTransfer.transactions.filter((t) => t.kind === "transfer");
    const halfOnly = {
      ...withTransfer,
      transactions: withTransfer.transactions.filter(
        (t) => t.kind !== "transfer" || t.id === fromSide.id
      ),
    };

    expect(
      issueCode(
        mutations.updateTransfer(
          halfOnly,
          {
            transferGroupId: fromSide.transferGroupId!,
            transfer: { date: "2026-04-15", fromAccountId: "acct-checking", toAccountId: "acct-savings", amountCents: 1 },
          },
          ctx
        )
      )
    ).toBe("transfer-pair-missing");
  });

  it("updating a transfer keeps both transaction ids and the group id", () => {
    const ctx = context();
    const withTransfer = committed(
      mutations.addTransfer(
        seed(),
        { date: "2026-04-15", fromAccountId: "acct-checking", toAccountId: "acct-savings", amountCents: 500 },
        ctx
      )
    );
    const before = withTransfer.transactions.filter((t) => t.kind === "transfer");
    const groupId = before[0].transferGroupId!;

    const next = committed(
      mutations.updateTransfer(
        withTransfer,
        {
          transferGroupId: groupId,
          transfer: { date: "2026-04-16", fromAccountId: "acct-checking", toAccountId: "acct-credit", amountCents: 900 },
        },
        ctx
      )
    );
    const after = next.transactions.filter((t) => t.kind === "transfer");

    expect(after.map((t) => t.id).sort()).toEqual(before.map((t) => t.id).sort());
    expect(after.every((t) => t.transferGroupId === groupId && t.date === "2026-04-16")).toBe(true);
    expect(after.find((t) => t.amountCents > 0)?.accountId).toBe("acct-credit");
  });

  it("deleting either side of a transfer removes both", () => {
    const ctx = context();
    const withTransfer = committed(
      mutations.addTransfer(
        seed(),
        { date: "2026-04-15", fromAccountId: "acct-checking", toAccountId: "acct-savings", amountCents: 500 },
        ctx
      )
    );
    const side = withTransfer.transactions.find((t) => t.kind === "transfer")!;
    const next = committed(mutations.deleteTransaction(withTransfer, { id: side.id }));
    expect(next.transactions.some((t) => t.kind === "transfer")).toBe(false);
  });

  it("reports not-found when deleting a missing transaction", () => {
    expect(issueCode(mutations.deleteTransaction(seed(), { id: "nope" }))).toBe("not-found");
  });
});

describe("expected occurrence posting", () => {
  const occurrence: ExpectedOccurrence = {
    id: "occ-1",
    recurringRuleId: "rule-streaming",
    ruleName: "streaming",
    kind: "standard",
    date: "2026-04-12",
    amountCents: -1599,
    accountId: "acct-credit",
    categoryId: "cat-fun",
    categoryArchived: false,
    merchant: "streamco",
    status: "due",
    matchedTransactionCount: 0,
    daysFromToday: 0,
  } as ExpectedOccurrence;

  it("posts an occurrence once, then reports already-posted", () => {
    const ctx = context();
    const posted = committed(mutations.postExpectedOccurrence(seed(), occurrence, ctx));
    expect(posted.transactions.find((t) => t.recurringRuleId === "rule-streaming")).toMatchObject({
      id: "txn-1",
      source: "recurring",
      createdAt: NOW,
    });

    expect(issueCode(mutations.postExpectedOccurrence(posted, occurrence, ctx))).toBe(
      "already-posted"
    );
  });
});

describe("recurring transfer posting", () => {
  it("posts a transfer occurrence as one linked recurring pair", () => {
    const occurrence = {
      id: "occ-t",
      recurringRuleId: "rule-save",
      ruleName: "save",
      kind: "transfer",
      date: "2026-04-15",
      amountCents: 2500,
      accountId: "acct-checking",
      toAccountId: "acct-savings",
      categoryArchived: false,
      status: "due",
      matchedTransactionCount: 0,
      daysFromToday: 0,
    } as ExpectedOccurrence;

    const next = committed(mutations.postExpectedOccurrence(seed(), occurrence, context()));
    const pair = next.transactions.filter((t) => t.recurringRuleId === "rule-save");

    expect(pair).toHaveLength(2);
    expect(new Set(pair.map((t) => t.transferGroupId)).size).toBe(1);
    expect(pair.every((t) => t.kind === "transfer" && t.source === "recurring")).toBe(true);
  });
});

describe("budget mutations", () => {
  it("refuses a second budget for the same category and month", () => {
    const result = mutations.addBudget(seed(), {
      id: "budget-dup",
      month: "2026-04",
      categoryId: "cat-rent",
      plannedCents: 1,
      createdAt: NOW,
      updatedAt: NOW,
    });
    expect(issueCode(result)).toBe("duplicate-budget");
  });

  it("refuses to move a budget onto a month/category that already has one", () => {
    const result = mutations.updateBudget(
      seed(),
      { id: "budget-dining-2026-04", changes: { categoryId: "cat-rent" } },
      context()
    );
    expect(issueCode(result)).toBe("duplicate-budget");
  });
});

describe("recurring rule mutations", () => {
  it("generates transactions for a range and returns the summary", () => {
    const ctx = context();
    const result = mutations.generateRecurring(seed(), { startMonth: "2026-05", monthCount: 1 }, ctx);
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    committed(result);
    expect(result.summary.createdOccurrences).toBeGreaterThan(0);
    const generated = result.collections.transactions.filter((t) => t.date.startsWith("2026-05"));
    expect(generated.every((t) => t.createdAt === NOW && t.id.startsWith("txn-"))).toBe(true);
  });

  it("generation is idempotent: a second run only finds duplicates", () => {
    const ctx = context();
    const first = mutations.generateRecurring(seed(), { startMonth: "2026-05", monthCount: 1 }, ctx);
    if (!first.ok) throw new Error("expected ok");
    const second = mutations.generateRecurring(
      first.collections,
      { startMonth: "2026-05", monthCount: 1 },
      ctx
    );
    if (!second.ok) throw new Error("expected ok");
    expect(second.summary.createdOccurrences).toBe(0);
    expect(second.summary.duplicateOccurrences).toBe(first.summary.createdOccurrences);
  });

  it("deleting a rule leaves the transactions it already generated", () => {
    const next = committed(mutations.deleteRecurringRule(seed(), { id: "rule-rent" }));
    expect(next.recurringRules.map((r) => r.id)).not.toContain("rule-rent");
    expect(next.transactions.find((t) => t.id === "txn-rent-2026-04-01")).toMatchObject({
      recurringRuleId: "rule-rent",
    });
  });

  it("reports not-found when deleting a missing rule", () => {
    expect(issueCode(mutations.deleteRecurringRule(seed(), { id: "nope" }))).toBe("not-found");
  });
});
