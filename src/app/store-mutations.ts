import { hasBudgetForMonthCategory } from "../features/budgets/budget-page-helpers";
import type { ExpectedOccurrence } from "../lib/expected-occurrences";
import {
  createOpeningBalanceTransaction,
  createTransactionFromExpectedOccurrence,
  createTransferTransactions,
} from "../lib/factories";
import { generateRecurringTransactionsForRange } from "../lib/recurring-generation";
import { countTransactionsReferencingCategory } from "../lib/transaction-splits";
import type {
  Account,
  Budget,
  Category,
  RecurringGenerationSummary,
  RecurringRule,
  Transaction,
} from "../types";
import type { StoreCollections } from "./store-commit";
import { fail, type StoreResult } from "./store-issues";

/** The clock and id source a mutation may use. Tests pass fixed ones. */
export type MutationContext = {
  now: string;
  createId: (prefix: string) => string;
};

export type MutationResult<TExtra extends object = object> = StoreResult<
  { collections: StoreCollections } & TExtra
>;

export type TransferInput = {
  date: string;
  fromAccountId: string;
  toAccountId: string;
  amountCents: number;
  note?: string;
};

export type OpeningBalanceInput = {
  amountCents: number;
  date: string;
  note?: string;
};

function ok(collections: StoreCollections): MutationResult {
  return { ok: true, collections };
}

function notFound(kind: string): MutationResult<never> {
  return fail("not-found", `that ${kind} no longer exists.`);
}

/** Factories throw on bad input; a mutation reports it as a store issue. */
function attempt<T>(build: () => T): { ok: true; value: T } | ReturnType<typeof fail> {
  try {
    return { ok: true, value: build() };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return fail("invalid-input", message);
  }
}

function replaceById<T extends { id: string }>(
  items: T[],
  id: string,
  update: (item: T) => T
): T[] | null {
  let found = false;
  const next = items.map((item) => {
    if (item.id !== id) return item;
    found = true;
    return update(item);
  });
  return found ? next : null;
}

function removeById<T extends { id: string }>(items: T[], id: string): T[] | null {
  const next = items.filter((item) => item.id !== id);
  return next.length === items.length ? null : next;
}

// ─── Accounts ────────────────────────────────────────────────────────────────

export function addAccount(collections: StoreCollections, account: Account): MutationResult {
  return ok({ ...collections, accounts: [...collections.accounts, account] });
}

export function updateAccount(
  collections: StoreCollections,
  input: { id: string; changes: Partial<Account> },
  context: MutationContext
): MutationResult {
  const accounts = replaceById(collections.accounts, input.id, (account) => ({
    ...account,
    ...input.changes,
    updatedAt: context.now,
  }));
  return accounts ? ok({ ...collections, accounts }) : notFound("account");
}

function removeTransactionsForDeletedAccount(
  transactions: Transaction[],
  accountId: string
): Transaction[] {
  const transferGroupIds = new Set(
    transactions
      .filter((transaction) => transaction.accountId === accountId)
      .map((transaction) => transaction.transferGroupId)
      .filter((id): id is string => Boolean(id))
  );

  return transactions.filter(
    (transaction) =>
      transaction.accountId !== accountId &&
      !(transaction.transferGroupId && transferGroupIds.has(transaction.transferGroupId))
  );
}

export function deleteAccount(
  collections: StoreCollections,
  input: { id: string }
): MutationResult {
  const accounts = removeById(collections.accounts, input.id);
  if (!accounts) return notFound("account");

  return ok({
    ...collections,
    accounts,
    transactions: removeTransactionsForDeletedAccount(collections.transactions, input.id),
    recurringRules: collections.recurringRules.filter(
      (rule) => rule.accountId !== input.id && rule.toAccountId !== input.id
    ),
  });
}

function isOpeningBalanceFor(accountId: string) {
  return (transaction: Transaction) =>
    transaction.accountId === accountId && transaction.kind === "opening-balance";
}

export function upsertAccountOpeningBalance(
  collections: StoreCollections,
  input: OpeningBalanceInput & { accountId: string },
  context: MutationContext
): MutationResult {
  const { accountId, amountCents, date, note } = input;

  if (!collections.accounts.some((account) => account.id === accountId)) {
    return notFound("account");
  }

  const isOpeningBalance = isOpeningBalanceFor(accountId);
  const existing = collections.transactions.find(isOpeningBalance);
  const withoutOpeningBalance = collections.transactions.filter(
    (transaction) => !isOpeningBalance(transaction)
  );

  if (amountCents === 0) {
    return ok({ ...collections, transactions: withoutOpeningBalance });
  }

  const built = attempt(() =>
    createOpeningBalanceTransaction({
      accountId,
      amountCents,
      date,
      note: note ?? existing?.note,
      existing,
      context,
    })
  );
  if (!built.ok) return built;

  return ok({ ...collections, transactions: [...withoutOpeningBalance, built.value] });
}

export function deleteAccountOpeningBalance(
  collections: StoreCollections,
  input: { accountId: string }
): MutationResult {
  const isOpeningBalance = isOpeningBalanceFor(input.accountId);
  return ok({
    ...collections,
    transactions: collections.transactions.filter((transaction) => !isOpeningBalance(transaction)),
  });
}

/** An account and its opening balance land together or not at all. */
export function createAccount(
  collections: StoreCollections,
  input: { account: Account; openingBalance?: OpeningBalanceInput },
  context: MutationContext
): MutationResult {
  const added = addAccount(collections, input.account);
  if (!added.ok || !input.openingBalance) return added;

  return upsertAccountOpeningBalance(
    added.collections,
    { accountId: input.account.id, ...input.openingBalance },
    context
  );
}

/**
 * Account edits and their opening balance land together. `openingBalance:
 * null` removes any opening balance.
 */
export function editAccount(
  collections: StoreCollections,
  input: { id: string; changes: Partial<Account>; openingBalance: OpeningBalanceInput | null },
  context: MutationContext
): MutationResult {
  const updated = updateAccount(collections, { id: input.id, changes: input.changes }, context);
  if (!updated.ok) return updated;

  return input.openingBalance
    ? upsertAccountOpeningBalance(
        updated.collections,
        { accountId: input.id, ...input.openingBalance },
        context
      )
    : deleteAccountOpeningBalance(updated.collections, { accountId: input.id });
}

// ─── Categories ──────────────────────────────────────────────────────────────

export function addCategory(collections: StoreCollections, category: Category): MutationResult {
  return ok({ ...collections, categories: [...collections.categories, category] });
}

export function updateCategory(
  collections: StoreCollections,
  input: { id: string; changes: Partial<Category> },
  context: MutationContext
): MutationResult {
  const categories = replaceById(collections.categories, input.id, (category) => ({
    ...category,
    ...input.changes,
    updatedAt: context.now,
  }));
  return categories ? ok({ ...collections, categories }) : notFound("category");
}

export function archiveCategory(
  collections: StoreCollections,
  input: { id: string },
  context: MutationContext
): MutationResult {
  return updateCategory(
    collections,
    { id: input.id, changes: { archivedAt: context.now } },
    context
  );
}

export function unarchiveCategory(
  collections: StoreCollections,
  input: { id: string },
  context: MutationContext
): MutationResult {
  const categories = replaceById(collections.categories, input.id, (category) => {
    const { archivedAt: _archivedAt, ...rest } = category;
    return { ...rest, updatedAt: context.now };
  });
  return categories ? ok({ ...collections, categories }) : notFound("category");
}

export function deleteCategory(
  collections: StoreCollections,
  input: { id: string }
): MutationResult {
  const { id } = input;
  const inUse =
    collections.budgets.some((budget) => budget.categoryId === id) ||
    collections.recurringRules.some((rule) => rule.categoryId === id) ||
    countTransactionsReferencingCategory(collections.transactions, id) > 0;

  if (inUse) {
    return fail(
      "category-in-use",
      "this category is still used by transactions, budgets or recurring rules. archive it instead."
    );
  }

  const categories = removeById(collections.categories, id);
  return categories ? ok({ ...collections, categories }) : notFound("category");
}

// ─── Transactions ────────────────────────────────────────────────────────────

function normalizeTransactionUpdate(
  existing: Transaction,
  input: Partial<Transaction>
): Partial<Transaction> {
  const nextKind = input.kind ?? existing.kind;

  if (nextKind !== "standard") {
    return { ...input, categoryId: undefined, splits: undefined };
  }
  if (input.splits !== undefined) {
    return { ...input, categoryId: undefined };
  }
  if (input.categoryId !== undefined) {
    return { ...input, splits: undefined };
  }
  return input;
}

function buildUpdatedTransaction(
  existing: Transaction,
  input: Partial<Transaction>,
  now: string
): Transaction {
  const next = {
    ...existing,
    ...normalizeTransactionUpdate(existing, input),
    updatedAt: now,
  };

  if (next.kind !== "standard") {
    const { categoryId: _categoryId, splits: _splits, ...rest } = next;
    return rest as Transaction;
  }
  if (next.splits != null) {
    const { categoryId: _categoryId, ...rest } = next;
    return rest as Transaction;
  }
  if (next.categoryId != null) {
    const { splits: _splits, ...rest } = next;
    return rest as Transaction;
  }
  return next;
}

function getTransferPair(transactions: Transaction[], transferGroupId: string) {
  const group = transactions.filter(
    (transaction) => transaction.transferGroupId === transferGroupId
  );
  return {
    fromTransaction: group.find((transaction) => transaction.amountCents < 0),
    toTransaction: group.find((transaction) => transaction.amountCents > 0),
  };
}

function withoutTransferGroup(transactions: Transaction[], transferGroupId: string) {
  return transactions.filter((transaction) => transaction.transferGroupId !== transferGroupId);
}

function transferPairMissing(transferGroupId: string): MutationResult<never> {
  return fail(
    "transfer-pair-missing",
    `this transfer is missing one of its two sides (${transferGroupId}).`
  );
}

export function addTransaction(
  collections: StoreCollections,
  transaction: Transaction
): MutationResult {
  if (transaction.kind === "transfer") {
    return fail("invalid-input", "transfers must be added as a transfer, not a single transaction.");
  }
  return ok({ ...collections, transactions: [...collections.transactions, transaction] });
}

export function updateTransfer(
  collections: StoreCollections,
  input: { transferGroupId: string; transfer: TransferInput },
  context: MutationContext
): MutationResult {
  const { transferGroupId } = input;
  const pair = getTransferPair(collections.transactions, transferGroupId);

  if (!pair.fromTransaction || !pair.toTransaction) {
    return transferPairMissing(transferGroupId);
  }

  const built = attempt(() =>
    createTransferTransactions({
      input: input.transfer,
      existing: {
        transferGroupId,
        fromTransaction: pair.fromTransaction,
        toTransaction: pair.toTransaction,
      },
      context,
    })
  );
  if (!built.ok) return built;

  return ok({
    ...collections,
    transactions: [...withoutTransferGroup(collections.transactions, transferGroupId), ...built.value],
  });
}

export function updateTransaction(
  collections: StoreCollections,
  input: { id: string; changes: Partial<Transaction> },
  context: MutationContext
): MutationResult {
  const existing = collections.transactions.find((transaction) => transaction.id === input.id);
  if (!existing) return notFound("transaction");

  if (existing.kind === "transfer" && existing.transferGroupId) {
    const { fromTransaction, toTransaction } = getTransferPair(
      collections.transactions,
      existing.transferGroupId
    );
    if (!fromTransaction || !toTransaction) {
      return transferPairMissing(existing.transferGroupId);
    }

    const changes = input.changes;
    const editingFromSide = existing.amountCents < 0;

    return updateTransfer(
      collections,
      {
        transferGroupId: existing.transferGroupId,
        transfer: {
          date: changes.date ?? fromTransaction.date,
          fromAccountId: editingFromSide
            ? (changes.accountId ?? fromTransaction.accountId)
            : fromTransaction.accountId,
          toAccountId: editingFromSide
            ? toTransaction.accountId
            : (changes.accountId ?? toTransaction.accountId),
          amountCents: Math.abs(changes.amountCents ?? Math.abs(fromTransaction.amountCents)),
          note: changes.note ?? fromTransaction.note ?? toTransaction.note,
        },
      },
      context
    );
  }

  return ok({
    ...collections,
    transactions: collections.transactions.map((transaction) =>
      transaction.id === input.id
        ? buildUpdatedTransaction(transaction, input.changes, context.now)
        : transaction
    ),
  });
}

export function deleteTransaction(
  collections: StoreCollections,
  input: { id: string }
): MutationResult {
  const existing = collections.transactions.find((transaction) => transaction.id === input.id);
  if (!existing) return notFound("transaction");

  if (existing.kind === "transfer" && existing.transferGroupId) {
    return deleteTransfer(collections, { transferGroupId: existing.transferGroupId });
  }

  return ok({
    ...collections,
    transactions: collections.transactions.filter((transaction) => transaction.id !== input.id),
  });
}

export function addTransfer(
  collections: StoreCollections,
  input: TransferInput,
  context: MutationContext
): MutationResult {
  const built = attempt(() => createTransferTransactions({ input, context }));
  if (!built.ok) return built;
  return ok({ ...collections, transactions: [...collections.transactions, ...built.value] });
}

export function deleteTransfer(
  collections: StoreCollections,
  input: { transferGroupId: string }
): MutationResult {
  const transactions = withoutTransferGroup(collections.transactions, input.transferGroupId);
  if (transactions.length === collections.transactions.length) {
    return notFound("transfer");
  }
  return ok({ ...collections, transactions });
}

export function postExpectedOccurrence(
  collections: StoreCollections,
  occurrence: ExpectedOccurrence,
  context: MutationContext
): MutationResult {
  const alreadyPosted = collections.transactions.some(
    (transaction) =>
      transaction.recurringRuleId === occurrence.recurringRuleId &&
      transaction.date === occurrence.date
  );
  if (alreadyPosted) {
    return fail("already-posted", "this expected transaction has already been posted.");
  }

  if (occurrence.kind === "transfer") {
    if (!occurrence.toAccountId) {
      return fail("invalid-input", "this recurring transfer has no destination account.");
    }
    const toAccountId = occurrence.toAccountId;
    const built = attempt(() =>
      createTransferTransactions({
        input: {
          date: occurrence.date,
          fromAccountId: occurrence.accountId,
          toAccountId,
          amountCents: Math.abs(occurrence.amountCents),
          note: occurrence.note,
        },
        metadata: { source: "recurring", recurringRuleId: occurrence.recurringRuleId },
        context,
      })
    );
    if (!built.ok) return built;
    return ok({ ...collections, transactions: [...collections.transactions, ...built.value] });
  }

  const built = attempt(() => createTransactionFromExpectedOccurrence(occurrence, context));
  if (!built.ok) return built;
  return ok({ ...collections, transactions: [...collections.transactions, built.value] });
}

// ─── Budgets ─────────────────────────────────────────────────────────────────

function duplicateBudget(): MutationResult<never> {
  return fail("duplicate-budget", "there is already a budget for this category in that month.");
}

export function addBudget(collections: StoreCollections, budget: Budget): MutationResult {
  if (hasBudgetForMonthCategory(collections.budgets, budget.month, budget.categoryId)) {
    return duplicateBudget();
  }
  return ok({ ...collections, budgets: [...collections.budgets, budget] });
}

export function updateBudget(
  collections: StoreCollections,
  input: { id: string; changes: Partial<Budget> },
  context: MutationContext
): MutationResult {
  const existing = collections.budgets.find((budget) => budget.id === input.id);
  if (!existing) return notFound("budget");

  const month = input.changes.month ?? existing.month;
  const categoryId = input.changes.categoryId ?? existing.categoryId;
  if (hasBudgetForMonthCategory(collections.budgets, month, categoryId, input.id)) {
    return duplicateBudget();
  }

  return ok({
    ...collections,
    budgets: collections.budgets.map((budget) =>
      budget.id === input.id ? { ...budget, ...input.changes, updatedAt: context.now } : budget
    ),
  });
}

export function deleteBudget(
  collections: StoreCollections,
  input: { id: string }
): MutationResult {
  const budgets = removeById(collections.budgets, input.id);
  return budgets ? ok({ ...collections, budgets }) : notFound("budget");
}

// ─── Recurring rules ─────────────────────────────────────────────────────────

export function addRecurringRule(
  collections: StoreCollections,
  rule: RecurringRule
): MutationResult {
  return ok({ ...collections, recurringRules: [...collections.recurringRules, rule] });
}

export function updateRecurringRule(
  collections: StoreCollections,
  input: { id: string; changes: Partial<RecurringRule> },
  context: MutationContext
): MutationResult {
  const recurringRules = replaceById(collections.recurringRules, input.id, (rule) => ({
    ...rule,
    ...input.changes,
    updatedAt: context.now,
  }));
  return recurringRules
    ? ok({ ...collections, recurringRules })
    : notFound("recurring rule");
}

export function deleteRecurringRule(
  collections: StoreCollections,
  input: { id: string }
): MutationResult {
  const recurringRules = removeById(collections.recurringRules, input.id);
  return recurringRules
    ? ok({ ...collections, recurringRules })
    : notFound("recurring rule");
}

export function generateRecurring(
  collections: StoreCollections,
  input: { startMonth: string; monthCount: number },
  context: MutationContext
): MutationResult<{ summary: RecurringGenerationSummary }> {
  const monthCount =
    Number.isInteger(input.monthCount) && input.monthCount > 0 ? input.monthCount : 1;
  const built = attempt(() =>
    generateRecurringTransactionsForRange(
      collections.recurringRules,
      collections.transactions,
      input.startMonth,
      monthCount,
      context
    )
  );
  if (!built.ok) return built;

  return {
    ok: true,
    collections: {
      ...collections,
      transactions: [...collections.transactions, ...built.value.transactions],
    },
    summary: built.value.summary,
  };
}
