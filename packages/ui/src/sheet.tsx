import { useEffect, useId, useRef, type KeyboardEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

/**
 * Bottom sheet dialog. Mount it only while open. Closes on Escape or a tap on the backdrop, keeps
 * focus inside while open, and returns focus afterwards. Focus starts on the element marked
 * `data-autofocus`, or on the first control.
 *
 * Rendered on the body, not where it's used: an ancestor with a backdrop filter would otherwise
 * trap the fixed overlay inside itself.
 */
export function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const titleId = useId()
  const panelRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    const previouslyFocused = document.activeElement as HTMLElement | null
    const panel = panelRef.current
    const target =
      panel?.querySelector<HTMLElement>('[data-autofocus]') ?? panel?.querySelector<HTMLElement>(FOCUSABLE)
    target?.focus()

    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'

    return () => {
      document.body.style.overflow = previousOverflow
      previouslyFocused?.focus?.()
    }
  }, [])

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === 'Escape') {
      event.stopPropagation()
      onClose()
      return
    }

    const panel = panelRef.current
    if (event.key !== 'Tab' || !panel) return

    const focusable = [...panel.querySelectorAll<HTMLElement>(FOCUSABLE)]
    const first = focusable[0]
    const last = focusable.at(-1)
    if (!first || !last) return

    // The panel itself has focus after a tap on its text.
    const active = document.activeElement
    if (event.shiftKey && (active === first || active === panel)) {
      event.preventDefault()
      last.focus()
    } else if (!event.shiftKey && active === last) {
      event.preventDefault()
      first.focus()
    }
  }

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center" onKeyDown={handleKeyDown}>
      <div className="absolute inset-0 bg-scrim" aria-hidden="true" data-testid="sheet-backdrop" onClick={onClose} />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        // Focusable, so a tap on its text keeps focus, and the Tab and Escape keys, in the sheet.
        tabIndex={-1}
        className="sheet-panel relative flex w-full max-w-xl flex-col rounded-t-3xl border-t border-line bg-panel text-ink outline-none sm:rounded-3xl sm:border"
      >
        <div className="flex items-center justify-between gap-4 px-4 pt-4 pb-2">
          <h2 id={titleId} className="text-xl font-bold">
            {title}
          </h2>
          <button
            type="button"
            aria-label="close"
            onClick={onClose}
            className="-mr-2 size-11 rounded-full text-lg text-dim active:bg-raised"
          >
            ✕
          </button>
        </div>
        <div className="overflow-y-auto overscroll-contain px-4 pt-2 pb-[calc(1rem+env(safe-area-inset-bottom))]">
          {children}
        </div>
      </div>
    </div>,
    document.body,
  )
}
