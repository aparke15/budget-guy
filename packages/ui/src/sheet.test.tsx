// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, describe, expect, it } from 'vitest'
import { Sheet } from './sheet.tsx'

function Example({ autofocus = false }: { autofocus?: boolean }) {
  const [open, setOpen] = useState(false)
  return (
    <header>
      <button onClick={() => setOpen(true)}>open</button>
      {open && (
        <Sheet title="add" onClose={() => setOpen(false)}>
          <p>some text</p>
          <input aria-label="amount" data-autofocus={autofocus || undefined} />
          <button>save</button>
        </Sheet>
      )}
    </header>
  )
}

function openSheet(props?: { autofocus: boolean }) {
  render(<Example {...props} />)
  const trigger = screen.getByRole('button', { name: 'open' })
  trigger.focus()
  fireEvent.click(trigger)
  return { trigger, dialog: screen.getByRole('dialog', { name: 'add' }) }
}

afterEach(cleanup)

describe('Sheet', () => {
  it('focuses the marked control, or else the first one', () => {
    openSheet({ autofocus: true })
    expect(document.activeElement).toBe(screen.getByLabelText('amount'))
    cleanup()
    openSheet()
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'close' }))
  })

  it('keeps Tab inside, in both directions', () => {
    const { dialog } = openSheet()
    const close = screen.getByRole('button', { name: 'close' })
    const save = screen.getByRole('button', { name: 'save' })

    save.focus()
    fireEvent.keyDown(save, { key: 'Tab' })
    expect(document.activeElement).toBe(close)

    fireEvent.keyDown(close, { key: 'Tab', shiftKey: true })
    expect(document.activeElement).toBe(save)

    // Where focus lands after a tap on the sheet's text.
    dialog.focus()
    fireEvent.keyDown(dialog, { key: 'Tab', shiftKey: true })
    expect(document.activeElement).toBe(save)
  })

  it.each([
    ['Escape', (dialog: HTMLElement) => fireEvent.keyDown(dialog, { key: 'Escape' })],
    ['a tap on the backdrop', () => fireEvent.click(screen.getByTestId('sheet-backdrop'))],
    ['its close button', () => fireEvent.click(screen.getByRole('button', { name: 'close' }))],
  ])('closes on %s and gives focus and scrolling back', (_, close) => {
    const { trigger, dialog } = openSheet()
    expect(document.body.style.overflow).toBe('hidden')
    close(dialog)
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.activeElement).toBe(trigger)
    expect(document.body.style.overflow).toBe('')
  })

  it('is rendered on the body, clear of where it is used', () => {
    const { dialog } = openSheet()
    expect(dialog.closest('header')).toBeNull()
  })
})
