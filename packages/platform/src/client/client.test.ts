// @vitest-environment jsdom
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { reloadOnChunkError } from './chunk-errors.ts'
import { isMidEntry } from './mid-entry.ts'
import { registered } from './pwa-register.stub.ts'
import { watchForUpdates } from './updates.ts'

const values = new Map<string, string>()
const onLine = vi.spyOn(navigator, 'onLine', 'get')

beforeEach(() => {
  values.clear()
  vi.stubGlobal('sessionStorage', {
    getItem: (k: string) => values.get(k) ?? null,
    setItem: (k: string, v: string) => values.set(k, v),
  })
  onLine.mockReturnValue(true)
  document.body.innerHTML = ''
})

afterEach(() => vi.unstubAllGlobals())

const typeSomething = () => {
  document.body.innerHTML = '<input />'
  document.querySelector('input')?.focus()
}

it('knows when someone is partway through something', () => {
  expect(isMidEntry()).toBe(false)
  typeSomething()
  expect(isMidEntry()).toBe(true)
  document.body.innerHTML = '<div role="dialog"></div>'
  expect(isMidEntry()).toBe(true)
})

describe('a chunk that fails to load', () => {
  const reload = vi.fn()
  const onHeld = vi.fn()
  const repair = vi.fn()
  // Listeners stay on the window, so there's one for all of these.
  reloadOnChunkError({ onHeld, reload })
  addEventListener('kit:repair', repair)
  const fail = () => dispatchEvent(new Event('vite:preloadError'))

  beforeEach(() => vi.clearAllMocks())

  it('reloads once, then offers a repair', () => {
    fail()
    expect(reload).toHaveBeenCalledOnce()
    fail()
    expect(reload).toHaveBeenCalledOnce()
    expect(repair).toHaveBeenCalledOnce()
  })

  it('reloads again once the last try is well in the past', () => {
    vi.useFakeTimers()
    fail()
    vi.advanceTimersByTime(5 * 60_000)
    fail()
    expect(reload).toHaveBeenCalledTimes(2)
    vi.useRealTimers()
  })

  it('never reloads mid-entry', () => {
    typeSomething()
    fail()
    expect(reload).not.toHaveBeenCalled()
    expect(onHeld).toHaveBeenCalledWith(reload)
  })

  it('does nothing offline', () => {
    onLine.mockReturnValue(false)
    fail()
    expect(reload).not.toHaveBeenCalled()
    expect(repair).not.toHaveBeenCalled()
  })

  it('offers a repair rather than risk a loop when storage is off', () => {
    vi.stubGlobal('sessionStorage', {
      getItem: () => {
        throw new Error('off')
      },
    })
    fail()
    expect(reload).not.toHaveBeenCalled()
    expect(repair).toHaveBeenCalledOnce()
  })
})

describe('a new version', () => {
  const controlledBy = (controller: object | null) =>
    Object.defineProperty(navigator, 'serviceWorker', { value: { controller }, configurable: true })
  beforeEach(() => controlledBy({}))
  afterAll(() => Reflect.deleteProperty(navigator, 'serviceWorker'))

  it('waits until it is accepted', () => {
    const onUpdate = vi.fn<(accept: () => void) => void>()
    watchForUpdates(onUpdate)
    expect(onUpdate).not.toHaveBeenCalled()
    registered.options.onNeedRefresh?.()
    expect(registered.activations).toBe(0)
    onUpdate.mock.lastCall?.[0]()
    expect(registered.activations).toBe(1)
  })

  it('is one reload away on a page no service worker controls, such as a first visit', () => {
    controlledBy(null)
    const reload = vi.fn()
    vi.stubGlobal('location', { reload })
    const onUpdate = vi.fn<(accept: () => void) => void>()
    watchForUpdates(onUpdate)
    registered.options.onNeedRefresh?.()
    expect(reload).not.toHaveBeenCalled()
    onUpdate.mock.lastCall?.[0]()
    expect(reload).toHaveBeenCalledOnce()
    expect(registered.activations).toBe(0)
  })

  it('accepted in another tab, is only offered in one that is mid-entry', () => {
    const onUpdate = vi.fn<(accept: () => void) => void>()
    watchForUpdates(onUpdate)
    typeSomething()
    registered.options.onNeedReload?.()
    expect(onUpdate).toHaveBeenCalledOnce()
    expect(registered.activations).toBe(0)
  })
})
