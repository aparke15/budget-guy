import { create } from "zustand";

import { SEED_TIMESTAMP } from "../seed/seed-data";
import type { PersistedState } from "../types";
import { getCurrentSession, subscribeToAuthStateChanges } from "./auth";
import {
  fetchRemoteSnapshot,
  fetchRemoteSnapshotMetadata,
  uploadRemoteSnapshot,
} from "./remote-storage";
import { buildPersistedStateSnapshot } from "./storage-runtime";
import { useAppStore, type StoreResult } from "./store";
import { getSupabaseAvailability } from "./supabase";
import {
  buildSnapshotHash,
  compareSnapshotMetadata,
  getLocalSnapshotInfo,
  loadSyncBase,
  markLocalSnapshotSynced,
} from "./sync";
import { mergeSnapshots } from "./sync-merge";

/**
 * Automatic sync. Runs when the app opens, when it comes back to the
 * foreground or back online, every few minutes while visible, and shortly
 * after each edit. Each run takes the one safe action for the current state:
 * push, pull, or a record-by-record merge when both sides changed.
 */

export type AutoSyncState =
  | "off"
  | "signed-out"
  | "idle"
  | "syncing"
  | "offline"
  | "error"
  | "needs-attention";

export type AutoSyncStatus = {
  state: AutoSyncState;
  message: string;
  lastSyncedAt?: string;
  /** Bumped after every run that wrote sync metadata, so views can re-read it. */
  revision: number;
};

export type SyncOutcome = {
  state: Extract<AutoSyncState, "idle" | "signed-out" | "offline" | "off" | "error" | "needs-attention">;
  message: string;
};

type StepResult = SyncOutcome | { state: "retry" };

const AUTO_SYNC_PREFERENCE_KEY = "budget-mvp-auto-sync";
const MAX_ATTEMPTS = 3;
const EDIT_DEBOUNCE_MS = 2000;
const PERIODIC_SYNC_MS = 5 * 60 * 1000;

export const useSyncStatus = create<AutoSyncStatus>(() => ({
  state: "off",
  message: "",
  revision: 0,
}));

let inFlight: Promise<SyncOutcome> | null = null;
let rerunRequested = false;
let applyingSyncedData = false;

export function isAutoSyncEnabled(): boolean {
  try {
    return globalThis.localStorage?.getItem(AUTO_SYNC_PREFERENCE_KEY) !== "off";
  } catch {
    return true;
  }
}

export function setAutoSyncEnabled(enabled: boolean): void {
  try {
    if (enabled) {
      globalThis.localStorage?.removeItem(AUTO_SYNC_PREFERENCE_KEY);
    } else {
      globalThis.localStorage?.setItem(AUTO_SYNC_PREFERENCE_KEY, "off");
    }
  } catch {
    // Preference just won't persist.
  }

  if (enabled) {
    void syncNow();
  } else {
    useSyncStatus.setState({ state: "off", message: "automatic sync is off" });
  }
}

function getCurrentSnapshot(): PersistedState {
  const state = useAppStore.getState();

  return buildPersistedStateSnapshot({
    accounts: state.accounts,
    categories: state.categories,
    transactions: state.transactions,
    budgets: state.budgets,
    recurringRules: state.recurringRules,
  });
}

function applySyncedData(snapshot: PersistedState): StoreResult {
  applyingSyncedData = true;

  try {
    return useAppStore.getState().replacePersistedState(snapshot);
  } finally {
    applyingSyncedData = false;
  }
}

/** A cloud copy the store rejects is reported, never saved or pushed over. */
function rejectedSyncedData(result: StoreResult & { ok: false }): SyncOutcome {
  return {
    state: "error",
    message: `the cloud copy couldn't be used, so nothing was changed: ${
      result.issues[0]?.message ?? "it failed validation"
    }`,
  };
}

/**
 * True for data a fresh device can safely replace with the cloud copy:
 * nothing at all, or the demo data exactly as it was installed.
 */
export function isDisposableSnapshot(snapshot: PersistedState): boolean {
  return [
    ...snapshot.accounts,
    ...snapshot.categories,
    ...snapshot.transactions,
    ...snapshot.budgets,
    ...snapshot.recurringRules,
  ].every((record) => record.updatedAt === SEED_TIMESTAMP);
}

function isEmptySnapshot(snapshot: PersistedState): boolean {
  return (
    snapshot.accounts.length === 0 &&
    snapshot.categories.length === 0 &&
    snapshot.transactions.length === 0 &&
    snapshot.budgets.length === 0 &&
    snapshot.recurringRules.length === 0
  );
}

function localChangedSince(hash: string): boolean {
  return buildSnapshotHash(getCurrentSnapshot()) !== hash;
}

async function push(
  userId: string,
  snapshot: PersistedState,
  expectedRemoteHash: string | null,
  message: string
): Promise<StepResult> {
  const result = await uploadRemoteSnapshot(userId, snapshot, { expectedRemoteHash });

  if (!result.success) {
    return result.code === "conflict"
      ? { state: "retry" }
      : { state: "error", message: result.error };
  }

  markLocalSnapshotSynced(snapshot, result.data.metadata);
  return { state: "idle", message };
}

async function pull(userId: string, localHash: string): Promise<StepResult> {
  const remote = await fetchRemoteSnapshot(userId);

  if (!remote.success) {
    return { state: "error", message: remote.error };
  }

  if (!remote.data || localChangedSince(localHash)) {
    return { state: "retry" };
  }

  const applied = applySyncedData(remote.data.snapshot);
  if (!applied.ok) {
    return rejectedSyncedData(applied);
  }

  markLocalSnapshotSynced(remote.data.snapshot, remote.data.metadata);
  return { state: "idle", message: "got the latest changes from the cloud" };
}

async function merge(
  userId: string,
  local: PersistedState,
  localHash: string,
  lastSyncedHash: string | undefined
): Promise<StepResult> {
  const base = loadSyncBase(lastSyncedHash);

  if (!base) {
    return {
      state: "needs-attention",
      message:
        "this device and the cloud both changed, and this device has no record of the last sync to combine them. choose push or pull in settings.",
    };
  }

  const remote = await fetchRemoteSnapshot(userId);

  if (!remote.success) {
    return { state: "error", message: remote.error };
  }

  if (!remote.data) {
    return { state: "retry" };
  }

  const merged = mergeSnapshots(base, local, remote.data.snapshot);

  if (!merged.success) {
    return { state: "needs-attention", message: merged.error };
  }

  if (localChangedSince(localHash)) {
    return { state: "retry" };
  }

  const appliedMerge = applySyncedData(merged.data);
  if (!appliedMerge.ok) {
    return rejectedSyncedData(appliedMerge);
  }

  // Upload exactly what the store now holds (it may re-sort records).
  const applied = getCurrentSnapshot();
  const message =
    merged.conflicts > 0
      ? `combined changes from this device and the cloud. ${merged.conflicts} ${
          merged.conflicts === 1 ? "item was" : "items were"
        } changed on both, so the newer edit was kept.`
      : "combined changes from this device and the cloud";

  if (buildSnapshotHash(applied) === remote.data.metadata.snapshotHash) {
    markLocalSnapshotSynced(remote.data.snapshot, remote.data.metadata);
    return { state: "idle", message };
  }

  return push(userId, applied, remote.data.metadata.snapshotHash, message);
}

async function syncOnce(userId: string): Promise<StepResult> {
  const local = getCurrentSnapshot();
  const localHash = buildSnapshotHash(local);
  const localInfo = getLocalSnapshotInfo(local);
  const metadata = await fetchRemoteSnapshotMetadata(userId);

  if (!metadata.success) {
    return { state: "error", message: metadata.error };
  }

  const comparison = compareSnapshotMetadata(localInfo, metadata.data);
  const remote = metadata.data;

  switch (comparison.kind) {
    case "identical":
      if (remote && localInfo.lastSyncedHash !== remote.snapshotHash) {
        markLocalSnapshotSynced(local, remote);
      }

      return { state: "idle", message: "up to date" };
    case "no-remote-snapshot":
      // Never seed a new account with demo data. Once the demo data is edited
      // it counts as the user's own and is uploaded.
      if (isDisposableSnapshot(local) && !isEmptySnapshot(local)) {
        return {
          state: "idle",
          message: "this device only has demo data, so nothing was uploaded",
        };
      }

      return push(userId, local, null, "sent this device's data to the cloud");
    case "local-only":
      return push(
        userId,
        local,
        remote?.snapshotHash ?? null,
        "sent this device's changes to the cloud"
      );
    case "no-local-changes":
      return pull(userId, localHash);
    case "first-sync":
      if (isDisposableSnapshot(local)) {
        return pull(userId, localHash);
      }

      return {
        state: "needs-attention",
        message:
          "this device has data that has never been synced. choose pull to use the cloud copy, or push to replace it.",
      };
    case "diverged":
      return merge(userId, local, localHash, localInfo.lastSyncedHash);
  }
}

async function runSync(): Promise<SyncOutcome> {
  const availability = getSupabaseAvailability();

  if (!availability.available) {
    return { state: "off", message: availability.error };
  }

  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    return { state: "offline", message: "offline. changes will sync when you're back online." };
  }

  const session = await getCurrentSession();

  if (!session.success) {
    return { state: "error", message: session.error };
  }

  if (!session.user) {
    return { state: "signed-out", message: "sign in to sync between devices" };
  }

  useSyncStatus.setState({ state: "syncing", message: "syncing" });

  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
    let step: StepResult;

    try {
      step = await syncOnce(session.user.id);
    } catch (error) {
      step = {
        state: "error",
        message: error instanceof Error ? error.message : "sync failed",
      };
    }

    if (step.state !== "retry") {
      return step;
    }
  }

  return {
    state: "error",
    message: "data kept changing during sync. it will try again shortly.",
  };
}

/**
 * Runs a sync now, or joins the one already running (and queues another run
 * after it, so edits made meanwhile are not missed).
 */
export function syncNow(): Promise<SyncOutcome> {
  if (inFlight) {
    rerunRequested = true;
    return inFlight;
  }

  inFlight = runSync()
    .then((outcome) => {
      useSyncStatus.setState((current) => ({
        state: outcome.state,
        message: outcome.message,
        lastSyncedAt: outcome.state === "idle" ? new Date().toISOString() : current.lastSyncedAt,
        revision: current.revision + 1,
      }));
      return outcome;
    })
    .finally(() => {
      inFlight = null;

      if (rerunRequested) {
        rerunRequested = false;
        void syncNow();
      }
    });

  return inFlight;
}

function requestAutoSync(): void {
  if (isAutoSyncEnabled()) {
    void syncNow();
  }
}

/** Wires up the automatic sync triggers. Returns a cleanup function. */
export function startAutoSync(): () => void {
  if (!getSupabaseAvailability().available) {
    useSyncStatus.setState({ state: "off", message: "cloud sync is not configured" });
    return () => {};
  }

  if (!isAutoSyncEnabled()) {
    useSyncStatus.setState({ state: "off", message: "automatic sync is off" });
  }

  let editTimer: ReturnType<typeof setTimeout> | undefined;

  const unsubscribeAuth = subscribeToAuthStateChanges((event) => {
    if (event === "INITIAL_SESSION" || event === "SIGNED_IN") {
      requestAutoSync();
    } else if (event === "SIGNED_OUT") {
      useSyncStatus.setState({ state: "signed-out", message: "sign in to sync between devices" });
    }
  });

  const unsubscribeStore = useAppStore.subscribe((state, previous) => {
    const dataChanged =
      state.accounts !== previous.accounts ||
      state.categories !== previous.categories ||
      state.transactions !== previous.transactions ||
      state.budgets !== previous.budgets ||
      state.recurringRules !== previous.recurringRules;

    if (!dataChanged || applyingSyncedData) {
      return;
    }

    clearTimeout(editTimer);
    editTimer = setTimeout(requestAutoSync, EDIT_DEBOUNCE_MS);
  });

  const onVisibilityChange = () => {
    if (document.visibilityState === "visible") {
      requestAutoSync();
    }
  };
  const periodic = setInterval(() => {
    if (document.visibilityState === "visible") {
      requestAutoSync();
    }
  }, PERIODIC_SYNC_MS);

  document.addEventListener("visibilitychange", onVisibilityChange);
  window.addEventListener("online", requestAutoSync);

  return () => {
    clearTimeout(editTimer);
    clearInterval(periodic);
    unsubscribeAuth();
    unsubscribeStore();
    document.removeEventListener("visibilitychange", onVisibilityChange);
    window.removeEventListener("online", requestAutoSync);
  };
}
