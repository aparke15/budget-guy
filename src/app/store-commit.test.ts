import { describe, expect, it } from "vitest";

import { createSeedState } from "../seed/seed-data";
import { checkCollections, type StoreCollections } from "./store-commit";

function seedCollections(): StoreCollections {
  const { version: _version, ...collections } = createSeedState();
  return collections;
}

describe("checkCollections", () => {
  it("accepts valid collections and sorts transactions newest first", () => {
    const collections = seedCollections();
    collections.transactions = [...collections.transactions].reverse();

    const result = checkCollections(collections);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const dates = result.collections.transactions.map((t) => t.date);
    expect(dates).toEqual([...dates].sort().reverse());
  });

  it("rejects collections that break a cross-collection rule with a readable store issue", () => {
    const collections = seedCollections();
    collections.transactions = collections.transactions.map((transaction) =>
      transaction.id === "txn-groceries-2026-04-05"
        ? { ...transaction, categoryId: "cat-salary" }
        : transaction
    );

    const result = checkCollections(collections);

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.issues[0]).toMatchObject({
      code: "invalid-data",
      message: '"salary" is an income category, so a transaction can\'t use it for an expense.',
    });
  });

  it("rejects a dangling category reference", () => {
    const collections = seedCollections();
    collections.categories = collections.categories.filter(
      (category) => category.id !== "cat-rent"
    );

    const result = checkCollections(collections);

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.issues.every((issue) => issue.code === "invalid-data")).toBe(true);
  });
});
