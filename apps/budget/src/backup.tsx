import { useLastBackup } from '@kit/budget-core/data/hooks'
import { formatTime } from '@kit/budget-core/dates'

/** When everything was last backed up. */
export function LastBackup() {
  const backup = useLastBackup()
  if (!backup) return null
  if (backup.isOld) return <BackupsStopped at={backup.at!} />
  return <p className="text-sm text-dim">{backup.at === null ? 'not backed up yet.' : `last backup: ${formatTime(backup.at)}.`}</p>
}

/** For where it can't be missed. It's only there when backups were being made and then stopped. */
export function BackupWarning() {
  const backup = useLastBackup()
  return backup?.isOld ? <BackupsStopped at={backup.at!} /> : null
}

const BackupsStopped = ({ at }: { at: number }) => (
  <p role="status" className="rounded-2xl border border-bad-line p-3">
    <span className="font-semibold text-bad">backups have stopped.</span> the last one was {formatTime(at)}.
  </p>
)
