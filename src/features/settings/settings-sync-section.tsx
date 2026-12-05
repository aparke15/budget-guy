import { useEffect, useEffectEvent, useMemo, useState } from "react";

import {
  getCurrentSession,
  sendMagicLinkSignIn,
  signOut,
  subscribeToAuthStateChanges,
  verifyEmailOtp,
} from "../../app/auth";
import {
  fetchRemoteSnapshot,
  fetchRemoteSnapshotMetadata,
  uploadRemoteSnapshot,
} from "../../app/remote-storage";
import type { StoreResult } from "../../app/store";
import { firstIssueMessage } from "../../app/store-issues";
import { downloadPersistedStateBackup } from "../../app/storage";
import {
  compareSnapshotMetadata,
  getLocalSnapshotInfo,
  getSyncComparisonSummary,
  markLocalSnapshotSynced,
} from "../../app/sync";
import { getSupabaseAvailability } from "../../app/supabase";
import {
  isAutoSyncEnabled,
  setAutoSyncEnabled,
  syncNow,
  useSyncStatus,
  type AutoSyncState,
} from "../../app/sync-engine";
import type { RemoteSnapshotMetadata, SyncComparison } from "../../app/sync-types";
import type { PersistedState } from "../../types";

type SettingsSyncSectionProps = {
  snapshot: PersistedState;
  replacePersistedState: (state: PersistedState) => StoreResult;
};

function formatTimestamp(value?: string): string {
  if (!value) {
    return "not synced yet";
  }

  return new Date(value).toLocaleString();
}

// Kinds where pushing would replace cloud data this device has not seen.
const PUSH_OVERWRITES_CLOUD: SyncComparison["kind"][] = [
  "first-sync",
  "no-local-changes",
  "diverged",
];

// Kinds where pulling would replace local data the cloud does not have.
const PULL_OVERWRITES_LOCAL: SyncComparison["kind"][] = [
  "first-sync",
  "local-only",
  "diverged",
];

const AUTO_SYNC_LABELS: Record<AutoSyncState, string> = {
  off: "off",
  "signed-out": "waiting for sign-in",
  idle: "on",
  syncing: "syncing",
  offline: "offline",
  error: "will retry",
  "needs-attention": "needs your choice",
};

function canBackupBeforePull(comparison: SyncComparison | null): boolean {
  return Boolean(
    comparison?.remote &&
      ["first-sync", "no-local-changes", "diverged"].includes(comparison.kind)
  );
}

export function SettingsSyncSection({
  snapshot,
  replacePersistedState,
}: SettingsSyncSectionProps) {
  const availability = getSupabaseAvailability();
  const [email, setEmail] = useState("");
  const [authEmail, setAuthEmail] = useState<string | null>(null);
  const [userId, setUserId] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState("");
  const [errorMessage, setErrorMessage] = useState("");
  // null until the cloud has been checked; `metadata: null` means no cloud snapshot.
  const [remoteState, setRemoteState] = useState<{
    metadata: RemoteSnapshotMetadata | null;
  } | null>(null);
  // Bumped after sync metadata is written, so derived local info re-reads it.
  const [syncMetadataVersion, setSyncMetadataVersion] = useState(0);
  const [isLoadingSession, setIsLoadingSession] = useState(true);
  const [isSendingLink, setIsSendingLink] = useState(false);
  // Email the sign-in code was sent to; null until a code has been requested.
  const [codeSentTo, setCodeSentTo] = useState<string | null>(null);
  const [otpCode, setOtpCode] = useState("");
  const [isVerifyingCode, setIsVerifyingCode] = useState(false);
  const [isSigningOut, setIsSigningOut] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [isPushing, setIsPushing] = useState(false);
  const [isPulling, setIsPulling] = useState(false);
  const [isBackingUp, setIsBackingUp] = useState(false);
  const [isSyncing, setIsSyncing] = useState(false);
  const [autoSyncEnabled, setAutoSyncEnabledState] = useState(isAutoSyncEnabled);
  const syncStatus = useSyncStatus();
  const localSnapshotInfo = useMemo(
    () => getLocalSnapshotInfo(snapshot),
    // syncMetadataVersion / syncStatus.revision: lastSynced* fields live
    // outside the snapshot and are rewritten by manual and automatic syncs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [snapshot, syncMetadataVersion, syncStatus.revision]
  );
  const remoteComparison = useMemo(
    () =>
      remoteState ? compareSnapshotMetadata(localSnapshotInfo, remoteState.metadata) : null,
    [localSnapshotInfo, remoteState]
  );

  async function refreshRemoteState(nextUserId: string): Promise<SyncComparison | null> {
    setIsRefreshing(true);

    const result = await fetchRemoteSnapshotMetadata(nextUserId);
    setIsRefreshing(false);

    if (!result.success) {
      setErrorMessage(result.error);
      setRemoteState(null);
      return null;
    }

    const comparison = compareSnapshotMetadata(localSnapshotInfo, result.data);
    setRemoteState({ metadata: result.data });
    setErrorMessage("");
    return comparison;
  }

  const onSessionUser = useEffectEvent((nextUserId: string | null) => {
    if (nextUserId) {
      void refreshRemoteState(nextUserId);
    } else {
      setRemoteState(null);
    }
  });

  const onAutoSyncFinished = useEffectEvent(() => {
    if (userId) {
      void refreshRemoteState(userId);
    }
  });

  // An automatic sync may have pushed, pulled, or merged: re-read cloud status.
  useEffect(
    () =>
      useSyncStatus.subscribe((current, previous) => {
        if (current.revision !== previous.revision) {
          onAutoSyncFinished();
        }
      }),
    []
  );

  useEffect(() => {
    let isActive = true;

    async function loadSession() {
      const sessionResult = await getCurrentSession();

      if (!isActive) {
        return;
      }

      if (!sessionResult.success) {
        setErrorMessage(sessionResult.error);
        setIsLoadingSession(false);
        return;
      }

      setAuthEmail(sessionResult.user?.email ?? null);
      setUserId(sessionResult.user?.id ?? null);
      setIsLoadingSession(false);

      if (sessionResult.user?.id) {
        onSessionUser(sessionResult.user.id);
      }
    }

    void loadSession();

    const unsubscribe = subscribeToAuthStateChanges((_event, session) => {
      if (!isActive) {
        return;
      }

      setAuthEmail(session?.user.email ?? null);
      setUserId(session?.user.id ?? null);
      setStatusMessage("");
      setErrorMessage("");
      onSessionUser(session?.user.id ?? null);
    });

    return () => {
      isActive = false;
      unsubscribe();
    };
  }, []);

  async function handleSendSignInCode() {
    const nextEmail = email.trim();
    setIsSendingLink(true);
    setStatusMessage("");
    setErrorMessage("");

    const result = await sendMagicLinkSignIn(nextEmail);

    if (result.success) {
      setCodeSentTo(nextEmail);
      setOtpCode("");
      setStatusMessage(`sign-in code sent to ${nextEmail}. enter it below.`);
    } else {
      setErrorMessage(result.error);
    }

    setIsSendingLink(false);
  }

  async function handleVerifyCode() {
    if (!codeSentTo) {
      return;
    }

    setIsVerifyingCode(true);
    setStatusMessage("");
    setErrorMessage("");

    // On success the auth state listener updates the signed-in UI.
    const result = await verifyEmailOtp(codeSentTo, otpCode.trim());

    if (result.success) {
      setCodeSentTo(null);
      setOtpCode("");
    } else {
      setErrorMessage(result.error);
    }

    setIsVerifyingCode(false);
  }

  async function handleSignOut() {
    setIsSigningOut(true);
    setStatusMessage("");
    setErrorMessage("");

    const result = await signOut();

    if (result.success) {
      setStatusMessage("signed out. local-only mode is still active on this device.");
      setRemoteState(null);
    } else {
      setErrorMessage(result.error);
    }

    setIsSigningOut(false);
  }

  function handleBackupBeforePull() {
    setIsBackingUp(true);
    setStatusMessage("");
    setErrorMessage("");

    try {
      downloadPersistedStateBackup(snapshot);
      setStatusMessage("local backup exported. you can pull from cloud when ready.");
    } catch (error) {
      setErrorMessage(
        error instanceof Error ? error.message : "failed to export local backup"
      );
    }

    setIsBackingUp(false);
  }

  /**
   * Pushes local data to the cloud. `knownComparison` must come from a fresh
   * metadata read; without it, the cloud state is re-read first so the
   * overwrite check and the conflict guard never use stale status.
   */
  async function handlePush(knownComparison?: SyncComparison) {
    if (!userId) {
      return;
    }

    setStatusMessage("");
    setErrorMessage("");

    const comparison = knownComparison ?? (await refreshRemoteState(userId));

    if (!comparison) {
      return;
    }

    if (comparison.kind === "identical") {
      setStatusMessage("local and cloud snapshots already match.");
      return;
    }

    if (
      PUSH_OVERWRITES_CLOUD.includes(comparison.kind) &&
      !window.confirm(
        "pushing will overwrite the current cloud snapshot, including changes made on other devices. continue?"
      )
    ) {
      return;
    }

    setIsPushing(true);

    const result = await uploadRemoteSnapshot(userId, snapshot, {
      expectedRemoteHash: comparison.remote?.snapshotHash ?? null,
    });

    setIsPushing(false);

    if (!result.success) {
      if (result.code === "conflict") {
        // Refresh first: a successful refresh clears the error message.
        await refreshRemoteState(userId);
      }

      setErrorMessage(result.error);
      return;
    }

    markLocalSnapshotSynced(snapshot, result.data.metadata);
    setSyncMetadataVersion((current) => current + 1);
    setRemoteState({ metadata: result.data.metadata });
    setStatusMessage("local snapshot pushed to cloud.");
  }

  async function handlePull() {
    if (!userId) {
      return;
    }

    setStatusMessage("");
    setErrorMessage("");

    const result = await fetchRemoteSnapshot(userId);

    if (!result.success) {
      setErrorMessage(result.error);
      return;
    }

    if (!result.data) {
      setErrorMessage("no cloud snapshot exists yet for this account.");
      return;
    }

    const comparison = compareSnapshotMetadata(localSnapshotInfo, result.data.metadata);
    setRemoteState({ metadata: result.data.metadata });

    if (comparison.kind === "identical") {
      setStatusMessage("local and cloud snapshots already match.");
      return;
    }

    if (
      PULL_OVERWRITES_LOCAL.includes(comparison.kind) &&
      !window.confirm(
        "pulling from cloud replaces this device's current local data, including changes not yet pushed. export a backup first if you want a restore point. continue?"
      )
    ) {
      return;
    }

    setIsPulling(true);
    const replaced = replacePersistedState(result.data.snapshot);

    if (!replaced.ok) {
      setIsPulling(false);
      setErrorMessage(
        `the cloud copy couldn't be used, so nothing was changed: ${firstIssueMessage(replaced)}`
      );
      return;
    }

    markLocalSnapshotSynced(result.data.snapshot, result.data.metadata);
    setSyncMetadataVersion((current) => current + 1);
    setStatusMessage("cloud snapshot pulled into local storage.");
    setIsPulling(false);
  }

  async function handleSyncNow() {
    setStatusMessage("");
    setErrorMessage("");
    setIsSyncing(true);

    const outcome = await syncNow();

    setIsSyncing(false);

    if (outcome.state === "idle") {
      setStatusMessage(`${outcome.message}.`);
    } else {
      setErrorMessage(outcome.message);
    }
  }

  function handleAutoSyncToggle(enabled: boolean) {
    setAutoSyncEnabledState(enabled);
    setAutoSyncEnabled(enabled);
  }

  const comparisonSummary = remoteComparison
    ? getSyncComparisonSummary(remoteComparison)
    : "sign in to compare this device with the cloud snapshot";
  const showBackupBeforePull = canBackupBeforePull(remoteComparison);

  return (
    <div className="section-card stack-md">
      <div className="section-header">
        <div className="section-title-group">
          <h2 className="section-title">cloud sync</h2>
          <p className="section-subtitle">
            your data lives on this device. sign in to keep it in sync with your
            other devices automatically.
          </p>
        </div>
      </div>

      {!availability.available ? (
        <p className="message-box message-box--error">{availability.error}</p>
      ) : null}

      <div className="summary-grid summary-grid--wide">
        <div className="summary-card summary-card--info">
          <div className="summary-card__label">local snapshot</div>
          <div className="summary-card__value">{formatTimestamp(localSnapshotInfo.updatedAt)}</div>
        </div>
        <div className="summary-card summary-card--info">
          <div className="summary-card__label">cloud status</div>
          <div className="summary-card__value settings-sync-summary">{comparisonSummary}</div>
        </div>
      </div>

      {!authEmail ? (
        <div className="stack-sm">
          <p className="muted-text">
            everything works without an account. sign in with the same email on
            each device to keep them in sync.
          </p>

          {codeSentTo ? (
            <form
              className="stack-sm"
              onSubmit={(event) => {
                event.preventDefault();
                void handleVerifyCode();
              }}
            >
              <div className="form-grid">
                <label className="field">
                  <span className="field__label">sign-in code</span>
                  <input
                    className="control"
                    type="text"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    pattern="[0-9]*"
                    maxLength={10}
                    value={otpCode}
                    onChange={(event) =>
                      setOtpCode(event.target.value.replace(/\D/g, ""))
                    }
                    placeholder="123456"
                    disabled={isVerifyingCode}
                  />
                </label>
              </div>

              <div className="button-row">
                <button
                  type="submit"
                  className="button button--primary"
                  disabled={isVerifyingCode || otpCode.length < 6}
                >
                  sign in
                </button>
                <button
                  type="button"
                  className="button button--muted"
                  onClick={() => {
                    setCodeSentTo(null);
                    setOtpCode("");
                    setStatusMessage("");
                    setErrorMessage("");
                  }}
                  disabled={isVerifyingCode}
                >
                  use a different email
                </button>
              </div>
            </form>
          ) : (
            <form
              className="stack-sm"
              onSubmit={(event) => {
                event.preventDefault();
                void handleSendSignInCode();
              }}
            >
              <div className="form-grid">
                <label className="field">
                  <span className="field__label">email</span>
                  <input
                    className="control"
                    type="email"
                    autoComplete="email"
                    value={email}
                    onChange={(event) => setEmail(event.target.value)}
                    placeholder="you@example.com"
                    disabled={!availability.available || isSendingLink || isLoadingSession}
                  />
                </label>
              </div>

              <div className="button-row">
                <button
                  type="submit"
                  className="button button--primary"
                  disabled={
                    !availability.available ||
                    isSendingLink ||
                    isLoadingSession ||
                    email.trim().length === 0
                  }
                >
                  email me a sign-in code
                </button>
              </div>
            </form>
          )}
        </div>
      ) : (
        <div className="stack-sm">
          <p className="muted-text">
            signed in as <strong>{authEmail}</strong>. changes sync when the app
            opens, when you come back to it, and a few seconds after each edit.
            edits from both devices are combined; if the same item changed on
            both, the newer edit wins.
          </p>

          <label className="checkbox-field">
            <input
              type="checkbox"
              checked={autoSyncEnabled}
              onChange={(event) => handleAutoSyncToggle(event.target.checked)}
            />
            <span>sync automatically</span>
          </label>

          <p
            className={
              syncStatus.state === "needs-attention" || syncStatus.state === "error"
                ? "message message--error"
                : "muted-text"
            }
            role="status"
          >
            automatic sync: {autoSyncEnabled ? AUTO_SYNC_LABELS[syncStatus.state] : "off"}
            {syncStatus.message && syncStatus.state !== "idle" && syncStatus.state !== "off"
              ? ` — ${syncStatus.message}`
              : ""}
          </p>

          <div className="settings-sync-meta">
            <span>device id: {localSnapshotInfo.deviceId}</span>
            <span>last cloud sync: {formatTimestamp(localSnapshotInfo.lastSyncedAt)}</span>
          </div>

          <div className="button-row">
            <button
              type="button"
              onClick={() => void handleSyncNow()}
              className="button button--primary"
              disabled={isSyncing || isPushing || isPulling || isRefreshing || isBackingUp}
            >
              sync now
            </button>
            <button
              type="button"
              onClick={() => void handlePush()}
              className="button button--secondary"
              disabled={isPushing || isPulling || isRefreshing || isBackingUp}
            >
              push local to cloud
            </button>
            <button
              type="button"
              onClick={() => void handlePull()}
              className="button button--secondary"
              disabled={isPushing || isPulling || isRefreshing || isBackingUp}
            >
              pull cloud to this device
            </button>
            <button
              type="button"
              onClick={() => {
                if (userId) {
                  void refreshRemoteState(userId);
                }
              }}
              className="button button--muted"
              disabled={!userId || isRefreshing || isPushing || isPulling || isBackingUp}
            >
              refresh status
            </button>
            <button
              type="button"
              onClick={() => void handleSignOut()}
              className="button button--muted"
              disabled={isSigningOut}
            >
              sign out
            </button>
          </div>

          {showBackupBeforePull ? (
            <div className="message-box settings-sync-safety-box">
              <p className="muted-text">
                pulling from cloud replaces this device's current local data. export a
                local backup first if you want a restore point before overwriting.
              </p>
              <div className="button-row">
                <button
                  type="button"
                  onClick={handleBackupBeforePull}
                  className="button button--secondary"
                  disabled={isBackingUp || isPulling || isPushing || isRefreshing}
                >
                  backup local before pull
                </button>
              </div>
            </div>
          ) : null}

          <p className="muted-text">
            cloud pulls go through the same migration-aware validation path as backup
            import before they can replace local data.
          </p>
        </div>
      )}

      {errorMessage ? <p className="message message--error">{errorMessage}</p> : null}
      {statusMessage ? <p className="message message--success">{statusMessage}</p> : null}
    </div>
  );
}
