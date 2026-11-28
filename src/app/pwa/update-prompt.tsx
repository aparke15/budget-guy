import { useRegisterSW } from "virtual:pwa-register/react";

// How often an open app checks for a newly deployed version.
const UPDATE_CHECK_INTERVAL_MS = 60 * 60 * 1000;

/**
 * Shows a small banner when a new version is ready. The update is applied only
 * when the user taps reload, so it never interrupts entering a transaction.
 */
export function UpdatePrompt() {
  const {
    needRefresh: [needRefresh, setNeedRefresh],
    updateServiceWorker,
  } = useRegisterSW({
    onRegisteredSW(_swUrl, registration) {
      if (!registration) {
        return;
      }

      setInterval(() => {
        if (navigator.onLine) {
          void registration.update();
        }
      }, UPDATE_CHECK_INTERVAL_MS);
    },
  });

  if (!needRefresh) {
    return null;
  }

  return (
    <div className="update-prompt" role="status">
      <span>a new version is available.</span>
      <div className="update-prompt__actions">
        <button
          type="button"
          className="button button--primary"
          onClick={() => void updateServiceWorker(true)}
        >
          reload
        </button>
        <button
          type="button"
          className="button button--muted"
          onClick={() => setNeedRefresh(false)}
        >
          later
        </button>
      </div>
    </div>
  );
}
