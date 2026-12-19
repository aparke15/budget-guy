import { Sheet } from '@kit/ui-native'
import { useEffect, useState } from 'react'
import { AccountForm } from '../../accounts/account-form.tsx'
import { AdjustForm } from '../../accounts/adjust-form.tsx'
import { OrderForm } from '../../accounts/order-form.tsx'
import { forgetSheet, sheetRequest } from '../../sheets.ts'
import { TransactionForm } from '../../transactions/transaction-form.tsx'
import { TITLES } from '../../transactions/titles.ts'
import { useClose } from '../../use-close.ts'

/** Every form but adding a transaction: whichever one `useOpenSheet` asked for. */
export default function FormSheet() {
  const [request] = useState(sheetRequest)
  const close = useClose()
  // Opened with nothing to show, which only a restored screen could do.
  useEffect(() => {
    if (!request) close()
  }, [request, close])
  useEffect(() => () => forgetSheet(request), [request])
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
    case 'order':
      return (
        <Sheet title="change the order" onClose={close}>
          <OrderForm accounts={request.accounts} onDone={close} />
        </Sheet>
      )
  }
}
