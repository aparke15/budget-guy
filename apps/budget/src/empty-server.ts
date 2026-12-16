import type { Server } from './data/server.ts'

/** For tests: a server that knows the person, and has nothing of theirs yet. */
export const emptyServer = (): Server => ({
  ledger: (time_zone) => Promise.resolve({ id: 'ledger', name: 'budget', currency: 'USD', time_zone }),
  accounts: () => Promise.resolve([]),
  categories: () => Promise.resolve([]),
  balances: () => Promise.resolve([]),
  rules: () => Promise.resolve([]),
  pending: () => Promise.resolve([]),
  skips: () => Promise.resolve([]),
  projections: () => Promise.resolve([]),
  plan: () => Promise.resolve([]),
  actuals: () => Promise.resolve([]),
  latest: () => Promise.resolve([]),
  register: () => Promise.resolve([]),
  lastBackup: () => Promise.resolve(null),
  version: () => Promise.resolve(null),
  command: () => Promise.reject(new Error('this test was not meant to change anything')),
})
