import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createSeedState } from "../seed/seed-data";
import { LATEST_PERSISTED_STATE_VERSION, type PersistedState } from "../types";
import {
  buildSnapshotHash,
  compareSnapshotMetadata,
  getLocalSnapshotInfo,
  getSyncComparisonSummary,
  markLocalSnapshotSynced,
  updateLocalSnapshotInfo,
} from "./sync";
import type {
  LocalSnapshotInfo,
  RemoteSnapshotMetadata,
} from "./sync-types";

function createLocalSnapshotInfo(
  overrides: Partial<LocalSnapshotInfo> = {}
): LocalSnapshotInfo {
  return {
    schemaVersion: 3,
    updatedAt: "2026-04-21T10:00:00.000Z",
    deviceId: "device-local",
    snapshotHash: "hash-local",
    ...overrides,
  };
}

function createRemoteSnapshotMetadata(
  overrides: Partial<RemoteSnapshotMetadata> = {}
): RemoteSnapshotMetadata {
  return {
    userId: "user-1",
    schemaVersion: 3,
    updatedAt: "2026-04-21T09:00:00.000Z",
    deviceId: "device-remote",
    snapshotHash: "hash-remote",
    ...overrides,
  };
}

describe("snapshot sync comparison", () => {
  it("detects when no remote snapshot exists", () => {
    expect(compareSnapshotMetadata(createLocalSnapshotInfo(), null).kind).toBe(
      "no-remote-snapshot"
    );
  });

  it("detects identical snapshots by hash and schema version", () => {
    expect(
      compareSnapshotMetadata(
        createLocalSnapshotInfo({ snapshotHash: "hash-1" }),
        createRemoteSnapshotMetadata({ snapshotHash: "hash-1", deviceId: "device-local" })
      ).kind
    ).toBe("identical");
  });

  it("detects local-only changes when the remote still matches the last synced hash", () => {
    expect(
      compareSnapshotMetadata(
        createLocalSnapshotInfo({
          snapshotHash: "hash-new-local",
          lastSyncedHash: "hash-remote",
        }),
        createRemoteSnapshotMetadata({ snapshotHash: "hash-remote" })
      ).kind
    ).toBe("local-only");
  });

  it("detects no local changes when the current local hash is still the last synced hash", () => {
    expect(
      compareSnapshotMetadata(
        createLocalSnapshotInfo({
          snapshotHash: "hash-local",
          lastSyncedHash: "hash-local",
        }),
        createRemoteSnapshotMetadata({ snapshotHash: "hash-cloud-newer" })
      ).kind
    ).toBe("no-local-changes");
  });

  it("treats a never-synced device as first-sync even when its timestamp is newer", () => {
    expect(
      compareSnapshotMetadata(
        createLocalSnapshotInfo({ updatedAt: "2026-04-22T09:00:00.000Z" }),
        createRemoteSnapshotMetadata({ updatedAt: "2026-04-21T12:00:00.000Z" })
      ).kind
    ).toBe("first-sync");
  });

  it("treats a never-synced device as first-sync when the cloud timestamp is newer", () => {
    expect(
      compareSnapshotMetadata(
        createLocalSnapshotInfo({ updatedAt: "2026-04-21T09:00:00.000Z" }),
        createRemoteSnapshotMetadata({ updatedAt: "2026-04-21T12:00:00.000Z" })
      ).kind
    ).toBe("first-sync");
  });

  it("matches cloud hashes written in the legacy format", () => {
    expect(
      compareSnapshotMetadata(
        createLocalSnapshotInfo({
          snapshotHash: "fnv1a-c1-new",
          legacySnapshotHash: "fnv1a-old",
          lastSyncedHash: "fnv1a-old",
        }),
        createRemoteSnapshotMetadata({ snapshotHash: "fnv1a-old" })
      ).kind
    ).toBe("identical");
  });

  it("recognizes unchanged local data against a legacy last-synced hash", () => {
    expect(
      compareSnapshotMetadata(
        createLocalSnapshotInfo({
          snapshotHash: "fnv1a-c1-new",
          legacySnapshotHash: "fnv1a-old",
          lastSyncedHash: "fnv1a-old",
        }),
        createRemoteSnapshotMetadata({ snapshotHash: "fnv1a-c1-from-other-device" })
      ).kind
    ).toBe("no-local-changes");
  });

  it("detects diverged snapshots when both sides moved away from the last sync hash", () => {
    const comparison = compareSnapshotMetadata(
      createLocalSnapshotInfo({
        snapshotHash: "hash-local-new",
        lastSyncedHash: "hash-old",
      }),
      createRemoteSnapshotMetadata({ snapshotHash: "hash-remote-new" })
    );

    expect(comparison.kind).toBe("diverged");
    expect(getSyncComparisonSummary(comparison)).toBe(
      "local and cloud snapshots diverged"
    );
  });
});

function createMemoryStorage(): Storage {
  const values = new Map<string, string>();

  return {
    get length() {
      return values.size;
    },
    clear: () => values.clear(),
    getItem: (key) => values.get(key) ?? null,
    key: (index) => [...values.keys()][index] ?? null,
    removeItem: (key) => {
      values.delete(key);
    },
    setItem: (key, value) => {
      values.set(key, value);
    },
  };
}

function createSnapshot(overrides: Partial<PersistedState> = {}): PersistedState {
  return {
    version: LATEST_PERSISTED_STATE_VERSION,
    accounts: [],
    categories: [],
    transactions: [],
    budgets: [],
    recurringRules: [],
    ...overrides,
  };
}

describe("local snapshot info", () => {
  beforeEach(() => {
    vi.stubGlobal("localStorage", createMemoryStorage());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("does not let a fresh device with seed data auto-push over the cloud", () => {
    const seed = createSeedState();
    updateLocalSnapshotInfo(seed);

    const comparison = compareSnapshotMetadata(getLocalSnapshotInfo(seed), {
      userId: "user-1",
      schemaVersion: LATEST_PERSISTED_STATE_VERSION,
      updatedAt: "2020-01-01T00:00:00.000Z",
      deviceId: "device-pc",
      snapshotHash: "fnv1a-c1-real-data",
    });

    expect(comparison.kind).toBe("first-sync");
  });

  it("keeps the change timestamp when the saved data did not change", () => {
    const snapshot = createSnapshot();

    updateLocalSnapshotInfo(snapshot, "2026-04-21T10:00:00.000Z");
    updateLocalSnapshotInfo(snapshot, "2026-04-25T10:00:00.000Z");

    expect(getLocalSnapshotInfo(snapshot).updatedAt).toBe("2026-04-21T10:00:00.000Z");
  });

  it("moves the change timestamp and keeps sync history when data changes", () => {
    const before = createSnapshot();
    updateLocalSnapshotInfo(before, "2026-04-21T10:00:00.000Z");
    markLocalSnapshotSynced(before, {
      snapshotHash: buildSnapshotHash(before),
      updatedAt: "2026-04-21T10:00:00.000Z",
      deviceId: "device-a",
    });

    const after = createSnapshot({
      accounts: [
        {
          id: "acct-1",
          name: "checking",
          type: "checking",
          createdAt: "2026-04-22T00:00:00.000Z",
          updatedAt: "2026-04-22T00:00:00.000Z",
        },
      ],
    });
    const info = updateLocalSnapshotInfo(after, "2026-04-22T10:00:00.000Z");

    expect(info.updatedAt).toBe("2026-04-22T10:00:00.000Z");
    expect(info.lastSyncedHash).toBe(buildSnapshotHash(before));
  });

  it("does not persist the legacy hash", () => {
    const snapshot = createSnapshot();
    const info = markLocalSnapshotSynced(snapshot, {
      snapshotHash: buildSnapshotHash(snapshot),
      updatedAt: "2026-04-21T10:00:00.000Z",
      deviceId: "device-a",
    });

    expect(info.legacySnapshotHash).toBeDefined();
    expect(localStorage.getItem("budget-mvp-sync-metadata")).not.toContain(
      "legacySnapshotHash"
    );
  });
});

describe("snapshot hash", () => {
  it("does not depend on object key order", () => {
    const account = {
      id: "acct-1",
      name: "checking",
      type: "checking" as const,
      createdAt: "2026-04-01T00:00:00.000Z",
      updatedAt: "2026-04-01T00:00:00.000Z",
    };
    const reordered = {
      updatedAt: account.updatedAt,
      createdAt: account.createdAt,
      type: account.type,
      name: account.name,
      id: account.id,
    };

    expect(buildSnapshotHash(createSnapshot({ accounts: [account] }))).toBe(
      buildSnapshotHash(createSnapshot({ accounts: [reordered] }))
    );
  });

  it("changes when data changes", () => {
    expect(buildSnapshotHash(createSnapshot())).not.toBe(
      buildSnapshotHash(
        createSnapshot({
          budgets: [
            {
              id: "budget-1",
              month: "2026-04",
              categoryId: "cat-1",
              plannedCents: 100,
              createdAt: "2026-04-01T00:00:00.000Z",
              updatedAt: "2026-04-01T00:00:00.000Z",
            },
          ],
        })
      )
    );
  });
});
