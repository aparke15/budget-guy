import { useSyncExternalStore } from 'react'

/*
 * The same toasts as the web's (packages/ui/src/toast.ts), kept in step by hand: that package is for
 * web pages, and this one for a phone.
 */

export interface Toast {
  id: number
  message: string
  /** Reverses what the message says was done. */
  undo?: () => void | Promise<void>
  /** A button other than undo, such as "reload". */
  action?: { label: string; run: () => void }
  /** Stays until it's acted on or dismissed. */
  pinned?: boolean
}

export const TOAST_MS = 5000

let current: Toast | null = null
// Passing toasts show over a pinned one, then it comes back.
let pinned: Toast | null = null
let timer: ReturnType<typeof setTimeout> | undefined
let lastId = 0

const listeners = new Set<() => void>()
const changed = () => listeners.forEach((l) => l())

function dismissPassing(): void {
  clearTimeout(timer)
  current = null
  changed()
}

/** Shows a message for a few seconds, with an undo button if there's a way back. */
export function showToast(message: string, undo?: Toast['undo']): void {
  clearTimeout(timer)
  current = { id: ++lastId, message, undo }
  timer = setTimeout(dismissPassing, TOAST_MS)
  changed()
}

/** Shows a message that doesn't time out, with one button and a way to put it off. */
export function pinToast(message: string, action: NonNullable<Toast['action']>): void {
  pinned = { id: ++lastId, message, action, pinned: true }
  changed()
}

/** Closes the toast that's showing. */
export function dismissToast(): void {
  if (current) return dismissPassing()
  pinned = null
  changed()
}

export async function undoToast({ undo }: Toast): Promise<void> {
  dismissPassing()
  try {
    await undo?.()
  } catch {
    showToast("that couldn't be undone.")
  }
}

/** The toast to show now, if any. */
export function useToast(): Toast | null {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    () => current ?? pinned,
  )
}
