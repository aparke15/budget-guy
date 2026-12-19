import { deviceDataOf, type Platform } from '@kit/budget-core/data/device'
import { oneAtATime, sqliteStorage, type Files } from '@kit/budget-core/sqlite/device'
import NetInfo from '@react-native-community/netinfo'
import { focusManager, onlineManager } from '@tanstack/react-query'
import { deleteDatabaseAsync, openDatabaseAsync } from 'expo-sqlite'
import Storage from 'expo-sqlite/kv-store'
import { AppState } from 'react-native'

/*
 * What the data layer needs from a phone: SQLite for what's kept, the network's state, and when the
 * app comes back to the front. The browser's version is packages/budget-core/src/web.
 */

/** The database files there are, by name. Written before a file is made and after it's deleted, so it never misses one. */
const FILES_KEY = 'budget-database-files'
// It throws when it can't be read. A list that came back empty then would let signing out leave
// someone's budget on the phone, so nothing opens and nothing is called cleared until it can be.
const known = (): string[] => {
  const names: unknown = JSON.parse(Storage.getItemSync(FILES_KEY) ?? '[]')
  if (!Array.isArray(names)) throw new Error("the list of database files can't be read.")
  return names.filter((name) => typeof name === 'string')
}

const files: Files = {
  async open(name) {
    if (!known().includes(name)) Storage.setItemSync(FILES_KEY, JSON.stringify([...known(), name]))
    // A connection of its own: closing one never closes another that has the same file open.
    const db = await openDatabaseAsync(name, { useNewConnection: true })
    // Waits its turn when another connection is writing, and keeps reads going while one is.
    await db.execAsync('pragma busy_timeout = 5000; pragma journal_mode = wal;')
    return oneAtATime({
      run: async (sql, params = []) => void (await db.runAsync(sql, params)),
      all: (sql, params = []) => db.getAllAsync(sql, params),
      exec: (sql) => db.execAsync(sql),
      close: () => db.closeAsync(),
    })
  },
  list: async () => known(),
  async remove(name) {
    try {
      await deleteDatabaseAsync(name)
    } catch (error) {
      // Opening makes the file, so this says whether there was anything to delete.
      const db = await openDatabaseAsync(name, { useNewConnection: true })
      const tables = await db.getAllAsync("select name from sqlite_master where type = 'table'")
      await db.closeAsync()
      await deleteDatabaseAsync(name).catch(() => undefined)
      if (tables.length > 0) throw error
    }
    Storage.setItemSync(FILES_KEY, JSON.stringify(known().filter((each) => each !== name)))
  },
}

// Until the phone says otherwise, there's a connection: a wrong "offline" would keep changes back.
let online = true
const onlineListeners = new Set<() => void>()
NetInfo.addEventListener(({ isConnected }) => {
  const was = online
  online = isConnected !== false
  if (online && !was) for (const listener of [...onlineListeners]) listener()
})

export const nativePlatform: Platform = {
  // See the end of this file.
  pausesReads: true,
  storage: sqliteStorage(files),
  connectivity: {
    isOnline: () => online,
    onOnline(listener) {
      onlineListeners.add(listener)
      return () => onlineListeners.delete(listener)
    },
  },
  lifecycle: {
    onForeground(listener) {
      const subscription = AppState.addEventListener('change', (state) => {
        if (state === 'active') listener()
      })
      return () => subscription.remove()
    },
  },
}

/** What signing out clears, and counts first. */
export const deviceData = deviceDataOf(nativePlatform.storage)

// The same two facts, for the reads: nothing is asked for offline, and a screen reads again when
// the app comes back to the front.
onlineManager.setEventListener((setOnline) => NetInfo.addEventListener(({ isConnected }) => setOnline(isConnected !== false)))
focusManager.setEventListener((setFocused) => {
  const subscription = AppState.addEventListener('change', (state) => setFocused(state === 'active'))
  return () => subscription.remove()
})
