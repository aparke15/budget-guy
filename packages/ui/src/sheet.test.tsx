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

  it('skips what Tab cannot reach', () => {
    render(
      <Sheet title="add" onClose={() => undefined}>
        <button>save</button>
        <input type="hidden" name="id" />
        <button tabIndex={-1}>skipped</button>
        <fieldset disabled>
          <input aria-label="off" />
        </fieldset>
      </Sheet>,
    )
    const save = screen.getByRole('button', { name: 'save' })
    save.focus()
    fireEvent.keyDown(save, { key: 'Tab' })
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'close' }))
  })

  it('still answers the keyboard when focus has dropped to the page', () => {
    openSheet()
    // As when the focused button disables itself while saving.
    ;(document.activeElement as HTMLElement).blur()
    expect(document.activeElement).toBe(document.body)
    fireEvent.keyDown(document.body, { key: 'Tab' })
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'close' }))

    ;(document.activeElement as HTMLElement).blur()
    fireEvent.keyDown(document.body, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('is rendered on the body, clear of where it is used', () => {
    const { dialog } = openSheet()
    expect(dialog.closest('header')).toBeNull()
  })
})

describe('a sheet opened from another', () => {
  function Nested() {
    const [open, setOpen] = useState<'none' | 'edit' | 'confirm'>('none')
    return (
      <>
        <button onClick={() => setOpen('edit')}>open</button>
        {open !== 'none' && (
          <Sheet title="edit" onClose={() => setOpen('none')}>
            <button onClick={() => setOpen('confirm')}>delete</button>
            {open === 'confirm' && (
              <Sheet title="sure?" onClose={() => setOpen('edit')}>
                <button onClick={() => setOpen('none')}>yes</button>
              </Sheet>
            )}
          </Sheet>
        )}
      </>
    )
  }

  function openBoth() {
    render(<Nested />)
    for (const name of ['open', 'delete']) {
      const button = screen.getByRole('button', { name })
      button.focus()
      fireEvent.click(button)
    }
    expect(screen.getAllByRole('dialog')).toHaveLength(2)
  }

  it('gives scrolling and focus back when both close at once', () => {
    openBoth()
    fireEvent.click(screen.getByRole('button', { name: 'yes' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.body.style.overflow).toBe('')
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'open' }))
  })

  it('has the keyboard to itself, and Escape closes one at a time', () => {
    openBoth()
    const yes = screen.getByRole('button', { name: 'yes' })
    yes.focus()
    fireEvent.keyDown(yes, { key: 'Tab' })
    expect(screen.getByRole('dialog', { name: 'sure?' }).contains(document.activeElement)).toBe(true)

    fireEvent.keyDown(yes, { key: 'Escape' })
    expect(screen.getAllByRole('dialog')).toEqual([screen.getByRole('dialog', { name: 'edit' })])
    expect(document.body.style.overflow).toBe('hidden')
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'delete' }))

    fireEvent.keyDown(document.body, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.body.style.overflow).toBe('')
  })
})
