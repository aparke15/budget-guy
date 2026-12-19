// @vitest-environment jsdom
import 'fake-indexeddb/auto'
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { emptyServer } from '@kit/budget-core/data/empty-server'
import { openApp } from './screens/testing.tsx'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const person = { userId: 'ann', server: emptyServer() }
const open = (path?: string) => openApp(person, path)

const tabs = () => within(screen.getByRole('navigation', { name: 'main' }))

it('opens each tab from the tab bar and marks it', async () => {
  const { router } = await open()
  expect(await screen.findByRole('heading', { name: 'dashboard' })).toBeTruthy()
  for (const name of ['accounts', 'plan', 'more', 'dashboard']) {
    fireEvent.click(tabs().getByRole('link', { name }))
    expect(await screen.findByRole('heading', { level: 1, name })).toBeTruthy()
    expect(tabs().getByRole('link', { current: 'page' }).textContent).toBe(name)
    expect(router.state.location.pathname).toBe(name === 'dashboard' ? '/' : `/${name}`)
  }
})

it('opens a page straight from its address', async () => {
  await open('/plan')
  expect(await screen.findByRole('heading', { level: 1, name: 'plan' })).toBeTruthy()
})

it('finds its way from the addresses of the app before it', async () => {
  for (const [from, to] of [
    ['/transactions', '/accounts'],
    ['/budgets', '/plan'],
    ['/categories', '/more/categories'],
    ['/settings', '/more'],
  ]) {
    const { router } = await open(from)
    await waitFor(() => expect(router.state.location.pathname).toBe(to))
    cleanup()
  }
})

it('says so when there is nothing at an address', async () => {
  await open('/nowhere')
  expect(await screen.findByRole('heading', { name: 'not found' })).toBeTruthy()
})

it('opens quick add over the screen and gives focus back', async () => {
  await open('/accounts')
  await screen.findByRole('heading', { level: 1, name: 'accounts' })
  const add = screen.getByRole('button', { name: 'add transaction' })
  add.focus()
  fireEvent.click(add)
  const dialog = screen.getByRole('dialog', { name: 'add transaction' })
  fireEvent.keyDown(dialog, { key: 'Escape' })
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(document.activeElement).toBe(add)
})

it('changes the theme from the more tab', async () => {
  const { save } = await open('/more')
  fireEvent.click(await screen.findByRole('button', { name: 'theme: system. change it' }))
  fireEvent.click(screen.getByRole('button', { name: 'forest theme' }))
  expect(document.documentElement.dataset['theme']).toBe('forest')
  expect(save).toHaveBeenCalledWith({ name: 'forest' })
})
