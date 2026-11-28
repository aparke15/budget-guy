import type { PersistedState } from "../types";
import type {
  LocalSnapshotInfo,
  RemoteSnapshotMetadata,
  SnapshotMetadata,
  SyncComparison,
} from "./sync-types";

const LOCAL_SYNC_METADATA_KEY = "budget-mvp-sync-metadata";
const LOCAL_DEVICE_ID_KEY = "budget-mvp-device-id";
// The snapshot as of the last successful sync: the common ancestor that lets
// a later sync tell which side changed, added, or deleted each record.
const LOCAL_SYNC_BASE_KEY = "budget-mvp-sync-base";
const EMPTY_SNAPSHOT_UPDATED_AT = "1970-01-01T00:00:00.000Z";

type StoredLocalSnapshotInfo = LocalSnapshotInfo;

function getStorage(): Storage | null {
  if (typeof globalThis === "undefined") {
    return null;
  }

  const storage = globalThis.localStorage;

  if (
    !storage ||
    typeof storage.getItem !== "function" ||
    typeof storage.setItem !== "function"
  ) {
    return null;
  }

  return storage;
}

function readStoredLocalSnapshotInfo(): StoredLocalSnapshotInfo | null {
  const storage = getStorage();

  if (!storage) {
    return null;
  }

  const raw = storage.getItem(LOCAL_SYNC_METADATA_KEY);

  if (!raw) {
    return null;
  }

  try {
    const parsed = JSON.parse(raw) as StoredLocalSnapshotInfo;

    if (
      typeof parsed.snapshotHash !== "string" ||
      typeof parsed.updatedAt !== "string" ||
      typeof parsed.deviceId !== "string" ||
      typeof parsed.schemaVersion !== "number"
    ) {
      return null;
    }

    return parsed;
  } catch {
    return null;
  }
}

function writeStoredLocalSnapshotInfo(snapshotInfo: StoredLocalSnapshotInfo): void {
  const storage = getStorage();

  if (!storage) {
    return;
  }

  storage.setItem(LOCAL_SYNC_METADATA_KEY, JSON.stringify(snapshotInfo));
}

function buildFallbackDeviceId(): string {
  return `device-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function createDeviceId(): string {
  return buildFallbackDeviceId();
}

function getLatestEntityUpdatedAt(snapshot: PersistedState): string {
  const timestamps = [
    ...snapshot.accounts.map((account) => account.updatedAt),
    ...snapshot.categories.map((category) => category.updatedAt),
    ...snapshot.transactions.map((transaction) => transaction.updatedAt),
    ...snapshot.budgets.map((budget) => budget.updatedAt),
    ...snapshot.recurringRules.map((rule) => rule.updatedAt),
  ].filter((value): value is string => Boolean(value));

  if (timestamps.length === 0) {
    return EMPTY_SNAPSHOT_UPDATED_AT;
  }

  return timestamps.reduce((latest, current) =>
    current.localeCompare(latest) > 0 ? current : latest
  );
}

export function getOrCreateLocalDeviceId(): string {
  const storage = getStorage();

  if (!storage) {
    return createDeviceId();
  }

  const existing = storage.getItem(LOCAL_DEVICE_ID_KEY);

  if (existing) {
    return existing;
  }

  const next = createDeviceId();
  storage.setItem(LOCAL_DEVICE_ID_KEY, next);
  return next;
}

const LEGACY_SNAPSHOT_HASH_PREFIX = "fnv1a-";
const SNAPSHOT_HASH_PREFIX = "fnv1a-c1-";

function fnv1a(raw: string): string {
  let hash = 2166136261;

  for (let index = 0; index < raw.length; index += 1) {
    hash ^= raw.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }

  return (hash >>> 0).toString(16).padStart(8, "0");
}

// Serializes with object keys sorted so the hash does not depend on the order
// properties were assigned in (factories, spreads, and zod parsing all differ).
export function stableStringify(value: unknown): string {
  return JSON.stringify(value, (_key, current: unknown) => {
    if (current && typeof current === "object" && !Array.isArray(current)) {
      return Object.fromEntries(
        Object.keys(current)
          .sort()
          .map((key) => [key, (current as Record<string, unknown>)[key]])
      );
    }

    return current;
  });
}

export function buildSnapshotHash(snapshot: PersistedState): string {
  return `${SNAPSHOT_HASH_PREFIX}${fnv1a(stableStringify(snapshot))}`;
}

/**
 * The pre-canonical hash (key-order sensitive). Only used to recognize hashes
 * written by older builds, so upgrading does not look like a sync conflict.
 */
export function buildLegacySnapshotHash(snapshot: PersistedState): string {
  return `${LEGACY_SNAPSHOT_HASH_PREFIX}${fnv1a(JSON.stringify(snapshot))}`;
}

function isLegacySnapshotHash(hash: string): boolean {
  return (
    hash.startsWith(LEGACY_SNAPSHOT_HASH_PREFIX) && !hash.startsWith(SNAPSHOT_HASH_PREFIX)
  );
}

export function buildSnapshotMetadata(
  snapshot: PersistedState,
  options: {
    deviceId?: string;
    updatedAt?: string;
  } = {}
): SnapshotMetadata {
  return {
    schemaVersion: snapshot.version,
    snapshotHash: buildSnapshotHash(snapshot),
    deviceId: options.deviceId ?? getOrCreateLocalDeviceId(),
    updatedAt: options.updatedAt ?? getLatestEntityUpdatedAt(snapshot),
  };
}

function isSameStoredSnapshot(
  stored: StoredLocalSnapshotInfo | null,
  next: SnapshotMetadata
): boolean {
  return Boolean(
    stored &&
      stored.snapshotHash === next.snapshotHash &&
      stored.schemaVersion === next.schemaVersion &&
      stored.deviceId === next.deviceId
  );
}

function toStoredLocalSnapshotInfo(info: LocalSnapshotInfo): StoredLocalSnapshotInfo {
  const stored = { ...info };
  delete stored.legacySnapshotHash;
  return stored;
}

export function getLocalSnapshotInfo(snapshot: PersistedState): LocalSnapshotInfo {
  const deviceId = getOrCreateLocalDeviceId();
  const stored = readStoredLocalSnapshotInfo();
  const next = buildSnapshotMetadata(snapshot, { deviceId });
  const legacySnapshotHash = buildLegacySnapshotHash(snapshot);

  if (stored && isSameStoredSnapshot(stored, next)) {
    return {
      ...next,
      legacySnapshotHash,
      updatedAt: stored.updatedAt,
      lastSyncedHash: stored.lastSyncedHash,
      lastSyncedAt: stored.lastSyncedAt,
      lastSyncedDeviceId: stored.lastSyncedDeviceId,
    };
  }

  return {
    ...next,
    legacySnapshotHash,
    lastSyncedHash: stored?.lastSyncedHash,
    lastSyncedAt: stored?.lastSyncedAt,
    lastSyncedDeviceId: stored?.lastSyncedDeviceId,
  };
}

export function ensureLocalSnapshotInfo(snapshot: PersistedState): LocalSnapshotInfo {
  const snapshotInfo = getLocalSnapshotInfo(snapshot);
  const stored = readStoredLocalSnapshotInfo();
  const nextStored = toStoredLocalSnapshotInfo(snapshotInfo);

  if (JSON.stringify(stored) !== JSON.stringify(nextStored)) {
    writeStoredLocalSnapshotInfo(nextStored);
  }

  return snapshotInfo;
}

/**
 * Records that the local snapshot was saved. The change timestamp only moves
 * when the data actually changed, so opening the app or no-op saves do not
 * make this device look newer than it is.
 */
export function updateLocalSnapshotInfo(
  snapshot: PersistedState,
  updatedAt = new Date().toISOString()
): LocalSnapshotInfo {
  const deviceId = getOrCreateLocalDeviceId();
  const stored = readStoredLocalSnapshotInfo();
  const metadata = buildSnapshotMetadata(snapshot, { deviceId, updatedAt });

  if (stored && isSameStoredSnapshot(stored, metadata)) {
    return stored;
  }

  const next: LocalSnapshotInfo = {
    ...metadata,
    lastSyncedHash: stored?.lastSyncedHash,
    lastSyncedAt: stored?.lastSyncedAt,
    lastSyncedDeviceId: stored?.lastSyncedDeviceId,
  };

  writeStoredLocalSnapshotInfo(next);
  return next;
}

export function markLocalSnapshotSynced(
  snapshot: PersistedState,
  remote: Pick<RemoteSnapshotMetadata, "snapshotHash" | "updatedAt" | "deviceId">
): LocalSnapshotInfo {
  const current = getLocalSnapshotInfo(snapshot);
  const next: LocalSnapshotInfo = {
    ...current,
    lastSyncedHash: remote.snapshotHash,
    lastSyncedAt: remote.updatedAt,
    lastSyncedDeviceId: remote.deviceId,
  };

  writeStoredLocalSnapshotInfo(toStoredLocalSnapshotInfo(next));
  writeSyncBase({ syncedHash: remote.snapshotHash, snapshot });
  return next;
}

type StoredSyncBase = {
  syncedHash: string;
  snapshot: PersistedState;
};

function writeSyncBase(base: StoredSyncBase): void {
  const storage = getStorage();

  if (!storage) {
    return;
  }

  try {
    storage.setItem(LOCAL_SYNC_BASE_KEY, JSON.stringify(base));
  } catch {
    // Out of space: without a base, a later diverged sync falls back to
    // asking the user to choose push or pull, which is safe.
    storage.removeItem(LOCAL_SYNC_BASE_KEY);
  }
}

/**
 * The snapshot this device and the cloud last agreed on, or null if it is
 * missing or belongs to a different sync than `lastSyncedHash`.
 */
export function loadSyncBase(lastSyncedHash: string | undefined): PersistedState | null {
  const storage = getStorage();

  if (!storage || !lastSyncedHash) {
    return null;
  }

  try {
    const raw = storage.getItem(LOCAL_SYNC_BASE_KEY);
    const parsed = raw ? (JSON.parse(raw) as Partial<StoredSyncBase>) : null;

    if (parsed?.syncedHash !== lastSyncedHash || !parsed.snapshot) {
      return null;
    }

    return parsed.snapshot;
  } catch {
    return null;
  }
}

function localSnapshotMatches(local: LocalSnapshotInfo, hash: string): boolean {
  if (hash === local.snapshotHash) {
    return true;
  }

  return Boolean(
    isLegacySnapshotHash(hash) &&
      local.legacySnapshotHash &&
      hash === local.legacySnapshotHash
  );
}

/**
 * Decides what sync can safely do, using hashes only. Timestamps are not
 * trusted: device clocks differ and a fresh device (seed data, empty state)
 * always looks "newer" than a cloud copy that has real data in it.
 */
export function compareSnapshotMetadata(
  local: LocalSnapshotInfo,
  remote: RemoteSnapshotMetadata | null
): SyncComparison {
  if (!remote) {
    return { kind: "no-remote-snapshot", local, remote: null };
  }

  if (
    localSnapshotMatches(local, remote.snapshotHash) &&
    local.schemaVersion === remote.schemaVersion
  ) {
    return { kind: "identical", local, remote };
  }

  if (!local.lastSyncedHash) {
    return { kind: "first-sync", local, remote };
  }

  if (local.lastSyncedHash === remote.snapshotHash) {
    return { kind: "local-only", local, remote };
  }

  if (localSnapshotMatches(local, local.lastSyncedHash)) {
    return { kind: "no-local-changes", local, remote };
  }

  return { kind: "diverged", local, remote };
}

export function getSyncComparisonSummary(comparison: SyncComparison): string {
  switch (comparison.kind) {
    case "no-remote-snapshot":
      return "no cloud snapshot exists yet";
    case "no-local-changes":
      return "cloud changed since this device last synced";
    case "local-only":
      return "this device has newer local changes";
    case "first-sync":
      return "this device has not synced yet. pull to use the cloud copy, or push to replace it";
    case "identical":
      return "local and cloud snapshots match";
    case "diverged":
      return "local and cloud snapshots diverged";
  }
}
