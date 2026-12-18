import { useAccounts } from '@kit/budget-core/data/hooks'
import { Button, Sheet, Txt } from '@kit/ui-native'
import { useLocalSearchParams, useRouter } from 'expo-router'
import { TransactionForm } from '../../transactions/transaction-form.tsx'

/** Adds a transaction from anywhere. Opened from an account, it starts on that account. */
export default function Add() {
  const router = useRouter()
  const { accountId } = useLocalSearchParams<{ accountId?: string }>()
  const { data: accounts } = useAccounts()
  const close = () => router.back()
  return (
    <Sheet title="add transaction" onClose={close}>
      {accounts?.some((account) => account.archived_at === null) ? (
        <TransactionForm accountId={accountId} onDone={close} />
      ) : accounts ? (
        <>
          <Txt tone="dim">a transaction needs an account to go in, and you don&apos;t have one yet. adding accounts comes to this app next; for now, add one in the web app.</Txt>
          <Button variant="primary" label="ok" onPress={close} />
        </>
      ) : (
        <Txt tone="dim">this phone hasn&apos;t loaded your accounts yet. it will once there&apos;s a connection.</Txt>
      )}
    </Sheet>
  )
}
