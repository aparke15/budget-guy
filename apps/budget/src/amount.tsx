import { cx } from '@kit/ui'
import { useLedger } from './data/hooks.ts'
import { formatCents } from './money.ts'

/**
 * An amount of money in the ledger's currency. `change` is for money that moved: it gets a plus when
 * it came in. The color only repeats what the sign says.
 */
export function Amount({ cents, change = false, className }: { cents: number; change?: boolean; className?: string }) {
  const { currency } = useLedger()
  const color = cents < 0 ? 'text-negative' : change && cents > 0 ? 'text-positive' : 'text-ink'
  return <span className={cx('whitespace-nowrap tabular-nums', color, className)}>{formatCents(cents, currency, { plus: change })}</span>
}
