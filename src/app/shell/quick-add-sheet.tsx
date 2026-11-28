import { TransactionForm } from "../../features/transactions/transaction-form";
import type { TransactionFormSubmission } from "../../features/types";
import { useAppStore } from "../store";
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

  function handleSubmit(submission: TransactionFormSubmission) {
    // Store actions reject invalid updates silently; compare before/after so
    // a rejected save is reported instead of looking like it worked.
    const before = useAppStore.getState().transactions;

    if (submission.mode === "transfer") {
      addTransfer(submission.input);
    } else {
      addTransaction(submission.transaction);
    }

    const saved = useAppStore.getState().transactions !== before;
    onSaved(saved);

    if (saved) {
      onClose();
    }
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
