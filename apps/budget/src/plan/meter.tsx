import { cx } from '@kit/ui'

/** How far an amount has come, as a bar. It only repeats what the text beside it says. */
export function Meter({ planned, actual, isOver }: { planned: number; actual: number; isOver: boolean }) {
  const part = Math.min(Math.max(actual / planned, 0), 1)
  return (
    // Gray, because a pale green track with nothing in it looks like a full bar.
    <span aria-hidden="true" className="block h-1.5 overflow-hidden rounded-full bg-line">
      <span className={cx('block h-full rounded-full', isOver ? 'bg-bad' : 'bg-accent')} style={{ width: `${part * 100}%` }} />
    </span>
  )
}
