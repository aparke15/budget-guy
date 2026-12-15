// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { dismissToast, pinToast, showToast, TOAST_MS } from './toast.ts'
import { Toaster } from './toaster.tsx'

beforeEach(() => {
  vi.useFakeTimers()
  render(<Toaster />)
})

afterEach(() => {
  act(() => {
    dismissToast()
    dismissToast()
  })
  cleanup()
  vi.useRealTimers()
})

const status = () => screen.getByRole('status').textContent

describe('toasts', () => {
  it('shows a message, then clears it', () => {
    act(() => showToast('account added'))
    expect(status()).toBe('account added')
    act(() => void vi.advanceTimersByTime(TOAST_MS))
    expect(status()).toBe('')
  })

  it('undoes once, and closes', async () => {
    const undo = vi.fn()
    act(() => showToast('transaction deleted', undo))
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'undo' })))
    expect(undo).toHaveBeenCalledOnce()
    expect(status()).toBe('')
  })

  it('says so when an undo fails', async () => {
    act(() => showToast('transaction deleted', () => Promise.reject(new Error('offline'))))
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'undo' })))
    expect(status()).toBe("that couldn't be undone.")
  })

  it('brings a pinned toast back after a passing one, until it is put off', () => {
    const run = vi.fn()
    act(() => pinToast('a new version is ready', { label: 'reload', run }))
    act(() => showToast('saved'))
    expect(status()).toBe('saved')
    act(() => void vi.advanceTimersByTime(TOAST_MS * 10))
    expect(status()).toContain('a new version is ready')

    fireEvent.click(screen.getByRole('button', { name: 'reload' }))
    expect(run).toHaveBeenCalledOnce()
    fireEvent.click(screen.getByRole('button', { name: 'not now' }))
    expect(status()).toBe('')
  })
})
