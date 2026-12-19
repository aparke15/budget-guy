import type { Read } from '@kit/budget-core/data/hooks'
import { formatTime } from '@kit/budget-core/dates'
import { Empty } from './screens/screen.tsx'

/** Says how old a screen is when it can't be brought up to date, or why there's nothing on it. */
export function Freshness({ reads }: { reads: Read<unknown>[] }) {
  if (!reads.some((read) => read.stuck)) return null
  if (reads.some((read) => read.stuck && read.data === undefined)) {
    return <Empty>this device hasn&apos;t loaded this yet. it will once there&apos;s a connection.</Empty>
  }
  const oldest = Math.min(...reads.map((read) => read.asOf ?? Infinity))
  return <p className="text-sm text-dim">can&apos;t update right now. this is from {formatTime(oldest)}.</p>
}

/** A note that only shows if it stays true for a second, so an ordinary save doesn't make it flash. */
export function Late({ children }: { children: string }) {
  return <span className="appear-late text-sm text-dim">{children}</span>
}
