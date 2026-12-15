// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { BottomNav, type NavLinkProps } from './bottom-nav.tsx'

afterEach(cleanup)

const Anchor = ({ to, ...rest }: NavLinkProps) => <a href={to} {...rest} />

it('puts the action in the middle of the tabs and marks the current one', () => {
  const onSelect = vi.fn()
  const tab = (label: string, current = false) => ({ to: `/${label}`, label, icon: null, current })
  render(
    <BottomNav
      link={Anchor}
      action={{ label: 'add', icon: '+', onSelect }}
      tabs={[tab('dashboard'), tab('accounts', true), tab('plan'), tab('more')]}
    />,
  )
  const nav = screen.getByRole('navigation', { name: 'main' })
  const names = [...nav.querySelectorAll('a, button')].map((e) => e.getAttribute('aria-label') ?? e.textContent)
  expect(names).toEqual(['dashboard', 'accounts', 'add', 'plan', 'more'])
  expect(within(nav).getByRole('link', { current: 'page' }).textContent).toBe('accounts')

  fireEvent.click(screen.getByRole('button', { name: 'add' }))
  expect(onSelect).toHaveBeenCalledOnce()
})
