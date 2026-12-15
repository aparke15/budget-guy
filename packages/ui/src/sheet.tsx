import { useEffect, useId, useRef, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

/** What Tab can reach inside a sheet, in order. */
const controlsIn = (panel: HTMLElement): HTMLElement[] =>
  [...panel.querySelectorAll<HTMLElement>('a[href], button, input, select, textarea, [tabindex]')].filter(
    (el) => el.tabIndex >= 0 && !el.matches(':disabled, [type="hidden"]') && isShown(el),
  )

// Safari has had checkVisibility since 17.4. Without it, count everything as shown.
const isShown = (el: Partial<Pick<HTMLElement, 'checkVisibility'>>): boolean => el.checkVisibility?.() ?? true

interface OpenSheet {
  panel: HTMLElement
  close: () => void
}

/*
 * Every open sheet, the top one last. They share one scroll lock and one key listener. With a lock
 * each, closing two at once would put back the lock the second one found when it opened. And a
 * listener on the sheet itself would miss Escape once focus has dropped to the page, which happens
 * when the focused button disables itself.
 */
const openSheets: OpenSheet[] = []
let pageOverflow = ''

function add(sheet: OpenSheet) {
  if (openSheets.length === 0) {
    pageOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    document.addEventListener('keydown', handleKeyDown)
  }
  openSheets.push(sheet)
}

function remove(sheet: OpenSheet) {
  openSheets.splice(openSheets.indexOf(sheet), 1)
  if (openSheets.length > 0) return
  document.body.style.overflow = pageOverflow
  document.removeEventListener('keydown', handleKeyDown)
}

function handleKeyDown(event: KeyboardEvent) {
  const top = openSheets.at(-1)
  if (!top) return
  if (event.key === 'Escape') {
    top.close()
    return
  }
  if (event.key !== 'Tab') return

  const controls = controlsIn(top.panel)
  const first = controls[0]
  const last = controls.at(-1)
  if (!first || !last) return

  // The panel itself has focus after a tap on its text.
  const active = document.activeElement
  const outside = !top.panel.contains(active)
  if (event.shiftKey ? active === first || active === top.panel || outside : active === last || outside) {
    event.preventDefault()
    ;(event.shiftKey ? last : first).focus()
  }
}

/**
 * Bottom sheet dialog. Mount it only while open. Closes on Escape or a tap on the backdrop, keeps
 * focus inside while open, and returns focus afterwards. Focus starts on the element marked
 * `data-autofocus`, or on the first control. A sheet can open another, which is then the one that
 * Escape closes.
 *
 * Rendered on the body, not where it's used: an ancestor with a backdrop filter would otherwise
 * trap the fixed overlay inside itself.
 */
export function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const titleId = useId()
  const panelRef = useRef<HTMLDivElement | null>(null)
  const onCloseRef = useRef(onClose)
  useEffect(() => {
    onCloseRef.current = onClose
  })

  useEffect(() => {
    const panel = panelRef.current
    if (!panel) return
    const previouslyFocused = document.activeElement as HTMLElement | null
    const target = panel.querySelector<HTMLElement>('[data-autofocus]') ?? controlsIn(panel)[0]
    target?.focus()

    const sheet = { panel, close: () => onCloseRef.current() }
    add(sheet)
    return () => {
      remove(sheet)
      previouslyFocused?.focus?.()
    }
  }, [])

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center">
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
