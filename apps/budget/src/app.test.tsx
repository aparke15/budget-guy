// @vitest-environment jsdom
import { startTheme } from '@kit/theme'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createRoutes } from './routes.tsx'

beforeEach(() => {
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: () => undefined }))
  vi.stubGlobal('scrollTo', () => undefined)
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

function open(path = '/') {
  const save = vi.fn()
  const routes = createRoutes(startTheme({ load: () => null, save }))
  const router = createMemoryRouter(routes, { initialEntries: [path] })
  render(<RouterProvider router={router} />)
  return { router, save }
}

const tabs = () => within(screen.getByRole('navigation', { name: 'main' }))

it('opens each tab from the tab bar and marks it', async () => {
  const { router } = open()
  expect(await screen.findByRole('heading', { name: 'dashboard' })).toBeTruthy()
  for (const name of ['accounts', 'plan', 'more', 'dashboard']) {
    fireEvent.click(tabs().getByRole('link', { name }))
    expect(await screen.findByRole('heading', { level: 1, name })).toBeTruthy()
    expect(tabs().getByRole('link', { current: 'page' }).textContent).toBe(name)
    expect(router.state.location.pathname).toBe(name === 'dashboard' ? '/' : `/${name}`)
  }
})

it('opens a page straight from its address', async () => {
  open('/plan')
  expect(await screen.findByRole('heading', { level: 1, name: 'plan' })).toBeTruthy()
})

it('says so when there is nothing at an address', async () => {
  open('/nowhere')
  expect(await screen.findByRole('heading', { name: 'not found' })).toBeTruthy()
})

it('opens quick add over the screen and gives focus back', async () => {
  open('/accounts')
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
  const { save } = open('/more')
  fireEvent.click(await screen.findByRole('button', { name: 'theme: system. change it' }))
  fireEvent.click(screen.getByRole('button', { name: 'forest theme' }))
  expect(document.documentElement.dataset['theme']).toBe('forest')
  expect(save).toHaveBeenCalledWith({ name: 'forest' })
})
