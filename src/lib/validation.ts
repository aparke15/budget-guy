import { z } from "zod";

import { LATEST_PERSISTED_STATE_VERSION } from "../types";

export const accountSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  type: z.enum(["checking", "savings", "credit", "cash"]),
  creditLimitCents: z.number().int().positive().optional(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
}).superRefine((account, ctx) => {
  if (account.type !== "credit" && account.creditLimitCents != null) {
    ctx.addIssue({
      code: "custom",
      path: ["creditLimitCents"],
      message: "only credit card accounts can have a credit limit.",
    });
  }
});

export const categorySchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  kind: z.enum(["income", "expense"]),
  color: z.string().optional(),
  archivedAt: z.string().datetime().optional(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});

export const transactionSplitSchema = z.object({
  id: z.string().min(1),
  categoryId: z.string().min(1),
  amountCents: z.number().int(),
  note: z.string().optional(),
}).superRefine((split, ctx) => {
  if (split.amountCents === 0) {
    ctx.addIssue({
      code: "custom",
      path: ["amountCents"],
      message: "each split needs an amount.",
    });
  }
});

export const transactionSchema = z.object({
  id: z.string().min(1),
  kind: z.enum(["standard", "transfer", "opening-balance"]).default("standard"),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  amountCents: z.number().int(),
  accountId: z.string().min(1),
  categoryId: z.string().min(1).optional(),
  splits: z.array(transactionSplitSchema).optional(),
  merchant: z.string().optional(),
  note: z.string().optional(),
  source: z.enum(["manual", "recurring"]),
  recurringRuleId: z.string().optional(),
  transferGroupId: z.string().min(1).optional(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
}).superRefine((transaction, ctx) => {
  if (transaction.kind === "standard") {
    const splits = transaction.splits;
    const hasSplits = splits != null;

    if (hasSplits && splits.length < 2) {
      ctx.addIssue({
        code: "custom",
        path: ["splits"],
        message: "a split needs at least 2 categories.",
      });
    }

    if (hasSplits && transaction.amountCents === 0) {
      ctx.addIssue({
        code: "custom",
        path: ["amountCents"],
        message: "a split transaction needs an amount.",
      });
    }

    if (hasSplits && transaction.categoryId != null) {
      ctx.addIssue({
        code: "custom",
        path: ["categoryId"],
        message: "a split transaction can't also have a single category.",
      });
    }

    if (!hasSplits && !transaction.categoryId) {
      ctx.addIssue({
        code: "custom",
        path: ["categoryId"],
        message: "pick a category for this transaction.",
      });
    }

    if (hasSplits) {
      const splitTotalAmountCents = splits.reduce(
        (sum, split) => sum + split.amountCents,
        0
      );

      if (splitTotalAmountCents !== transaction.amountCents) {
        ctx.addIssue({
          code: "custom",
          path: ["splits"],
          message: "the split amounts must add up to the transaction total.",
        });
      }

      const parentSign = Math.sign(transaction.amountCents);

      if (
        parentSign !== 0 &&
        splits.some((split) => Math.sign(split.amountCents) !== parentSign)
      ) {
        ctx.addIssue({
          code: "custom",
          path: ["splits"],
          message: "split amounts must all be expenses or all be income, matching the transaction.",
        });
      }
    }

    if (transaction.transferGroupId != null) {
      ctx.addIssue({
        code: "custom",
        path: ["transferGroupId"],
        message: "a regular transaction can't be part of a transfer.",
      });
    }

    return;
  }

  if (transaction.kind === "opening-balance") {
    if (transaction.categoryId != null) {
      ctx.addIssue({
        code: "custom",
        path: ["categoryId"],
        message: "an opening balance can't have a category.",
      });
    }

    if (transaction.transferGroupId != null) {
      ctx.addIssue({
        code: "custom",
        path: ["transferGroupId"],
        message: "an opening balance can't be part of a transfer.",
      });
    }

    if (transaction.splits != null) {
      ctx.addIssue({
        code: "custom",
        path: ["splits"],
        message: "an opening balance can't be split.",
      });
    }

    if (transaction.recurringRuleId != null) {
      ctx.addIssue({
        code: "custom",
        path: ["recurringRuleId"],
        message: "an opening balance can't come from a recurring rule.",
      });
    }

    if (transaction.source !== "manual") {
      ctx.addIssue({
        code: "custom",
        path: ["source"],
        message: "an opening balance must be entered by hand.",
      });
    }

    if (transaction.merchant != null) {
      ctx.addIssue({
        code: "custom",
        path: ["merchant"],
        message: "an opening balance can't have a merchant.",
      });
    }

    if (transaction.amountCents === 0) {
      ctx.addIssue({
        code: "custom",
        path: ["amountCents"],
        message: "an opening balance needs an amount.",
      });
    }

    return;
  }

  if (transaction.categoryId != null) {
    ctx.addIssue({
      code: "custom",
      path: ["categoryId"],
      message: "a transfer can't have a category.",
    });
  }

  if (transaction.splits != null) {
    ctx.addIssue({
      code: "custom",
      path: ["splits"],
      message: "a transfer can't be split.",
    });
  }

  if (transaction.transferGroupId == null) {
    ctx.addIssue({
      code: "custom",
      path: ["transferGroupId"],
      message: "a transfer is missing its link to the other side.",
    });
  }

  if (transaction.source === "recurring" && transaction.recurringRuleId == null) {
    ctx.addIssue({
      code: "custom",
      path: ["recurringRuleId"],
      message: "a recurring transfer is missing its recurring rule.",
    });
  }

  if (transaction.source === "manual" && transaction.recurringRuleId != null) {
    ctx.addIssue({
      code: "custom",
      path: ["recurringRuleId"],
      message: "a manually entered transfer can't be linked to a recurring rule.",
    });
  }

  if (transaction.merchant != null) {
    ctx.addIssue({
      code: "custom",
      path: ["merchant"],
      message: "a transfer can't have a merchant.",
    });
  }

  if (transaction.amountCents === 0) {
    ctx.addIssue({
      code: "custom",
      path: ["amountCents"],
      message: "a transfer needs an amount.",
    });
  }
});

export const budgetSchema = z.object({
  id: z.string().min(1),
  month: z.string().regex(/^\d{4}-\d{2}$/),
  categoryId: z.string().min(1),
  plannedCents: z.number().int().min(0),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});

export const recurringRuleSchema = z
  .object({
    id: z.string().min(1),
    kind: z.enum(["standard", "transfer"]).default("standard"),
    name: z.string().min(1),
    amountCents: z.number().int(),
    accountId: z.string().min(1),
    toAccountId: z.string().min(1).optional(),
    categoryId: z.string().min(1).optional(),
    merchant: z.string().optional(),
    note: z.string().optional(),
    frequency: z.enum(["monthly", "weekly", "biweekly", "yearly"]),
    startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    active: z.boolean(),
    dayOfMonth: z.number().int().min(1).max(31).optional(),
    dayOfWeek: z.number().int().min(0).max(6).optional(),
    createdAt: z.string().datetime(),
    updatedAt: z.string().datetime(),
  })
  .superRefine((rule, ctx) => {
    if (rule.kind === "standard") {
      if (!rule.categoryId) {
        ctx.addIssue({
          code: "custom",
          path: ["categoryId"],
          message: "pick a category for this recurring transaction.",
        });
      }

      if (rule.toAccountId != null) {
        ctx.addIssue({
          code: "custom",
          path: ["toAccountId"],
          message: "only recurring transfers can have a destination account.",
        });
      }
    }

    if (rule.kind === "transfer") {
      if (!rule.toAccountId) {
        ctx.addIssue({
          code: "custom",
          path: ["toAccountId"],
          message: "pick the account this recurring transfer goes to.",
        });
      }

      if (rule.categoryId != null) {
        ctx.addIssue({
          code: "custom",
          path: ["categoryId"],
          message: "a recurring transfer can't have a category.",
        });
      }

      if (rule.merchant != null) {
        ctx.addIssue({
          code: "custom",
          path: ["merchant"],
          message: "a recurring transfer can't have a merchant.",
        });
      }

      if (rule.amountCents <= 0) {
        ctx.addIssue({
          code: "custom",
          path: ["amountCents"],
          message: "a recurring transfer needs an amount above zero.",
        });
      }

      if (rule.accountId === rule.toAccountId) {
        ctx.addIssue({
          code: "custom",
          path: ["toAccountId"],
          message: "a recurring transfer needs two different accounts.",
        });
      }
    }

    if (rule.frequency === "monthly" && rule.dayOfMonth == null) {
      ctx.addIssue({
        code: "custom",
        path: ["dayOfMonth"],
        message: "pick a day of the month for a monthly rule.",
      });
    }

    if (
      (rule.frequency === "weekly" || rule.frequency === "biweekly") &&
      rule.dayOfWeek == null
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["dayOfWeek"],
        message: "pick a day of the week for a weekly or every-two-weeks rule.",
      });
    }
  });

function describeCategoryKindMismatch(
  categoryName: string | undefined,
  actualKind: "income" | "expense",
  expectedKind: "income" | "expense",
  subject: "a transaction" | "a split"
): string {
  const name = categoryName ? `"${categoryName}"` : "this category";
  const use = expectedKind === "expense" ? "an expense" : "income";
  return `${name} is an ${actualKind} category, so ${subject} can't use it for ${use}.`;
}

const persistedCollectionsShape = {
  accounts: z.array(accountSchema),
  categories: z.array(categorySchema),
  transactions: z.array(transactionSchema),
  budgets: z.array(budgetSchema),
  recurringRules: z.array(recurringRuleSchema),
};

function addPersistedStateRefinements<
  TSchema extends z.ZodObject<typeof persistedCollectionsShape>
>(schema: TSchema) {
  return schema.superRefine((state, ctx) => {
  const categoryIds = new Set(state.categories.map((category) => category.id));
  const categoryKindById = new Map(
    state.categories.map((category) => [category.id, category.kind])
  );
  const categoryNameById = new Map(
    state.categories.map((category) => [category.id, category.name])
  );
  const accountNameById = new Map(
    state.accounts.map((account) => [account.id, account.name])
  );
  const transferGroups = new Map<string, typeof state.transactions>();

  for (const transaction of state.transactions) {
    if (transaction.kind !== "transfer" || !transaction.transferGroupId) {
      continue;
    }

    const existing = transferGroups.get(transaction.transferGroupId) ?? [];
    existing.push(transaction);
    transferGroups.set(transaction.transferGroupId, existing);
  }

  for (const transactions of transferGroups.values()) {
    if (transactions.length !== 2) {
      ctx.addIssue({
        code: "custom",
        path: ["transactions"],
        message: `the transfer on ${transactions[0]?.date ?? "an unknown date"} doesn't have exactly two sides.`,
      });
      continue;
    }

    const fromTransaction = transactions.find(
      (transaction) => transaction.amountCents < 0
    );
    const toTransaction = transactions.find(
      (transaction) => transaction.amountCents > 0
    );

    if (!fromTransaction || !toTransaction) {
      ctx.addIssue({
        code: "custom",
        path: ["transactions"],
        message: `the transfer on ${fromTransaction?.date ?? toTransaction?.date ?? transactions[0]?.date} needs one side going out and one coming in.`,
      });
      continue;
    }

    if (Math.abs(fromTransaction.amountCents) !== toTransaction.amountCents) {
      ctx.addIssue({
        code: "custom",
        path: ["transactions"],
        message: `both sides of the transfer on ${fromTransaction.date} must be the same amount.`,
      });
    }

    if (fromTransaction.accountId === toTransaction.accountId) {
      ctx.addIssue({
        code: "custom",
        path: ["transactions"],
        message: `the transfer on ${fromTransaction.date} must move money between two different accounts.`,
      });
    }

    if (fromTransaction.date !== toTransaction.date) {
      ctx.addIssue({
        code: "custom",
        path: ["transactions"],
        message: "both sides of a transfer must have the same date.",
      });
    }
  }

  const openingBalanceCounts = state.transactions.reduce<Map<string, number>>(
    (counts, transaction) => {
      if (transaction.kind !== "opening-balance") {
        return counts;
      }

      counts.set(transaction.accountId, (counts.get(transaction.accountId) ?? 0) + 1);
      return counts;
    },
    new Map()
  );

  for (const [accountId, count] of openingBalanceCounts) {
    if (count <= 1) {
      continue;
    }

    ctx.addIssue({
      code: "custom",
      path: ["transactions"],
      message: `${accountNameById.get(accountId) ?? "an account"} has more than one opening balance.`,
    });
  }

  for (const budget of state.budgets) {
    if (!categoryIds.has(budget.categoryId)) {
      ctx.addIssue({
        code: "custom",
        path: ["budgets"],
        message: "a budget uses a category that no longer exists.",
      });
    }
  }

  for (const rule of state.recurringRules) {
    if (rule.categoryId && !categoryIds.has(rule.categoryId)) {
      ctx.addIssue({
        code: "custom",
        path: ["recurringRules"],
        message: "a recurring rule uses a category that no longer exists.",
      });
    }
  }

  for (const transaction of state.transactions) {
    if (transaction.kind !== "standard") {
      continue;
    }

    if (transaction.categoryId && !categoryIds.has(transaction.categoryId)) {
      ctx.addIssue({
        code: "custom",
        path: ["transactions"],
        message: "a transaction uses a category that no longer exists.",
      });
    }

    if (transaction.splits == null) {
      if (transaction.categoryId) {
        const categoryKind = categoryKindById.get(transaction.categoryId);
        const expectedCategoryKind = transaction.amountCents < 0 ? "expense" : "income";

        if (
          transaction.amountCents !== 0 &&
          categoryKind &&
          categoryKind !== expectedCategoryKind
        ) {
          ctx.addIssue({
            code: "custom",
            path: ["transactions"],
            message: describeCategoryKindMismatch(
              categoryNameById.get(transaction.categoryId),
              categoryKind,
              expectedCategoryKind,
              "a transaction"
            ),
          });
        }
      }

      continue;
    }

    const expectedCategoryKind = transaction.amountCents < 0 ? "expense" : "income";

    for (const split of transaction.splits) {
      if (!categoryIds.has(split.categoryId)) {
        ctx.addIssue({
          code: "custom",
          path: ["transactions"],
          message: "a split uses a category that no longer exists.",
        });
        continue;
      }

      const categoryKind = categoryKindById.get(split.categoryId);

      if (categoryKind && categoryKind !== expectedCategoryKind) {
        ctx.addIssue({
          code: "custom",
          path: ["transactions"],
          message: describeCategoryKindMismatch(
            categoryNameById.get(split.categoryId),
            categoryKind,
            expectedCategoryKind,
            "a split"
          ),
        });
      }
    }
  }
  });
}

export const persistedCollectionsSchema = addPersistedStateRefinements(
  z.object(persistedCollectionsShape)
);

export const latestPersistedStateSchema = addPersistedStateRefinements(
  z.object({
    version: z.literal(LATEST_PERSISTED_STATE_VERSION),
    ...persistedCollectionsShape,
  })
);

export const persistedStateSchema = latestPersistedStateSchema;

export type AccountSchemaType = z.infer<typeof accountSchema>;
export type CategorySchemaType = z.infer<typeof categorySchema>;
export type TransactionSchemaType = z.infer<typeof transactionSchema>;
export type BudgetSchemaType = z.infer<typeof budgetSchema>;
export type RecurringRuleSchemaType = z.infer<typeof recurringRuleSchema>;
export type PersistedStateSchemaType = z.infer<typeof persistedStateSchema>;
export type PersistedCollectionsSchemaType = z.infer<typeof persistedCollectionsSchema>;
export type LatestPersistedStateSchemaType = z.infer<typeof latestPersistedStateSchema>;