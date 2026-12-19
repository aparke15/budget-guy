// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { startTheme, type ThemeStore } from './apply.ts'
import { ThemePicker } from './picker.tsx'
import type { ThemeChoice } from '@kit/palettes'

let prefersLight: boolean
let deviceChanged: (() => void) | undefined
const root = document.documentElement

function memoryStore(saved: unknown = null): ThemeStore & { saved: unknown } {
  return {
    saved,
    load() {
      return this.saved
    },
    save(choice: ThemeChoice) {
      this.saved = choice
    },
  }
}

beforeEach(() => {
  prefersLight = false
  vi.stubGlobal('matchMedia', () => ({
    get matches() {
      return prefersLight
    },
    addEventListener: (_: string, listener: () => void) => (deviceChanged = listener),
  }))
  document.head.innerHTML = '<meta name="theme-color" content="" />'
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const barColor = () => document.querySelector('meta[name="theme-color"]')?.getAttribute('content')

describe('startTheme', () => {
  it('follows the device until a theme is picked', () => {
    const controller = startTheme(memoryStore())
    expect(root.dataset).toMatchObject({ theme: 'midnight', scheme: 'dark' })
    prefersLight = true
    deviceChanged?.()
    expect(root.dataset).toMatchObject({ theme: 'paper', scheme: 'light' })

    controller.set({ name: 'navy' })
    deviceChanged?.()
    expect(root.dataset).toMatchObject({ theme: 'navy', scheme: 'dark' })
    expect(barColor()).toBe('#0b1220')
  })

  it('clears a custom theme’s colors when another takes over', () => {
    const custom = { base: '#101010', ink: '#ffffff', accent: '#a3e635' }
    const controller = startTheme(memoryStore({ name: 'custom', custom }))
    expect(root.style.getPropertyValue('--color-base')).toBe('#101010')
    expect(root.style.getPropertyValue('--color-positive')).not.toBe('')
    controller.set({ name: 'sand', custom })
    expect(root.style.getPropertyValue('--color-base')).toBe('')
    expect(root.style.getPropertyValue('--color-positive')).toBe('')
  })
})

describe('ThemePicker', () => {
  it('applies and saves a pick, and stays open to try another', () => {
    const store = memoryStore()
    render(<ThemePicker controller={startTheme(store)} />)
    fireEvent.click(screen.getByRole('button', { name: 'theme: system. change it' }))
    fireEvent.click(screen.getByRole('button', { name: 'plum theme' }))
    expect(root.dataset['theme']).toBe('plum')
    expect(store.saved).toEqual({ name: 'plum' })

    fireEvent.click(screen.getByRole('button', { name: /^light/ }))
    fireEvent.click(screen.getByRole('button', { name: 'sand theme' }))
    expect(root.dataset['theme']).toBe('sand')
    fireEvent.click(screen.getByRole('button', { name: 'done' }))
    expect(screen.getByRole('button', { name: 'theme: sand. change it' })).toBeTruthy()
  })

  it('opens on what "system" means on this device', () => {
    prefersLight = true
    render(<ThemePicker controller={startTheme(memoryStore())} />)
    fireEvent.click(screen.getByRole('button', { name: 'theme: system. change it' }))
    expect(screen.getByRole('button', { name: 'paper theme' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'done' }))
    fireEvent.click(screen.getByRole('button', { name: 'make your own theme' }))
    expect(screen.getByLabelText<HTMLInputElement>('background').value).toBe('#ffffff')
  })

  it('makes a theme from three colors, and refuses one that can’t be read', () => {
    const store = memoryStore({ name: 'navy' })
    render(<ThemePicker controller={startTheme(store)} />)
    fireEvent.click(screen.getByRole('button', { name: 'make your own theme' }))
    const save = () => screen.getByRole<HTMLButtonElement>('button', { name: 'use this theme' })

    fireEvent.change(screen.getByLabelText('text'), { target: { value: '#101828' } })
    expect(save().disabled).toBe(true)
    expect(screen.getByText(/text is hard to read/)).toBeTruthy()

    fireEvent.change(screen.getByLabelText('text'), { target: { value: '#ffffff' } })
    fireEvent.click(save())
    expect(root.dataset['theme']).toBe('custom')
    expect(store.saved).toEqual({
      name: 'custom',
      custom: { base: '#0b1220', ink: '#ffffff', accent: '#5eead4' },
    })
  })
})
