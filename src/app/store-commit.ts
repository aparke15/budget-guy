import { buildLatestPersistedState } from "../lib/persistence";
import { latestPersistedStateSchema } from "../lib/validation";
import type { PersistedStateCollections, Transaction } from "../types";
import { storeIssue, type StoreResult } from "./store-issues";

export type StoreCollections = PersistedStateCollections;

export function sortTransactions(transactions: Transaction[]): Transaction[] {
  return [...transactions].sort((a, b) => b.date.localeCompare(a.date));
}

function capitalize(message: string): string {
  return message.length > 0 ? message[0].toUpperCase() + message.slice(1) : message;
}

/**
 * The checks every commit runs before it lands: the whole snapshot must pass
 * the persisted-state schema, and transactions are put in canonical order.
 */
export function checkCollections(
  collections: StoreCollections
): StoreResult<{ collections: StoreCollections }> {
  const sorted: StoreCollections = {
    ...collections,
    transactions: sortTransactions(collections.transactions),
  };
  const result = latestPersistedStateSchema.safeParse(
    buildLatestPersistedState(sorted)
  );

  if (!result.success) {
    return {
      ok: false,
      issues: result.error.issues.map((issue) =>
        storeIssue(
          "invalid-data",
          capitalize(issue.message),
          issue.path.filter(
            (segment): segment is string | number => typeof segment !== "symbol"
          )
        )
      ),
    };
  }

  return { ok: true, collections: sorted };
}
