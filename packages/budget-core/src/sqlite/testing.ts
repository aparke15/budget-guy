import { mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { oneAtATime, type Database, type Files } from './device.ts'

/** For tests: database files in a folder of their own, on Node's SQLite. `opened` counts the ones not closed yet. */
export function nodeFiles(): Files & { folder: string; opened: number } {
  const folder = mkdtempSync(join(tmpdir(), 'budget-core-'))
  const files = {
    folder,
    opened: 0,
    async open(name: string): Promise<Database> {
      const db = new DatabaseSync(join(folder, name))
      files.opened++
      return oneAtATime({
        run: async (sql, params = []) => void db.prepare(sql).run(...params),
        all: async <Row>(sql: string, params: (string | number)[] = []) => db.prepare(sql).all(...params) as Row[],
        exec: async (sql) => db.exec(sql),
        close: async () => {
          db.close()
          files.opened--
        },
      })
    },
    list: async () => readdirSync(folder),
    remove: async (name: string) => rmSync(join(folder, name), { force: true }),
  }
  return files
}
