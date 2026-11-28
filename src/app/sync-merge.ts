import { latestPersistedStateSchema } from "../lib/validation";
import type {
  Account,
  Budget,
  Category,
  PersistedState,
  RecurringRule,
  Transaction,
} from "../types";
import { stableStringify } from "./sync";

/**
 * Three-way, record-by-record merge of two snapshots that both started from
 * `base` (the snapshot as of the last successful sync).
 *
 * - A record changed on only one side takes that side's version.
 * - A record changed on both sides takes the version with the newer updatedAt.
 * - A record deleted on one side and untouched on the other stays deleted.
 * - A record deleted on one side but edited on the other is kept, so an edit
 *   is never silently thrown away.
 *
 * The two halves of a transfer are merged as one unit so a transfer can never
 * end up with one side from each device.
 */

export type MergeResult =
  | {
      success: true;
      data: PersistedState;
      /** Records both devices changed, where the newer version won. */
      conflicts: number;
    }
  | {
      success: false;
      error: string;
    };

type TimestampedRecord = { id: string; updatedAt: string };

type MergeUnit<T> = {
  records: T[];
  updatedAt: string;
};

type UnitMap<T> = Map<string, MergeUnit<T>>;

function unitKey(unit: MergeUnit<unknown>): string {
  return stableStringify(unit.records);
}

function latestUpdatedAt(records: TimestampedRecord[]): string {
  return records.reduce(
    (latest, record) => (record.updatedAt > latest ? record.updatedAt : latest),
    ""
  );
}

function toRecordUnits<T extends TimestampedRecord>(records: T[]): UnitMap<T> {
  return new Map(
    records.map((record) => [record.id, { records: [record], updatedAt: record.updatedAt }])
  );
}

function toTransactionUnits(transactions: Transaction[]): UnitMap<Transaction> {
  const units: UnitMap<Transaction> = new Map();

  for (const transaction of transactions) {
    const key =
      transaction.kind === "transfer" && transaction.transferGroupId
        ? `transfer:${transaction.transferGroupId}`
        : `transaction:${transaction.id}`;
    const records = [...(units.get(key)?.records ?? []), transaction].sort((a, b) =>
      a.id.localeCompare(b.id)
    );

    units.set(key, { records, updatedAt: latestUpdatedAt(records) });
  }

  return units;
}

type UnitMergeOutcome<T> = { records: T[]; conflicts: number };

function mergeUnits<T>(
  base: UnitMap<T>,
  local: UnitMap<T>,
  remote: UnitMap<T>
): UnitMergeOutcome<T> {
  // Remote order first, then records only this device has, so the output
  // order is deterministic for the same inputs.
  const keys = [...remote.keys(), ...[...local.keys()].filter((key) => !remote.has(key))];
  const records: T[] = [];
  let conflicts = 0;

  for (const key of keys) {
    const baseUnit = base.get(key);
    const localUnit = local.get(key);
    const remoteUnit = remote.get(key);
    const baseKey = baseUnit ? unitKey(baseUnit) : null;

    if (localUnit && remoteUnit) {
      const localKey = unitKey(localUnit);
      const remoteKey = unitKey(remoteUnit);

      if (localKey === remoteKey || remoteKey === baseKey) {
        records.push(...localUnit.records);
      } else if (localKey === baseKey) {
        records.push(...remoteUnit.records);
      } else {
        conflicts += 1;
        records.push(
          ...(localUnit.updatedAt > remoteUnit.updatedAt ? localUnit : remoteUnit).records
        );
      }

      continue;
    }

    const survivor = localUnit ?? remoteUnit;

    if (!survivor) {
      continue;
    }

    if (baseKey === null) {
      // Added on one side only.
      records.push(...survivor.records);
    } else if (unitKey(survivor) !== baseKey) {
      // Deleted on one side, edited on the other: keep the edit.
      conflicts += 1;
      records.push(...survivor.records);
    }
    // Otherwise deleted on one side and untouched on the other: stays deleted.
  }

  return { records, conflicts };
}

function mergeRecords<T extends TimestampedRecord>(
  base: T[],
  local: T[],
  remote: T[]
): UnitMergeOutcome<T> {
  return mergeUnits(toRecordUnits(base), toRecordUnits(local), toRecordUnits(remote));
}

function keepNewestPerKey<T extends TimestampedRecord>(
  records: T[],
  getKey: (record: T) => string | null
): T[] {
  const newestByKey = new Map<string, T>();

  for (const record of records) {
    const key = getKey(record);

    if (key === null) {
      continue;
    }

    const current = newestByKey.get(key);

    if (!current || record.updatedAt > current.updatedAt) {
      newestByKey.set(key, record);
    }
  }

  return records.filter((record) => {
    const key = getKey(record);
    return key === null || newestByKey.get(key) === record;
  });
}

function findNewestById<T extends TimestampedRecord>(
  id: string,
  sources: T[][]
): T | undefined {
  let newest: T | undefined;

  for (const source of sources) {
    const match = source.find((record) => record.id === id);

    if (match && (!newest || match.updatedAt > newest.updatedAt)) {
      newest = match;
    }
  }

  return newest;
}

/**
 * Puts back accounts and categories that one device deleted while the other
 * still uses them (for example a new transaction in a deleted category), so
 * the merged data stays valid without dropping the new record.
 */
function restoreReferencedRecords(
  merged: PersistedState,
  sources: PersistedState[]
): PersistedState {
  const accountIds = new Set(merged.accounts.map((account) => account.id));
  const categoryIds = new Set(merged.categories.map((category) => category.id));
  const neededAccountIds = new Set<string>();
  const neededCategoryIds = new Set<string>();

  for (const transaction of merged.transactions) {
    neededAccountIds.add(transaction.accountId);

    if (transaction.categoryId) {
      neededCategoryIds.add(transaction.categoryId);
    }

    for (const split of transaction.splits ?? []) {
      neededCategoryIds.add(split.categoryId);
    }
  }

  for (const rule of merged.recurringRules) {
    neededAccountIds.add(rule.accountId);

    if (rule.toAccountId) {
      neededAccountIds.add(rule.toAccountId);
    }

    if (rule.categoryId) {
      neededCategoryIds.add(rule.categoryId);
    }
  }

  for (const budget of merged.budgets) {
    neededCategoryIds.add(budget.categoryId);
  }

  const restoredAccounts: Account[] = [...neededAccountIds]
    .filter((id) => !accountIds.has(id))
    .map((id) => findNewestById(id, sources.map((source) => source.accounts)))
    .filter((account): account is Account => Boolean(account));
  const restoredCategories: Category[] = [...neededCategoryIds]
    .filter((id) => !categoryIds.has(id))
    .map((id) => findNewestById(id, sources.map((source) => source.categories)))
    .filter((category): category is Category => Boolean(category));

  if (restoredAccounts.length === 0 && restoredCategories.length === 0) {
    return merged;
  }

  return {
    ...merged,
    accounts: [...merged.accounts, ...restoredAccounts],
    categories: [...merged.categories, ...restoredCategories],
  };
}

function sortTransactionsByDate(transactions: Transaction[]): Transaction[] {
  return [...transactions].sort((a, b) => b.date.localeCompare(a.date));
}

export function mergeSnapshots(
  base: PersistedState,
  local: PersistedState,
  remote: PersistedState
): MergeResult {
  if (local.version !== remote.version) {
    return {
      success: false,
      error: "this device and the cloud use different data versions. update the app on both devices.",
    };
  }

  const accounts = mergeRecords<Account>(base.accounts, local.accounts, remote.accounts);
  const categories = mergeRecords<Category>(
    base.categories,
    local.categories,
    remote.categories
  );
  const budgets = mergeRecords<Budget>(base.budgets, local.budgets, remote.budgets);
  const recurringRules = mergeRecords<RecurringRule>(
    base.recurringRules,
    local.recurringRules,
    remote.recurringRules
  );
  const transactions = mergeUnits(
    toTransactionUnits(base.transactions),
    toTransactionUnits(local.transactions),
    toTransactionUnits(remote.transactions)
  );

  const merged = restoreReferencedRecords(
    {
      version: local.version,
      accounts: accounts.records,
      categories: categories.records,
      // Both devices can add a budget for the same month and category, or an
      // opening balance for the same account, under different ids.
      budgets: keepNewestPerKey(budgets.records, (budget) =>
        `${budget.month}:${budget.categoryId}`
      ),
      recurringRules: recurringRules.records,
      transactions: sortTransactionsByDate(
        keepNewestPerKey(transactions.records, (transaction) =>
          transaction.kind === "opening-balance" ? transaction.accountId : null
        )
      ),
    },
    [local, remote, base]
  );

  const result = latestPersistedStateSchema.safeParse(merged);

  if (!result.success) {
    return {
      success: false,
      error: `changes on this device and the cloud could not be combined: ${
        result.error.issues[0]?.message ?? "invalid merged data"
      }`,
    };
  }

  return {
    success: true,
    // Return the merged object, not zod's re-serialized copy, so record
    // contents stay exactly as they were on the device that wrote them.
    data: merged,
    conflicts:
      accounts.conflicts +
      categories.conflicts +
      budgets.conflicts +
      recurringRules.conflicts +
      transactions.conflicts,
  };
}
