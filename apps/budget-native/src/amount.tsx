import { useLedger } from '@kit/budget-core/data/hooks'
import { formatCents } from '@kit/budget-core/money'
import { Txt } from '@kit/ui-native'
import type { ComponentProps } from 'react'

/**
 * An amount of money in the ledger's currency. `change` is for money that moved: it gets a plus when
 * it came in. The color only repeats what the sign says.
 */
export function Amount({ cents, change = false, size = 'strong' }: { cents: number; change?: boolean; size?: ComponentProps<typeof Txt>['size'] }) {
  const { currency } = useLedger()
  return (
    <Txt amount size={size} adjustsFontSizeToFit numberOfLines={1} tone={cents < 0 ? 'negative' : change && cents > 0 ? 'positive' : 'ink'}>
      {formatCents(cents, currency, { plus: change })}
    </Txt>
  )
}
