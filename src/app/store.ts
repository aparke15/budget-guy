import { create } from "zustand";

import { getNowIso } from "../lib/dates";
import type { ExpectedOccurrence } from "../lib/expected-occurrences";
import { makeId } from "../lib/ids";
import { createSeedState } from "../seed/seed-data";
import type {
  Account,
  Budget,
  Category,
  PersistedState,
  RecurringGenerationSummary,
  RecurringRule,
  Transaction,
} from "../types";
import { checkCollections, sortTransactions, type StoreCollections } from "./store-commit";
import type { StoreResult } from "./store-issues";
import * as mutations from "./store-mutations";
import type {
  MutationContext,
  MutationResult,
  OpeningBalanceInput,
  TransferInput,
} from "./store-mutations";
import {
  buildPersistedStateSnapshot,
  savePersistedState,
} from "./storage-runtime";

export type { StoreIssue, StoreResult } from "./store-issues";

type AppState = StoreCollections & {
  lastRecurringGenerationSummary: RecurringGenerationSummary | null;

  addAccount: (input: Account) => StoreResult;
  createAccount: (input: {
    account: Account;
    openingBalance?: OpeningBalanceInput;
  }) => StoreResult;
  editAccount: (input: {
    id: string;
    changes: Partial<Account>;
    openingBalance: OpeningBalanceInput | null;
  }) => StoreResult;
  updateAccount: (id: string, input: Partial<Account>) => StoreResult;
  deleteAccount: (id: string) => StoreResult;
  upsertAccountOpeningBalance: (
    accountId: string,
    amountCents: number,
    date: string,
    note?: string
  ) => StoreResult;
  deleteAccountOpeningBalance: (accountId: string) => StoreResult;

  addCategory: (input: Category) => StoreResult;
  updateCategory: (id: string, input: Partial<Category>) => StoreResult;
  archiveCategory: (id: string) => StoreResult;
  unarchiveCategory: (id: string) => StoreResult;
  deleteCategory: (id: string) => StoreResult;

  addTransaction: (input: Transaction) => StoreResult;
  updateTransaction: (id: string, input: Partial<Transaction>) => StoreResult;
  deleteTransaction: (id: string) => StoreResult;
  postExpectedOccurrence: (occurrence: ExpectedOccurrence) => StoreResult;
  addTransfer: (input: TransferInput) => StoreResult;
  updateTransfer: (transferGroupId: string, input: TransferInput) => StoreResult;
  deleteTransfer: (transferGroupId: string) => StoreResult;

  addBudget: (input: Budget) => StoreResult;
  updateBudget: (id: string, input: Partial<Budget>) => StoreResult;
  deleteBudget: (id: string) => StoreResult;

  addRecurringRule: (input: RecurringRule) => StoreResult;
  updateRecurringRule: (id: string, input: Partial<RecurringRule>) => StoreResult;
  deleteRecurringRule: (id: string) => StoreResult;
  generateRecurring: (
    startMonth: string,
    monthCount: number
  ) => StoreResult<{ summary: RecurringGenerationSummary }>;

  replacePersistedState: (state: PersistedState) => StoreResult;
  resetSeedData: () => StoreResult;
};

const emptyCollections: StoreCollections = {
  accounts: [],
  categories: [],
  transactions: [],
  budgets: [],
  recurringRules: [],
};

function getHydratedStoreSlice(persistedState: PersistedState) {
  return {
    accounts: persistedState.accounts,
    categories: persistedState.categories,
    transactions: sortTransactions(persistedState.transactions),
    budgets: persistedState.budgets,
    recurringRules: persistedState.recurringRules,
    lastRecurringGenerationSummary: null,
  };
}

function getStoreCollections(state: StoreCollections): StoreCollections {
  return {
    accounts: state.accounts,
    categories: state.categories,
    transactions: state.transactions,
    budgets: state.budgets,
    recurringRules: state.recurringRules,
  };
}

function createMutationContext(): MutationContext {
  return { now: getNowIso(), createId: makeId };
}

function collectionsOf(persistedState: PersistedState): StoreCollections {
  return getStoreCollections(persistedState);
}

export const useAppStore = create<AppState>((set, get) => {
  /**
   * The store's single write path: run a mutation against the current
   * collections, check the result, and land it whole or not at all.
   */
  function commit<TExtra extends object = object>(
    action: string,
    mutate: (
      collections: StoreCollections,
      context: MutationContext
    ) => MutationResult<TExtra>,
    extraState?: (extra: TExtra) => Partial<AppState>
  ): StoreResult<TExtra> {
    const mutated = mutate(getStoreCollections(get()), createMutationContext());
    if (!mutated.ok) {
      console.warn("rejecting invalid store update", { action, issues: mutated.issues });
      return mutated;
    }

    const checked = checkCollections(mutated.collections);
    if (!checked.ok) {
      console.warn("rejecting invalid store update", { action, issues: checked.issues });
      return checked;
    }

    const { ok: _ok, collections: _collections, ...rest } = mutated;
    const extra = rest as unknown as TExtra;

    set({ ...checked.collections, ...(extraState?.(extra) ?? {}) });

    return { ok: true, ...extra };
  }

  return {
    ...emptyCollections,
    lastRecurringGenerationSummary: null,

    addAccount: (input) =>
      commit("addAccount", (c) => mutations.addAccount(c, input)),
    createAccount: (input) =>
      commit("createAccount", (c, ctx) => mutations.createAccount(c, input, ctx)),
    editAccount: (input) =>
      commit("editAccount", (c, ctx) => mutations.editAccount(c, input, ctx)),
    updateAccount: (id, changes) =>
      commit("updateAccount", (c, ctx) => mutations.updateAccount(c, { id, changes }, ctx)),
    deleteAccount: (id) =>
      commit("deleteAccount", (c) => mutations.deleteAccount(c, { id })),
    upsertAccountOpeningBalance: (accountId, amountCents, date, note) =>
      commit("upsertAccountOpeningBalance", (c, ctx) =>
        mutations.upsertAccountOpeningBalance(c, { accountId, amountCents, date, note }, ctx)
      ),
    deleteAccountOpeningBalance: (accountId) =>
      commit("deleteAccountOpeningBalance", (c) =>
        mutations.deleteAccountOpeningBalance(c, { accountId })
      ),

    addCategory: (input) =>
      commit("addCategory", (c) => mutations.addCategory(c, input)),
    updateCategory: (id, changes) =>
      commit("updateCategory", (c, ctx) => mutations.updateCategory(c, { id, changes }, ctx)),
    archiveCategory: (id) =>
      commit("archiveCategory", (c, ctx) => mutations.archiveCategory(c, { id }, ctx)),
    unarchiveCategory: (id) =>
      commit("unarchiveCategory", (c, ctx) => mutations.unarchiveCategory(c, { id }, ctx)),
    deleteCategory: (id) =>
      commit("deleteCategory", (c) => mutations.deleteCategory(c, { id })),

    addTransaction: (input) =>
      commit("addTransaction", (c) => mutations.addTransaction(c, input)),
    updateTransaction: (id, changes) =>
      commit("updateTransaction", (c, ctx) =>
        mutations.updateTransaction(c, { id, changes }, ctx)
      ),
    deleteTransaction: (id) =>
      commit("deleteTransaction", (c) => mutations.deleteTransaction(c, { id })),
    postExpectedOccurrence: (occurrence) =>
      commit("postExpectedOccurrence", (c, ctx) =>
        mutations.postExpectedOccurrence(c, occurrence, ctx)
      ),
    addTransfer: (input) =>
      commit("addTransfer", (c, ctx) => mutations.addTransfer(c, input, ctx)),
    updateTransfer: (transferGroupId, transfer) =>
      commit("updateTransfer", (c, ctx) =>
        mutations.updateTransfer(c, { transferGroupId, transfer }, ctx)
      ),
    deleteTransfer: (transferGroupId) =>
      commit("deleteTransfer", (c) => mutations.deleteTransfer(c, { transferGroupId })),

    addBudget: (input) =>
      commit("addBudget", (c) => mutations.addBudget(c, input)),
    updateBudget: (id, changes) =>
      commit("updateBudget", (c, ctx) => mutations.updateBudget(c, { id, changes }, ctx)),
    deleteBudget: (id) =>
      commit("deleteBudget", (c) => mutations.deleteBudget(c, { id })),

    addRecurringRule: (input) =>
      commit("addRecurringRule", (c) => mutations.addRecurringRule(c, input)),
    updateRecurringRule: (id, changes) =>
      commit("updateRecurringRule", (c, ctx) =>
        mutations.updateRecurringRule(c, { id, changes }, ctx)
      ),
    deleteRecurringRule: (id) =>
      commit("deleteRecurringRule", (c) => mutations.deleteRecurringRule(c, { id })),
    generateRecurring: (startMonth, monthCount) =>
      commit(
        "generateRecurring",
        (c, ctx) => mutations.generateRecurring(c, { startMonth, monthCount }, ctx),
        ({ summary }) => ({ lastRecurringGenerationSummary: summary })
      ),

    replacePersistedState: (persistedState) =>
      commit(
        "replacePersistedState",
        () => ({ ok: true, collections: collectionsOf(persistedState) }),
        () => ({ lastRecurringGenerationSummary: null })
      ),
    resetSeedData: () =>
      commit(
        "resetSeedData",
        () => ({ ok: true, collections: collectionsOf(createSeedState()) }),
        () => ({ lastRecurringGenerationSummary: null })
      ),
  };
});

useAppStore.subscribe((state) => {
  savePersistedState(buildPersistedStateSnapshot(getStoreCollections(state)));
});

export function initializeAppStore(persistedState: PersistedState): void {
  useAppStore.setState(getHydratedStoreSlice(persistedState));
}
