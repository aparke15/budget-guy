import { useReadAgain } from '@kit/budget-core/data/hooks'
import { useCallback, useState } from 'react'

/** Pull to refresh for a screen: reads again what it shows, and sends what's waiting. */
export function useRefresh(): { busy: boolean; run: () => void } {
  const readAgain = useReadAgain()
  const [busy, setBusy] = useState(false)
  const run = useCallback(() => {
    setBusy(true)
    void readAgain().finally(() => setBusy(false))
  }, [readAgain])
  return { busy, run }
}
