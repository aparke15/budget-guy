import { Link } from "react-router-dom";

import { useSyncStatus } from "../sync-engine";

/** Small header status: only shown while syncing or when sync needs a look. */
export function SyncIndicator() {
  const state = useSyncStatus((status) => status.state);

  if (state === "syncing") {
    return (
      <span className="sync-indicator" role="status">
        syncing…
      </span>
    );
  }

  if (state === "offline") {
    return <span className="sync-indicator">offline</span>;
  }

  if (state === "needs-attention" || state === "error") {
    return (
      <Link to="/settings" className="sync-indicator sync-indicator--alert">
        {state === "error" ? "sync failed" : "sync needs you"}
      </Link>
    );
  }

  return null;
}
