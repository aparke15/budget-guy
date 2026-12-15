// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import template from './repair.js?raw'

const source = template.replaceAll('%APP%', 'test app')
const dialog = () => document.querySelector('[role="alertdialog"]')
const press = (label: string) =>
  [...document.querySelectorAll('button')].find((b) => b.textContent === label)?.click()

describe('repair.js', () => {
  const deleted: string[] = []
  const unregister = vi.fn(async () => true)

  beforeEach(() => {
    document.body.innerHTML = ''
    deleted.length = 0
    vi.stubGlobal('caches', {
      keys: async () => ['workbox-precache-v2-https://example.test/', 'receipts'],
      delete: async (name: string) => deleted.push(name),
    })
    vi.stubGlobal('navigator', { serviceWorker: { getRegistrations: async () => [{ unregister }] } })
    vi.stubGlobal('location', { reload: vi.fn() })
    new Function(source)()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.clearAllMocks()
  })

  function failScript(type: string) {
    const script = document.createElement('script')
    script.type = type
    document.body.append(script)
    script.dispatchEvent(new Event('error'))
  }

  it('offers a repair when the app’s own script fails, and only then', () => {
    failScript('text/javascript')
    expect(dialog()).toBeNull()
    failScript('module')
    expect(dialog()?.textContent).toContain("test app didn't start")
    expect(dialog()?.textContent).not.toContain('not now')
    // It covers the page, so the keyboard moves to it.
    expect(document.activeElement?.textContent).toBe('repair')
  })

  it('only reloads where the browser can’t save a copy', async () => {
    vi.stubGlobal('navigator', {})
    vi.stubGlobal('fetch', async () => new Response('', { status: 200 }))
    failScript('module')
    press('repair')
    await vi.waitFor(() => expect(location.reload).toHaveBeenCalledOnce())
  })

  it('removes the saved copy of the app and nothing else', async () => {
    vi.stubGlobal('fetch', async () => new Response('', { status: 200 }))
    failScript('module')
    press('repair')
    await vi.waitFor(() => expect(location.reload).toHaveBeenCalledOnce())
    expect(unregister).toHaveBeenCalled()
    expect(deleted).toEqual(['workbox-precache-v2-https://example.test/'])
  })

  it('keeps the saved copy while offline', async () => {
    vi.stubGlobal('fetch', async () => Promise.reject(new Error('offline')))
    failScript('module')
    press('repair')
    await vi.waitFor(() => expect(dialog()?.textContent).toContain("couldn't reach test app"))
    expect(deleted).toEqual([])
    expect(location.reload).not.toHaveBeenCalled()
  })
})
