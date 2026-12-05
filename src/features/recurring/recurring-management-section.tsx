import { useMemo, useState, type SubmitEvent } from "react";

import { useAppStore } from "../../app/store";
import { firstIssueMessage } from "../../app/store-issues";
import { getSelectableCategories } from "../../lib/categories";
import { getCurrentMonth } from "../../lib/dates";
import { formatCents } from "../../lib/money";
import {
  buildDeleteImpact,
  buildDuplicateName,
  countById,
  sortItemsByName,
  type DeleteImpact,
  type PendingDelete,
} from "../settings/settings-helpers";
import type { RecurringRuleFormValues } from "../types";
import { RecurringRuleEditor } from "../components/editors";
import {
  buildRecurringRuleCandidate,
  createRecurringRuleFormValues,
  ensureRecurringFormReferences,
  getRecurringDetails,
  updateRecurringFrequency,
  updateRecurringKind,
  updateRecurringStartDate,
} from "./recurring-helpers";
import { RecurringGenerationFeedback } from "./recurring-generation-feedback";

function getRuleKindBadgeClass(kind: RecurringRuleFormValues["kind"] | "standard" | "transfer") {
  return kind === "transfer" ? "badge badge--transfer" : "badge badge--recurring";
}

type RecurringManagementSectionProps = {
  focusedRuleId?: string | null;
};

export function RecurringManagementSection(props: RecurringManagementSectionProps) {
  const { focusedRuleId = null } = props;
  const accounts = useAppStore((state) => state.accounts);
  const categories = useAppStore((state) => state.categories);
  const transactions = useAppStore((state) => state.transactions);
  const budgets = useAppStore((state) => state.budgets);
  const recurringRules = useAppStore((state) => state.recurringRules);
  const addRecurringRule = useAppStore((state) => state.addRecurringRule);
  const updateRecurringRule = useAppStore((state) => state.updateRecurringRule);
  const deleteRecurringRule = useAppStore((state) => state.deleteRecurringRule);
  const generationSummary = useAppStore(
    (state) => state.lastRecurringGenerationSummary
  );
  const generateRecurring = useAppStore((state) => state.generateRecurring);

  const [startMonth, setStartMonth] = useState(getCurrentMonth());
  const [monthCount, setMonthCount] = useState("12");
  const [pendingDelete, setPendingDelete] = useState<PendingDelete | null>(null);
  const [createValues, setCreateValues] = useState<RecurringRuleFormValues>(() =>
    createRecurringRuleFormValues(accounts, categories)
  );
  const [createError, setCreateError] = useState("");
  const [generateError, setGenerateError] = useState<string | null>(null);
  const [editingRuleId, setEditingId] = useState<string | null>(null);
  const [openedFocusedRuleId, setOpenedFocusedRuleId] = useState<string | null>(null);
  const [editValues, setEditValues] = useState<RecurringRuleFormValues>(() =>
    createRecurringRuleFormValues(accounts, categories)
  );
  const [editError, setEditError] = useState("");

  const sortedAccounts = useMemo(() => sortItemsByName(accounts), [accounts]);
  const sortedCategories = useMemo(() => sortItemsByName(categories), [categories]);
  const createCategories = useMemo(
    () =>
      getSelectableCategories(sortedCategories, {
        includeCategoryId: createValues.categoryId,
      }),
    [createValues.categoryId, sortedCategories]
  );
  const editCategories = useMemo(
    () =>
      getSelectableCategories(sortedCategories, {
        includeCategoryId: editValues.categoryId,
      }),
    [editValues.categoryId, sortedCategories]
  );
  const sortedRecurringRules = useMemo(
    () => sortItemsByName(recurringRules),
    [recurringRules]
  );

  const generatedTransactionCounts = useMemo(
    () => countById(transactions, (transaction) => transaction.recurringRuleId),
    [transactions]
  );

  const activeRuleCount = useMemo(
    () => recurringRules.filter((rule) => rule.active).length,
    [recurringRules]
  );

  const deleteImpact = useMemo<DeleteImpact | null>(
    () => buildDeleteImpact(pendingDelete, budgets, transactions, recurringRules),
    [budgets, pendingDelete, recurringRules, transactions]
  );

  // A rule deleted while being edited (for example by a sync) ends the edit.
  const editingId =
    editingRuleId && recurringRules.some((rule) => rule.id === editingRuleId)
      ? editingRuleId
      : null;

  // Keep the forms pointing at accounts and categories that still exist.
  // Adjusting state during render, rather than in an effect, avoids rendering
  // once with the stale value first.
  const repairedCreateValues = ensureRecurringFormReferences(
    createValues,
    sortedAccounts,
    sortedCategories
  );

  if (repairedCreateValues !== createValues) {
    setCreateValues(repairedCreateValues);
  }

  if (editingId) {
    const repairedEditValues = ensureRecurringFormReferences(
      editValues,
      sortedAccounts,
      sortedCategories
    );

    if (repairedEditValues !== editValues) {
      setEditValues(repairedEditValues);
    }
  }

  // Open the rule a link points at (?rule=) once, so cancel can close it.
  if (focusedRuleId && focusedRuleId !== openedFocusedRuleId) {
    const rule = recurringRules.find((currentRule) => currentRule.id === focusedRuleId);

    if (rule) {
      setOpenedFocusedRuleId(focusedRuleId);
      setEditingId(rule.id);
      setEditValues(createRecurringRuleFormValues(sortedAccounts, sortedCategories, rule));
      setEditError("");
    }
  }

  function updateCreateField<K extends keyof RecurringRuleFormValues>(
    key: K,
    value: RecurringRuleFormValues[K]
  ) {
    setCreateValues((current) => ({
      ...current,
      [key]: value,
    }));
  }

  function updateEditField<K extends keyof RecurringRuleFormValues>(
    key: K,
    value: RecurringRuleFormValues[K]
  ) {
    setEditValues((current) => ({
      ...current,
      [key]: value,
    }));
  }

  function startEditing(ruleId: string) {
    const rule = recurringRules.find((currentRule) => currentRule.id === ruleId);

    if (!rule) {
      return;
    }

    setEditingId(rule.id);
    setEditValues(createRecurringRuleFormValues(sortedAccounts, sortedCategories, rule));
    setEditError("");
  }

  function handleCreateSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    setCreateError("");

    try {
      const result = addRecurringRule(
        buildRecurringRuleCandidate(createValues, sortedCategories)
      );

      if (!result.ok) {
        setCreateError(firstIssueMessage(result) ?? "failed to save recurring transaction");
        return;
      }

      setCreateValues(createRecurringRuleFormValues(sortedAccounts, sortedCategories));
    } catch (caught) {
      setCreateError(
        caught instanceof Error ? caught.message : "failed to save recurring transaction"
      );
    }
  }

  function duplicateRule(ruleId: string) {
    const rule = recurringRules.find((currentRule) => currentRule.id === ruleId);

    if (!rule) {
      return;
    }

    const duplicateValues = createRecurringRuleFormValues(
      sortedAccounts,
      sortedCategories,
      rule
    );

    setCreateValues({
      ...duplicateValues,
      name: buildDuplicateName(
        rule.name,
        recurringRules.map((currentRule) => currentRule.name)
      ),
    });
    setCreateError("");
  }

  function handleEditSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();

    if (!editingId) {
      return;
    }

    const existingRule = recurringRules.find((rule) => rule.id === editingId);

    if (!existingRule) {
      setEditError("recurring transaction no longer exists");
      return;
    }

    setEditError("");

    try {
      const candidate = buildRecurringRuleCandidate(
        editValues,
        sortedCategories,
        existingRule
      );

      const result = updateRecurringRule(editingId, {
        kind: candidate.kind,
        name: candidate.name,
        amountCents: candidate.amountCents,
        accountId: candidate.accountId,
        toAccountId: candidate.toAccountId,
        categoryId: candidate.categoryId,
        merchant: candidate.merchant,
        note: candidate.note,
        frequency: candidate.frequency,
        startDate: candidate.startDate,
        endDate: candidate.endDate,
        active: candidate.active,
        dayOfMonth: candidate.dayOfMonth,
        dayOfWeek: candidate.dayOfWeek,
      });

      if (!result.ok) {
        setEditError(firstIssueMessage(result) ?? "failed to save recurring transaction");
        return;
      }

      setEditingId(null);
      setEditValues(createRecurringRuleFormValues(sortedAccounts, sortedCategories));
    } catch (caught) {
      setEditError(
        caught instanceof Error ? caught.message : "failed to save recurring transaction"
      );
    }
  }

  function handleConfirmDelete() {
    if (!pendingDelete || pendingDelete.entity !== "rule") {
      return;
    }

    deleteRecurringRule(pendingDelete.id);
    setPendingDelete(null);

    if (editingId === pendingDelete.id) {
      setEditingId(null);
    }
  }

  function handleGenerateRecurring() {
    const parsedMonthCount = Number.parseInt(monthCount, 10);

    const result = generateRecurring(
      startMonth,
      Number.isInteger(parsedMonthCount) && parsedMonthCount > 0
        ? parsedMonthCount
        : 12
    );

    setGenerateError(firstIssueMessage(result));
  }

  return (
    <div className="stack-md">
      <div className="section-card section-card--surface stack-md">
        <div className="section-header">
          <div className="section-title-group">
            <h2 className="section-title">recurring transactions</h2>
            <p className="section-subtitle">
              save recurring blueprints next to the ledger, then generate a selected
              range into real transactions when you want them.
            </p>
          </div>

          <div className="page-actions">
            <label className="field field--medium">
              <span className="field__label">start month</span>
              <input
                type="month"
                value={startMonth}
                onChange={(event) => setStartMonth(event.target.value)}
                className="control"
              />
            </label>

            <label className="field field--compact">
              <span className="field__label">months</span>
              <input
                type="number"
                min="1"
                step="1"
                value={monthCount}
                onChange={(event) => setMonthCount(event.target.value)}
                className="control"
              />
            </label>

            <button
              type="button"
              onClick={handleGenerateRecurring}
              className="button button--primary"
            >
              generate recurring range
            </button>
          </div>
        </div>

        {generateError ? (
          <div className="message-box message-box--error" role="alert">
            {generateError}
          </div>
        ) : null}
        {generationSummary ? (
          <RecurringGenerationFeedback
            summary={generationSummary}
            showRuleBreakdown
          />
        ) : null}

        <div className="summary-grid">
          <div className="summary-card">
            <div className="summary-card__label">rules</div>
            <div className="summary-card__value">{recurringRules.length}</div>
          </div>
          <div className="summary-card summary-card--good">
            <div className="summary-card__label">active rules</div>
            <div className="summary-card__value">{activeRuleCount}</div>
          </div>
          <div className="summary-card summary-card--info">
            <div className="summary-card__label">generated transactions</div>
            <div className="summary-card__value">
              {Object.values(generatedTransactionCounts).reduce(
                (total, count) => total + count,
                0
              )}
            </div>
          </div>
        </div>
      </div>

      {deleteImpact ? (
        <div className="section-card section-card--danger">
          <div className="section-header">
            <div className="section-title-group">
              <h2 className="section-title">{deleteImpact.title}</h2>
              <p className="section-subtitle">{deleteImpact.description}</p>
            </div>

            <div className="button-row">
              <button
                type="button"
                onClick={handleConfirmDelete}
                className="button button--danger"
              >
                confirm delete
              </button>
              <button
                type="button"
                onClick={() => setPendingDelete(null)}
                className="button button--secondary"
              >
                cancel
              </button>
            </div>
          </div>
        </div>
      ) : null}

      <div className="section-card stack-md">
        <div className="section-header">
          <div className="section-title-group">
            <h2 className="section-title">transaction templates</h2>
            <p className="section-subtitle">
              recurring stays a `RecurringRule` behind the scenes, but the editor is
              shaped like a transaction with cadence.
            </p>
          </div>
        </div>

        <RecurringRuleEditor
          values={createValues}
          error={createError}
          accounts={sortedAccounts}
          categories={createCategories}
          submitLabel="add recurring transaction"
          submitDisabled={
            sortedAccounts.length === 0 ||
            (createValues.kind === "standard" && createCategories.length === 0) ||
            (createValues.kind === "transfer" && sortedAccounts.length < 2)
          }
          onSubmit={handleCreateSubmit}
          onChange={updateCreateField}
          onKindChange={(kind) =>
            setCreateValues((current) =>
              updateRecurringKind(current, kind, sortedAccounts, sortedCategories)
            )
          }
          onFrequencyChange={(frequency) =>
            setCreateValues((current) => updateRecurringFrequency(current, frequency))
          }
          onStartDateChange={(startDate) =>
            setCreateValues((current) => updateRecurringStartDate(current, startDate))
          }
        />

        {sortedAccounts.length === 0 ? (
          <p className="empty-state">
            add at least one account before saving recurring transactions.
          </p>
        ) : createValues.kind === "standard" && createCategories.length === 0 ? (
          <p className="empty-state">
            add at least one category before saving standard recurring transactions.
          </p>
        ) : createValues.kind === "transfer" && sortedAccounts.length < 2 ? (
          <p className="empty-state">
            add at least two accounts before saving recurring transfers.
          </p>
        ) : null}

        <div className="entity-list">
          {sortedRecurringRules.map((rule) => {
            const accountName =
              sortedAccounts.find((account) => account.id === rule.accountId)?.name ??
              "unknown account";
            const toAccountName =
              rule.kind === "transfer"
                ? sortedAccounts.find((account) => account.id === rule.toAccountId)?.name ??
                  "unknown account"
                : null;
            const categoryMatch = sortedCategories.find(
              (category) => category.id === rule.categoryId
            );

            return editingId === rule.id ? (
              <div key={rule.id} className="entity-card">
                <div className="full-width">
                  <RecurringRuleEditor
                    values={editValues}
                    error={editError}
                    accounts={sortedAccounts}
                    categories={editCategories}
                    submitLabel="save recurring transaction"
                    submitDisabled={
                      sortedAccounts.length === 0 ||
                      (editValues.kind === "standard" &&
                          editCategories.length === 0) ||
                      (editValues.kind === "transfer" && sortedAccounts.length < 2)
                    }
                    onSubmit={handleEditSubmit}
                    onChange={updateEditField}
                    onKindChange={(kind) =>
                      setEditValues((current) =>
                        updateRecurringKind(
                          current,
                          kind,
                          sortedAccounts,
                          sortedCategories
                        )
                      )
                    }
                    onFrequencyChange={(frequency) =>
                      setEditValues((current) =>
                        updateRecurringFrequency(current, frequency)
                      )
                    }
                    onStartDateChange={(startDate) =>
                      setEditValues((current) =>
                        updateRecurringStartDate(current, startDate)
                      )
                    }
                    onCancel={() => {
                      setEditingId(null);
                      setEditValues(
                        createRecurringRuleFormValues(sortedAccounts, sortedCategories)
                      );
                      setEditError("");
                    }}
                  />
                </div>
              </div>
            ) : (
              <div key={rule.id} className="entity-card">
                <div className="entity-card__body">
                  <div className="entity-card__title">
                    <span>{rule.name}</span>
                    <span className={getRuleKindBadgeClass(rule.kind)}>{rule.kind}</span>
                    <span className={rule.active ? "badge badge--success" : "badge badge--muted"}>
                      {rule.active ? "active" : "inactive"}
                    </span>
                  </div>

                  <div className="badge-row">
                    <span className="badge badge--neutral">{rule.frequency}</span>
                    <span className="badge badge--recurring">{getRecurringDetails(rule)}</span>
                    <span className="badge badge--neutral">
                      {formatCents(Math.abs(rule.amountCents))}
                    </span>
                  </div>

                  <div className="entity-card__meta">
                    {rule.kind === "transfer"
                      ? `${accountName} → ${toAccountName}`
                      : `${accountName} · ${categoryMatch?.name ?? "unknown category"} (${categoryMatch?.kind ?? "n/a"})`}
                  </div>
                  <div className="entity-card__meta">
                    starts {rule.startDate}
                    {rule.endDate ? ` · ends ${rule.endDate}` : ""}
                  </div>
                  <div className="entity-card__meta">
                    {generatedTransactionCounts[rule.id] ?? 0} generated transaction
                    {(generatedTransactionCounts[rule.id] ?? 0) === 1 ? "" : "s"} already in activity
                  </div>
                </div>

                <div className="table-actions">
                  <button
                    type="button"
                    onClick={() => startEditing(rule.id)}
                    className="button button--secondary button--compact"
                  >
                    edit
                  </button>
                  <button
                    type="button"
                    onClick={() => duplicateRule(rule.id)}
                    className="button button--secondary button--compact"
                  >
                    duplicate
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setPendingDelete({
                        entity: "rule",
                        id: rule.id,
                        name: rule.name,
                      })
                    }
                    className="button button--danger button--compact"
                  >
                    delete
                  </button>
                </div>
              </div>
            );
          })}

          {sortedRecurringRules.length === 0 ? (
            <p className="empty-state">
              no recurring transactions yet. add one here, then generate a range when
              you want real ledger activity.
            </p>
          ) : null}
        </div>
      </div>
    </div>
  );
}
