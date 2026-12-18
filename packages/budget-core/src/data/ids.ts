let lastTime = 0

/**
 * An id for a new record or command: a UUIDv7. Ids made on one device sort in the order they were
 * made, even within a millisecond or after the clock is set back. The register relies on that for
 * transactions on the same day.
 */
export function newId(): string {
  lastTime = Math.max(Date.now(), lastTime + 1)
  const time = lastTime.toString(16).padStart(12, '0')
  return `${time.slice(0, 8)}-${time.slice(8)}-7${crypto.randomUUID().slice(15)}`
}
