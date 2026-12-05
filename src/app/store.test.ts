import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { loadOrCreatePersistedState } from "./storage";
import { parsePersistedStateJson } from "./storage";
import { createSeedState } from "../seed/seed-data";
import {
  LATEST_PERSISTED_STATE_VERSION,
  type PersistedState,
} from "../types";

const storagekey = "budget-mvp";

class MemoryStorage implements Storage {
  private store = new Map<string, string>();

  get length(): number {
    return this.store.size;
  }

  clear(): void {
    this.store.clear();
  }

  getItem(key: string): string | null {
    return this.store.get(key) ?? null;
  }

  key(index: number): string | null {
    return Array.from(this.store.keys())[index] ?? null;
  }

  removeItem(key: string): void {
    this.store.delete(key);
  }

  setItem(key: string, value: string): void {
    this.store.set(key, value);
  }
}

function guessCategoryKind(categoryId: string): "income" | "expense" {
  return categoryId.includes("income") || categoryId.includes("salary")
    ? "income"
    : "expense";
}

function getReferencedCategoryIds(overrides: Partial<PersistedState>): string[] {
  return [
    ...(overrides.transactions ?? []).flatMap((transaction) => [
      ...(transaction.categoryId ? [transaction.categoryId] : []),
      ...(transaction.splits?.map((split) => split.categoryId) ?? []),
    ]),
    ...(overrides.budgets ?? []).map((budget) => budget.categoryId),
    ...(overrides.recurringRules ?? []).flatMap((rule) =>
      rule.categoryId ? [rule.categoryId] : []
    ),
  ];
}

function createPersistedState(overrides: Partial<PersistedState> = {}): PersistedState {
  const categories = overrides.categories ?? [];
  const existingCategoryIds = new Set(categories.map((category) => category.id));
  const inferredCategories = getReferencedCategoryIds(overrides)
    .filter((categoryId) => !existingCategoryIds.has(categoryId))
    .map((categoryId) => ({
      id: categoryId,
      name: categoryId,
      kind: guessCategoryKind(categoryId),
      createdAt: "2026-04-01T00:00:00.000Z",
      updatedAt: "2026-04-01T00:00:00.000Z",
    }));

  return {
    version: LATEST_PERSISTED_STATE_VERSION,
    accounts: [],
    categories: [...categories, ...inferredCategories],
    transactions: [],
    budgets: [],
    recurringRules: [],
    ...overrides,
  };
}

async function loadStore(initialState?: PersistedState) {
  const localStorage = new MemoryStorage();
  let uuidCounter = 0;

  if (initialState) {
    localStorage.setItem(storagekey, JSON.stringify(initialState));
  }

  vi.stubGlobal("localStorage", localStorage);
  vi.stubGlobal("crypto", {
    randomUUID: vi.fn(() => `generated-uuid-${++uuidCounter}`),
  });
  vi.resetModules();

  const module = await import("./store");
  module.initializeAppStore(loadOrCreatePersistedState(createSeedState));

  function summaryOf(
    result: ReturnType<ReturnType<typeof module.useAppStore.getState>["generateRecurring"]>
  ) {
    if (!result.ok) {
      throw new Error(`generation rejected: ${JSON.stringify(result.issues)}`);
    }
    return result.summary;
  }

  return {
    useAppStore: module.useAppStore,
    generateRecurringForMonth: (month: string) =>
      summaryOf(module.useAppStore.getState().generateRecurring(month, 1)),
    generateRecurringForRange: (startMonth: string, monthCount: number) =>
      summaryOf(module.useAppStore.getState().generateRecurring(startMonth, monthCount)),
    localStorage,
  };
}

describe("app store", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-04-21T12:34:56.000Z"));
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("hydrates from persisted state and sorts transactions newest first", async () => {
    const persisted = createPersistedState({
      transactions: [
        {
          id: "txn-older",
          kind: "standard",
          date: "2026-04-01",
          amountCents: -100,
          accountId: "acct-1",
          categoryId: "cat-1",
          source: "manual",
          createdAt: "2026-04-01T00:00:00.000Z",
          updatedAt: "2026-04-01T00:00:00.000Z",
        },
        {
          id: "txn-newer",
          kind: "standard",
          date: "2026-04-10",
          amountCents: -200,
          accountId: "acct-1",
          categoryId: "cat-1",
          source: "manual",
          createdAt: "2026-04-10T00:00:00.000Z",
          updatedAt: "2026-04-10T00:00:00.000Z",
        },
      ],
    });
    const { useAppStore } = await loadStore(persisted);

    expect(useAppStore.getState().transactions.map((item) => item.id)).toEqual([
      "txn-newer",
      "txn-older",
    ]);
  });

  it("updates entities and persists the latest state to local storage", async () => {
    const persisted = createPersistedState({
      accounts: [
        {
          id: "acct-1",
          name: "checking",
          type: "checking",
          createdAt: "2026-04-01T00:00:00.000Z",
          updatedAt: "2026-04-01T00:00:00.000Z",
        },
      ],
    });
    const { useAppStore, localStorage } = await loadStore(persisted);

    useAppStore.getState().updateAccount("acct-1", {
      name: "main checking",
      type: "savings",
    });

    expect(useAppStore.getState().accounts[0]).toMatchObject({
      id: "acct-1",
      name: "main checking",
      type: "savings",
      createdAt: "2026-04-01T00:00:00.000Z",
      updatedAt: "2026-04-21T12:34:56.000Z",
    });

    const saved = JSON.parse(localStorage.getItem(storagekey) ?? "null") as PersistedState;

    expect(saved.accounts[0]).toMatchObject({
      id: "acct-1",
      name: "main checking",
      type: "savings",
      updatedAt: "2026-04-21T12:34:56.000Z",
    });
  });

  it("rejects invalid account updates before committing state", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const persisted = createPersistedState({
      accounts: [
        {
          id: "acct-1",
          name: "checking",
          type: "checking",
          createdAt: "2026-04-01T00:00:00.000Z",
          updatedAt: "2026-04-01T00:00:00.000Z",
        },
      ],
    });
    const { useAppStore, localStorage } = await loadStore(persisted);

    const before = localStorage.getItem(storagekey);
    const result = useAppStore.getState().updateAccount("acct-1", {
      creditLimitCents: 1000,
    });

    expect(result).toEqual({
      ok: false,
      issues: [
        expect.objectContaining({
          code: "invalid-data",
          message: "only credit card accounts can have a credit limit.",
        }),
      ],
    });
    expect(useAppStore.getState().accounts[0]).not.toHaveProperty("creditLimitCents");
    expect(localStorage.getItem(storagekey)).toBe(before);
  });

  it("creates an account with its opening balance in one commit", async () => {
    const { useAppStore, localStorage } = await loadStore(createPersistedState());
    const writes = vi.spyOn(localStorage, "setItem");

    const result = useAppStore.getState().createAccount({
      account: {
        id: "acct-new",
        name: "checking",
        type: "checking",
        createdAt: "2026-04-21T12:34:56.000Z",
        updatedAt: "2026-04-21T12:34:56.000Z",
      },
      openingBalance: { amountCents: 10000, date: "2026-04-01" },
    });

    expect(result).toEqual({ ok: true });
    expect(useAppStore.getState().transactions).toEqual([
      expect.objectContaining({ accountId: "acct-new", kind: "opening-balance", amountCents: 10000 }),
    ]);
    expect(writes.mock.calls.filter(([key]) => key === storagekey)).toHaveLength(1);
  });

  it("replaces the full persisted state and saves it immediately", async () => {
    const persisted = createPersistedState({
      accounts: [
        {
          id: "acct-old",
          name: "old",
          type: "cash",
          createdAt: "2026-04-01T00:00:00.000Z",
          updatedAt: "2026-04-01T00:00:00.000Z",
        },
      ],
    });
    const replacement = createPersistedState({
      accounts: [
        {
          id: "acct-new",
          name: "new checking",
          type: "checking",
          createdAt: "2026-04-21T00:00:00.000Z",
          updatedAt: "2026-04-21T00:00:00.000Z",
        },
      ],
      categories: [
        {
          id: "cat-1",
          name: "rent",
          kind: "expense",
          createdAt: "2026-04-21T00:00:00.000Z",
          updatedAt: "2026-04-21T00:00:00.000Z",
        },
      ],
    });
    const { useAppStore, localStorage, generateRecurringForMonth } = await loadStore(persisted);

    generateRecurringForMonth("2026-04");

    useAppStore.getState().replacePersistedState(replacement);

    expect(useAppStore.getState().accounts).toEqual(replacement.accounts);
    expect(useAppStore.getState().categories).toEqual(replacement.categories);
    expect(useAppStore.getState().lastRecurringGenerationSummary).toBeNull();
    expect(JSON.parse(localStorage.getItem(storagekey) ?? "null")).toEqual(replacement);
  });

  it("does not mutate store state when import parsing fails", async () => {
    const persisted = createPersistedState({
      accounts: [
        {
          id: "acct-1",
          name: "checking",
          type: "checking",
          createdAt: "2026-04-01T00:00:00.000Z",
          updatedAt: "2026-04-01T00:00:00.000Z",
        },
      ],
    });
    const { useAppStore, localStorage } = await loadStore(persisted);

    const beforeState = useAppStore.getState().accounts;
    const result = parsePersistedStateJson("{bad json}");

    expect(result.success).toBe(false);
    expect(useAppStore.getState().accounts).toEqual(beforeState);
    expect(JSON.parse(localStorage.getItem(storagekey) ?? "null")).toEqual(persisted);
  });

  it("generates recurring transactions once per month and keeps them sorted", async () => {
    const persisted = createPersistedState({
      accounts: [
        {
          id: "acct-1",
          name: "checking",
          type: "checking",
          createdAt: "2026-04-01T00:00:00.000Z",
          updatedAt: "2026-04-01T00:00:00.000Z",
        },
      ],
      categories: [
        {
          id: "cat-1",
          name: "rent",
          kind: "expense",
          createdAt: "2026-04-01T00:00:00.000Z",
          updatedAt: "2026-04-01T00:00:00.000Z",
        },
      ],
      transactions: [
        {
          id: "txn-existing",
          kind: "standard",
          date: "2026-04-02",
          amountCents: -500,
          accountId: "acct-1",
          categoryId: "cat-1",
          source: "manual",
          createdAt: "2026-04-02T00:00:00.000Z",
          updatedAt: "2026-04-02T00:00:00.000Z",
        },
      ],
      recurringRules: [
        {
          id: "rule-1",
          kind: "standard",
          name: "rent",
          amountCents: -180000,
          accountId: "acct-1",
          categoryId: "cat-1",
          frequency: "monthly",
          startDate: "2026-01-01",
          active: true,
          dayOfMonth: 15,
          createdAt: "2026-04-01T00:00:00.000Z",
          updatedAt: "2026-04-01T00:00:00.000Z",
        },
      ],
    });
    const { useAppStore, localStorage, generateRecurringForMonth } = await loadStore(persisted);

    const firstSummary = generateRecurringForMonth("2026-04");

    expect(useAppStore.getState().transactions).toHaveLength(2);
    expect(firstSummary).toEqual(useAppStore.getState().lastRecurringGenerationSummary);
    expect(useAppStore.getState().lastRecurringGenerationSummary).toMatchObject({
      startMonth: "2026-04",
      endMonth: "2026-04",
      monthCount: 1,
      createdTransactions: 1,
      createdTransfers: 0,
      duplicateOccurrences: 0,
    });
    expect(useAppStore.getState().transactions[0]).toMatchObject({
      id: "txn-generated-uuid-1",
      kind: "standard",
      date: "2026-04-15",
      amountCents: -180000,
      accountId: "acct-1",
      categoryId: "cat-1",
      source: "recurring",
      recurringRuleId: "rule-1",
      createdAt: "2026-04-21T12:34:56.000Z",
      updatedAt: "2026-04-21T12:34:56.000Z",
    });
    expect(useAppStore.getState().transactions.map((item) => item.id)).toEqual([
      "txn-generated-uuid-1",
      "txn-existing",
    ]);

    const secondSummary = generateRecurringForMonth("2026-04");

    expect(useAppStore.getState().transactions).toHaveLength(2);
    expect(secondSummary).toEqual(useAppStore.getState().lastRecurringGenerationSummary);
    expect(useAppStore.getState().lastRecurringGenerationSummary).toMatchObject({
      startMonth: "2026-04",
      endMonth: "2026-04",
      monthCount: 1,
      createdTransactions: 0,
      createdTransfers: 0,
      duplicateOccurrences: 1,
    });

    const saved = JSON.parse(localStorage.getItem(storagekey) ?? "null") as PersistedState;

    expect(saved.transactions).toHaveLength(2);
  });

  it("refuses to generate on top of an invalid half transfer instead of saving it", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const { useAppStore } = await loadStore(
      createPersistedState({
        accounts: [
          {
            id: "acct-checking",
            name: "checking",
            type: "checking",
            createdAt: "2026-04-01T00:00:00.000Z",
            updatedAt: "2026-04-01T00:00:00.000Z",
          },
          {
            id: "acct-savings",
            name: "savings",
            type: "savings",
            createdAt: "2026-04-01T00:00:00.000Z",
            updatedAt: "2026-04-01T00:00:00.000Z",
          },
        ],
        recurringRules: [
          {
            id: "rule-transfer",
            kind: "transfer",
            name: "save",
            amountCents: 2500,
            accountId: "acct-checking",
            toAccountId: "acct-savings",
            frequency: "monthly",
            startDate: "2026-01-01",
            active: true,
            dayOfMonth: 15,
            createdAt: "2026-04-01T00:00:00.000Z",
            updatedAt: "2026-04-01T00:00:00.000Z",
          },
        ],
      })
    );

    useAppStore.setState({
      transactions: [
        {
          id: "txn-transfer-out",
          kind: "transfer",
          date: "2026-04-15",
          amountCents: -2500,
          accountId: "acct-checking",
          source: "recurring",
          recurringRuleId: "rule-transfer",
          transferGroupId: "transfer-1",
          createdAt: "2026-04-15T00:00:00.000Z",
          updatedAt: "2026-04-15T00:00:00.000Z",
        },
      ],
    });

    const result = useAppStore.getState().generateRecurring("2026-04", 1);

    expect(result.ok).toBe(false);
    expect(useAppStore.getState().transactions).toHaveLength(1);
    expect(useAppStore.getState().transactions[0]).toMatchObject({
      id: "txn-transfer-out",
      recurringRuleId: "rule-transfer",
      date: "2026-04-15",
    });
  });

  it("resets state back to seeded data", async () => {
    const persisted = createPersistedState({
      accounts: [
        {
          id: "acct-custom",
          name: "custom",
          type: "cash",
          createdAt: "2026-04-01T00:00:00.000Z",
          updatedAt: "2026-04-01T00:00:00.000Z",
        },
      ],
    });
    const { useAppStore, localStorage, generateRecurringForMonth } = await loadStore(persisted);

    generateRecurringForMonth("2026-04");

    useAppStore.getState().resetSeedData();

    const seeded = createSeedState();

    expect(useAppStore.getState().accounts).toEqual(seeded.accounts);
    expect(useAppStore.getState().categories).toEqual(seeded.categories);
    expect(useAppStore.getState().budgets).toEqual(seeded.budgets);
    expect(useAppStore.getState().recurringRules).toEqual(seeded.recurringRules);
    expect(useAppStore.getState().lastRecurringGenerationSummary).toBeNull();
    expect(useAppStore.getState().transactions).toEqual(
      [...seeded.transactions].sort((left, right) =>
        right.date.localeCompare(left.date)
      )
    );

    const saved = JSON.parse(localStorage.getItem(storagekey) ?? "null") as PersistedState;

    expect(saved.accounts).toEqual(seeded.accounts);
  });

  it("rejects invalid transaction updates and keeps the previous transaction intact", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const persisted = createPersistedState({
      categories: [
        {
          id: "cat-food",
          name: "food",
          kind: "expense",
          createdAt: "2026-04-01T00:00:00.000Z",
          updatedAt: "2026-04-01T00:00:00.000Z",
        },
        {
          id: "cat-home",
          name: "home",
          kind: "expense",
          createdAt: "2026-04-01T00:00:00.000Z",
          updatedAt: "2026-04-01T00:00:00.000Z",
        },
      ],
      transactions: [
        {
          id: "txn-standard",
          kind: "standard",
          date: "2026-04-12",
          amountCents: -3000,
          accountId: "acct-checking",
          categoryId: "cat-food",
          source: "manual",
          createdAt: "2026-04-12T00:00:00.000Z",
          updatedAt: "2026-04-12T00:00:00.000Z",
        },
      ],
    });
    const { useAppStore } = await loadStore(persisted);

    const result = useAppStore.getState().updateTransaction("txn-standard", {
      amountCents: -3000,
      splits: [
        {
          id: "split-1",
          categoryId: "cat-food",
          amountCents: -1500,
        },
      ],
    });

    expect(useAppStore.getState().transactions[0]).toMatchObject({
      id: "txn-standard",
      categoryId: "cat-food",
      amountCents: -3000,
    });
    expect(useAppStore.getState().transactions[0]).not.toHaveProperty("splits");
    expect(result.ok).toBe(false);
  });

});
