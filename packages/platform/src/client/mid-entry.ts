/** Whether a reload now could lose something: a sheet is open, or a control that takes typing has focus. */
export function isMidEntry(): boolean {
  const active = document.activeElement
  return (
    document.querySelector('[role="dialog"]') !== null ||
    active instanceof HTMLInputElement ||
    active instanceof HTMLTextAreaElement ||
    active instanceof HTMLSelectElement
  )
}
