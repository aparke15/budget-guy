import { Sheet } from '@kit/ui-native'
import { useEffect, useState } from 'react'
import { CategoryForm } from '../../categories/category-form.tsx'
import { PlanSheet } from '../../plan/plan-form.tsx'
import { AccountForm } from '../../accounts/account-form.tsx'
import { AdjustForm } from '../../accounts/adjust-form.tsx'
import { OrderForm } from '../../accounts/order-form.tsx'
import { OccurrenceForm } from '../../rules/occurrence-form.tsx'
import { RuleForm } from '../../rules/rule-form.tsx'
import { forgetSheet, sheetRequest } from '../../sheets.ts'
import { TransactionForm } from '../../transactions/transaction-form.tsx'
import { TITLES } from '../../transactions/titles.ts'
import { useClose } from '../../use-close.ts'

/** Every form but adding a transaction: whichever one `useOpenSheet` asked for. */
export default function FormSheet() {
  const [asked] = useState(sheetRequest)
  // One form can lead to another, which takes its place: from a date a rule falls on, to the rule.
  const [request, setRequest] = useState(asked)
  const close = useClose()
  // Opened with nothing to show, which only a restored screen could do.
  useEffect(() => {
    if (!request) close()
  }, [request, close])
  useEffect(() => () => forgetSheet(asked), [asked])
  if (!request) return null

  switch (request.sheet) {
    case 'transaction':
      return (
        <Sheet title={TITLES[request.transaction.kind]} onClose={close}>
          <TransactionForm transaction={request.transaction} onDone={close} />
        </Sheet>
      )
    case 'account':
      return (
        <Sheet title={request.account ? 'edit account' : 'add account'} onClose={close}>
          <AccountForm account={request.account} onDone={close} />
        </Sheet>
      )
    case 'adjust':
      return (
        <Sheet title="adjust balance" onClose={close}>
          <AdjustForm account={request.account} balance={request.balance} onDone={close} />
        </Sheet>
      )
    case 'occurrence':
      return (
        <Sheet title={request.occurrence.name} onClose={close}>
          <OccurrenceForm occurrence={request.occurrence} rule={request.rule} onEditRule={(rule) => setRequest({ sheet: 'rule', rule })} onDone={close} />
        </Sheet>
      )
    case 'rule':
      return (
        <Sheet title={request.rule ? 'edit recurring transaction' : 'add recurring transaction'} onClose={close}>
          <RuleForm key={request.rule?.id} rule={request.rule} accountId={request.accountId} onDone={close} />
        </Sheet>
      )
    case 'category':
      return (
        <Sheet title={request.category ? 'edit category' : 'add category'} onClose={close}>
          <CategoryForm category={request.category} kind={request.kind} onSaved={request.onSaved} onDone={close} />
        </Sheet>
      )
    case 'plan':
      return <PlanSheet {...request} onDone={close} />
    case 'order':
      return (
        <Sheet title="change the order" onClose={close}>
          <OrderForm accounts={request.accounts} onDone={close} />
        </Sheet>
      )
  }
}
