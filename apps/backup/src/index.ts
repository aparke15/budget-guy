import { backUp, confirm, ping, type Settings } from './backup.ts'

type Env = Settings & {
  BACKUPS: R2Bucket
  /** Optional. Fetched after every good run, so a monitor can notice when the runs stop. */
  HEARTBEAT_URL?: string
}

// No fetch handler: this Worker has no address, and only the cron runs it.
export default {
  // An error isn't caught, so the run is marked as failed and the error is in the logs.
  async scheduled(controller, env) {
    const { stored, bytes, exportedAt, schemaVersion } = await backUp({ bucket: env.BACKUPS, settings: env, scheduledTime: controller.scheduledTime })
    if (stored.length === 0) console.log('already stored for this night')
    else console.log(`stored ${stored.join(' and ')}: ${bytes} bytes, exported at ${exportedAt}, schema version ${schemaVersion}`)
    // Also when it was already there: the run that stored it may have stopped before saying so.
    await confirm(env, exportedAt)
    if (env.HEARTBEAT_URL) await ping(env.HEARTBEAT_URL)
  },
} satisfies ExportedHandler<Env>
// temporary: proves the skip in CI
