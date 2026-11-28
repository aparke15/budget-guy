import { describe, expect, it } from "vitest";

import { createSeedState } from "../seed/seed-data";
import type { PersistedState, Transaction } from "../types";
import { mergeSnapshots } from "./sync-merge";

const T1 = "2026-05-01T10:00:00.000Z";
const T2 = "2026-05-01T11:00:00.000Z";

function clone(state: PersistedState): PersistedState {
  return structuredClone(state);
}

function makeTransaction(id: string, overrides: Partial<Transaction> = {}): Transaction {
  return {
    id,
    kind: "standard",
    date: "2026-05-01",
    amountCents: -1000,
    accountId: "acct-checking",
    categoryId: "cat-groceries",
    source: "manual",
    createdAt: T1,
    updatedAt: T1,
    ...overrides,
  };
}

function makeTransfer(groupId: string, amountCents: number, updatedAt = T1): Transaction[] {
  return [
    {
      id: `${groupId}-out`,
      kind: "transfer",
      date: "2026-05-02",
      amountCents: -amountCents,
      accountId: "acct-checking",
      transferGroupId: groupId,
      source: "manual",
      createdAt: T1,
      updatedAt,
    },
    {
      id: `${groupId}-in`,
      kind: "transfer",
      date: "2026-05-02",
      amountCents,
      accountId: "acct-savings",
      transferGroupId: groupId,
      source: "manual",
      createdAt: T1,
      updatedAt,
    },
  ];
}

function ids(records: { id: string }[]): string[] {
  return records.map((record) => record.id).sort();
}

function mergeOrThrow(base: PersistedState, local: PersistedState, remote: PersistedState) {
  const result = mergeSnapshots(base, local, remote);

  if (!result.success) {
    throw new Error(result.error);
  }

  return result;
}

describe("mergeSnapshots", () => {
  it("keeps transactions added on both devices", () => {
    const base = createSeedState();
    const local = clone(base);
    const remote = clone(base);
    local.transactions.push(makeTransaction("txn-phone"));
    remote.transactions.push(makeTransaction("txn-pc"));

    const result = mergeOrThrow(base, local, remote);

    expect(ids(result.data.transactions)).toEqual(
      ids([...base.transactions, makeTransaction("txn-phone"), makeTransaction("txn-pc")])
    );
    expect(result.conflicts).toBe(0);
  });

  it("applies a deletion from one side when the other side left the record alone", () => {
    const base = createSeedState();
    const local = clone(base);
    const remote = clone(base);
    local.transactions = local.transactions.filter(
      (transaction) => transaction.id !== "txn-dining-2026-04-08"
    );
    remote.transactions.push(makeTransaction("txn-pc"));

    const result = mergeOrThrow(base, local, remote);

    expect(ids(result.data.transactions)).not.toContain("txn-dining-2026-04-08");
    expect(ids(result.data.transactions)).toContain("txn-pc");
  });

  it("takes each side's edits to different records", () => {
    const base = createSeedState();
    const local = clone(base);
    const remote = clone(base);
    local.accounts[0] = { ...local.accounts[0], name: "main checking", updatedAt: T1 };
    remote.categories[2] = { ...remote.categories[2], name: "food", updatedAt: T1 };

    const result = mergeOrThrow(base, local, remote);

    expect(result.data.accounts[0].name).toBe("main checking");
    expect(result.data.categories[2].name).toBe("food");
    expect(result.conflicts).toBe(0);
  });

  it("keeps the newer edit when both sides changed the same record", () => {
    const base = createSeedState();
    const local = clone(base);
    const remote = clone(base);
    local.accounts[0] = { ...local.accounts[0], name: "older", updatedAt: T1 };
    remote.accounts[0] = { ...remote.accounts[0], name: "newer", updatedAt: T2 };

    const result = mergeOrThrow(base, local, remote);

    expect(result.data.accounts[0].name).toBe("newer");
    expect(result.conflicts).toBe(1);
  });

  it("keeps an edit over a deletion of the same record", () => {
    const base = createSeedState();
    const local = clone(base);
    const remote = clone(base);
    local.transactions = local.transactions.map((transaction) =>
      transaction.id === "txn-dining-2026-04-08"
        ? { ...transaction, note: "edited on phone", updatedAt: T1 }
        : transaction
    );
    remote.transactions = remote.transactions.filter(
      (transaction) => transaction.id !== "txn-dining-2026-04-08"
    );

    const result = mergeOrThrow(base, local, remote);
    const kept = result.data.transactions.find(
      (transaction) => transaction.id === "txn-dining-2026-04-08"
    );

    expect(kept?.note).toBe("edited on phone");
    expect(result.conflicts).toBe(1);
  });

  it("merges both halves of a transfer as one unit", () => {
    const base = clone(createSeedState());
    base.transactions.push(...makeTransfer("tg-1", 5000));
    const local = clone(base);
    const remote = clone(base);
    local.transactions = [
      ...local.transactions.filter((transaction) => transaction.transferGroupId !== "tg-1"),
      ...makeTransfer("tg-1", 7000, T1),
    ];
    remote.transactions = [
      ...remote.transactions.filter((transaction) => transaction.transferGroupId !== "tg-1"),
      ...makeTransfer("tg-1", 9000, T2),
    ];

    const result = mergeOrThrow(base, local, remote);
    const transfer = result.data.transactions.filter(
      (transaction) => transaction.transferGroupId === "tg-1"
    );

    expect(transfer.map((transaction) => transaction.amountCents).sort()).toEqual([
      -9000, 9000,
    ]);
    expect(result.conflicts).toBe(1);
  });

  it("restores a deleted category that the other device still uses", () => {
    const base = createSeedState();
    base.categories.push({
      id: "cat-pets",
      name: "pets",
      kind: "expense",
      createdAt: T1,
      updatedAt: T1,
    });
    const local = clone(base);
    const remote = clone(base);
    local.transactions.push(makeTransaction("txn-vet", { categoryId: "cat-pets" }));
    remote.categories = remote.categories.filter((category) => category.id !== "cat-pets");

    const result = mergeOrThrow(base, local, remote);

    expect(ids(result.data.categories)).toContain("cat-pets");
    expect(ids(result.data.transactions)).toContain("txn-vet");
  });

  it("keeps one budget when both devices add one for the same month and category", () => {
    const base = createSeedState();
    const local = clone(base);
    const remote = clone(base);
    const budget = {
      month: "2026-06",
      categoryId: "cat-fun",
      createdAt: T1,
    };
    local.budgets.push({ ...budget, id: "budget-phone", plannedCents: 100, updatedAt: T1 });
    remote.budgets.push({ ...budget, id: "budget-pc", plannedCents: 200, updatedAt: T2 });

    const result = mergeOrThrow(base, local, remote);
    const june = result.data.budgets.filter((item) => item.month === "2026-06");

    expect(june).toHaveLength(1);
    expect(june[0].plannedCents).toBe(200);
  });

  it("returns transactions newest first", () => {
    const base = createSeedState();
    const local = clone(base);
    const remote = clone(base);
    local.transactions.push(makeTransaction("txn-late", { date: "2026-12-31" }));

    const result = mergeOrThrow(base, local, remote);

    expect(result.data.transactions[0].id).toBe("txn-late");
  });

  it("is a no-op when only one side changed", () => {
    const base = createSeedState();
    const local = clone(base);
    local.transactions.push(makeTransaction("txn-phone"));

    const result = mergeOrThrow(base, local, clone(base));

    expect(ids(result.data.transactions)).toEqual(ids(local.transactions));
  });

  it("refuses to merge snapshots from different data versions", () => {
    const base = createSeedState();
    const remote = { ...clone(base), version: 99 } as unknown as PersistedState;

    expect(mergeSnapshots(base, clone(base), remote).success).toBe(false);
  });
});
