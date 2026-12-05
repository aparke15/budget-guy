// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { TransactionForm } from "./transaction-form";
import type { Account, Category, Transaction } from "../../types";

const accounts: Account[] = [
  {
    id: "acct-checking",
    name: "checking",
    type: "checking",
    createdAt: "2026-04-01T00:00:00.000Z",
    updatedAt: "2026-04-01T00:00:00.000Z",
  },
];

const categories: Category[] = [
  {
    id: "cat-active",
    name: "groceries",
    kind: "expense",
    createdAt: "2026-04-01T00:00:00.000Z",
    updatedAt: "2026-04-01T00:00:00.000Z",
  },
  {
    id: "cat-archived",
    name: "old dining",
    kind: "expense",
    archivedAt: "2026-04-10T00:00:00.000Z",
    createdAt: "2026-04-01T00:00:00.000Z",
    updatedAt: "2026-04-10T00:00:00.000Z",
  },
  {
    id: "cat-active-split",
    name: "household",
    kind: "expense",
    createdAt: "2026-04-01T00:00:00.000Z",
    updatedAt: "2026-04-01T00:00:00.000Z",
  },
];

function getOptionTexts(select: HTMLSelectElement) {
  return Array.from(select.options).map((option) => option.text);
}

afterEach(() => {
  cleanup();
});

describe("transaction form archived-category behavior", () => {
  it("excludes archived categories from new standard transaction pickers by default", () => {
    render(
      <TransactionForm
        accounts={accounts}
        categories={categories}
        submitLabel="save transaction"
        onSubmit={() => ({ ok: true })}
      />
    );

    const categorySelect = screen.getByLabelText("category") as HTMLSelectElement;

    expect(getOptionTexts(categorySelect)).toEqual([
      "select category",
      "groceries",
      "household",
    ]);
    expect(getOptionTexts(categorySelect)).not.toContain("old dining (archived)");
  });

  it("keeps an already-linked archived category visible in standard transaction edit mode", () => {
    const transaction: Transaction = {
      id: "txn-1",
      kind: "standard",
      date: "2026-04-12",
      amountCents: -4200,
      accountId: "acct-checking",
      categoryId: "cat-archived",
      merchant: "Cafe",
      source: "manual",
      createdAt: "2026-04-12T00:00:00.000Z",
      updatedAt: "2026-04-12T00:00:00.000Z",
    };

    render(
      <TransactionForm
        accounts={accounts}
        categories={categories}
        initialState={{ mode: "standard", transaction }}
        submitLabel="save transaction"
        onSubmit={() => ({ ok: true })}
      />
    );

    const categorySelect = screen.getByLabelText("category") as HTMLSelectElement;

    expect(categorySelect.value).toBe("cat-archived");
    expect(getOptionTexts(categorySelect)).toContain("old dining (archived)");
  });

  it("keeps archived split categories already in use visible in split edit mode", () => {
    const transaction: Transaction = {
      id: "txn-split",
      kind: "standard",
      date: "2026-04-12",
      amountCents: -4200,
      accountId: "acct-checking",
      splits: [
        {
          id: "split-1",
          categoryId: "cat-archived",
          amountCents: -2000,
          note: "legacy",
        },
        {
          id: "split-2",
          categoryId: "cat-active-split",
          amountCents: -2200,
          note: "current",
        },
      ],
      merchant: "Market",
      source: "manual",
      createdAt: "2026-04-12T00:00:00.000Z",
      updatedAt: "2026-04-12T00:00:00.000Z",
    };

    render(
      <TransactionForm
        accounts={accounts}
        categories={categories}
        initialState={{ mode: "standard", transaction }}
        submitLabel="save transaction"
        onSubmit={() => ({ ok: true })}
      />
    );

    const splitCategoryOne = screen.getByLabelText("category 1") as HTMLSelectElement;
    const splitCategoryTwo = screen.getByLabelText("category 2") as HTMLSelectElement;

    expect(splitCategoryOne.value).toBe("cat-archived");
    expect(getOptionTexts(splitCategoryOne)).toContain("old dining (archived)");
    expect(splitCategoryTwo.value).toBe("cat-active-split");
    expect(getOptionTexts(splitCategoryTwo)).toContain("old dining (archived)");
  });
});
describe("transaction form while data changes underneath it", () => {
  it("keeps what you typed when accounts or categories update, for example after a sync", () => {
    const transaction: Transaction = {
      id: "txn-1",
      kind: "standard",
      date: "2026-04-12",
      amountCents: -4200,
      accountId: "acct-checking",
      categoryId: "cat-active",
      source: "manual",
      createdAt: "2026-04-12T00:00:00.000Z",
      updatedAt: "2026-04-12T00:00:00.000Z",
    };
    const props = {
      submitLabel: "save transaction",
      onSubmit: () => ({ ok: true as const }),
    };
    const { rerender } = render(
      <TransactionForm
        {...props}
        accounts={accounts}
        categories={categories}
        initialState={{ mode: "standard", transaction }}
      />
    );

    fireEvent.change(screen.getByLabelText("merchant"), { target: { value: "corner shop" } });

    // New arrays and a new initialState object, as a parent re-render produces.
    rerender(
      <TransactionForm
        {...props}
        accounts={[...accounts]}
        categories={[...categories]}
        initialState={{ mode: "standard", transaction: { ...transaction } }}
      />
    );

    expect((screen.getByLabelText("merchant") as HTMLInputElement).value).toBe("corner shop");
  });

  it("switches to another category when the selected one is deleted", () => {
    const props = {
      accounts,
      submitLabel: "save transaction",
      onSubmit: () => ({ ok: true as const }),
    };
    const { rerender } = render(<TransactionForm {...props} categories={categories} />);
    const categorySelect = () => screen.getByLabelText("category") as HTMLSelectElement;

    fireEvent.change(categorySelect(), { target: { value: "cat-active-split" } });
    rerender(
      <TransactionForm
        {...props}
        categories={categories.filter((category) => category.id !== "cat-active-split")}
      />
    );

    expect(categorySelect().value).toBe("cat-active");
  });
});

describe("transaction form save results", () => {
  function fillExpense() {
    fireEvent.change(screen.getByLabelText("amount"), { target: { value: "12.34" } });
    fireEvent.change(screen.getByLabelText("category"), { target: { value: "cat-active" } });
    fireEvent.change(screen.getByLabelText("merchant"), { target: { value: "corner shop" } });
  }

  it("keeps the entered values and shows the store's reason when a save is rejected", () => {
    render(
      <TransactionForm
        accounts={accounts}
        categories={categories}
        submitLabel="save transaction"
        onSubmit={() => ({
          ok: false,
          issues: [{ code: "invalid-data", message: "that category can't be used here." }],
        })}
      />
    );

    fillExpense();
    fireEvent.click(screen.getByRole("button", { name: "save transaction" }));

    expect(screen.getByText("that category can't be used here.")).toBeTruthy();
    expect((screen.getByLabelText("amount") as HTMLInputElement).value).toBe("12.34");
    expect((screen.getByLabelText("merchant") as HTMLInputElement).value).toBe("corner shop");
  });

  it("resets a new-entry form only after the save is accepted", () => {
    render(
      <TransactionForm
        accounts={accounts}
        categories={categories}
        submitLabel="save transaction"
        onSubmit={() => ({ ok: true })}
      />
    );

    fillExpense();
    fireEvent.click(screen.getByRole("button", { name: "save transaction" }));

    expect((screen.getByLabelText("merchant") as HTMLInputElement).value).toBe("");
  });
});
