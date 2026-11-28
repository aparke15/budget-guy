/**
 * Asks the browser not to evict this origin's storage under pressure.
 * Matters most on iOS Safari, which can clear site data after a period of
 * disuse; an installed (home-screen) app is usually granted persistence.
 */
export async function requestPersistentStorage(): Promise<boolean> {
  if (typeof navigator === "undefined" || !navigator.storage?.persist) {
    return false;
  }

  try {
    if (await navigator.storage.persisted()) {
      return true;
    }

    return await navigator.storage.persist();
  } catch {
    return false;
  }
}
