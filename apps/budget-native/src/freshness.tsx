import type { Read } from '@kit/budget-core/data/hooks'
import { formatTime } from '@kit/budget-core/dates'
import { Txt } from '@kit/ui-native'

/** Says how old a screen is when it can't be brought up to date, or why there's nothing on it. */
export function Freshness({ reads }: { reads: Read<unknown>[] }) {
  if (!reads.some((read) => read.stuck)) return null
  if (reads.some((read) => read.stuck && read.data === undefined)) {
    return <Txt tone="dim">this phone hasn&apos;t loaded this yet. it will once there&apos;s a connection.</Txt>
  }
  const oldest = Math.min(...reads.map((read) => read.asOf ?? Infinity))
  return (
    <Txt size="small" tone="dim">
      can&apos;t update right now. this is from {formatTime(oldest)}.
    </Txt>
  )
}
