import { TransactionForm } from "../../features/transactions/transaction-form";
import type { TransactionFormSubmission } from "../../features/types";
import { useAppStore, type StoreResult } from "../store";
import { Sheet } from "./sheet";

type QuickAddSheetProps = {
  onClose: () => void;
  /** Called after the store accepted (true) or rejected (false) the entry. */
  onSaved: (saved: boolean) => void;
};

export function QuickAddSheet({ onClose, onSaved }: QuickAddSheetProps) {
  const accounts = useAppStore((state) => state.accounts);
  const categories = useAppStore((state) => state.categories);
  const addTransaction = useAppStore((state) => state.addTransaction);
  const addTransfer = useAppStore((state) => state.addTransfer);

  function handleSubmit(submission: TransactionFormSubmission): StoreResult {
    const result =
      submission.mode === "transfer"
        ? addTransfer(submission.input)
        : addTransaction(submission.transaction);

    onSaved(result.ok);

    if (result.ok) {
      onClose();
    }

    return result;
  }

  return (
    <Sheet title="add transaction" onClose={onClose}>
      {accounts.length === 0 ? (
        <p className="muted-text">add an account first, then you can record transactions.</p>
      ) : (
        <TransactionForm
          accounts={accounts}
          categories={categories}
          submitLabel="save"
          onSubmit={handleSubmit}
          onCancel={onClose}
          autoFocusAmount
        />
      )}
    </Sheet>
  );
}
