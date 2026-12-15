import { dismissToast, undoToast, useToast } from './toast.ts'

const buttonClass = 'min-h-11 shrink-0 rounded-lg px-3 font-bold underline underline-offset-4 active:bg-pressed'

/**
 * Shows toasts above the bottom nav. Render one, next to the app's screens. They stay behind an open
 * sheet, so they never cover what's being entered.
 */
export function Toaster() {
  const toast = useToast()
  return (
    // Always on the page: screen readers only announce changes inside a region they already know.
    <div
      role="status"
      className="pointer-events-none fixed inset-x-0 bottom-[calc(var(--bottom-nav-height)+env(safe-area-inset-bottom)+0.75rem)] z-40 flex justify-center px-4"
    >
      {toast && (
        <div
          key={toast.id}
          className="pointer-events-auto flex w-full max-w-md items-center gap-1 rounded-2xl border border-line bg-raised py-2 pr-2 pl-4 text-ink shadow-xl"
        >
          <span className="flex-1 py-2">{toast.message}</span>
          {toast.undo && (
            <button type="button" className={buttonClass} onClick={() => void undoToast(toast)}>
              undo
            </button>
          )}
          {toast.action && (
            <button type="button" className={buttonClass} onClick={toast.action.run}>
              {toast.action.label}
            </button>
          )}
          {toast.pinned && (
            <button type="button" aria-label="not now" className="size-11 shrink-0 rounded-lg text-dim" onClick={dismissToast}>
              ✕
            </button>
          )}
        </div>
      )}
    </div>
  )
}
