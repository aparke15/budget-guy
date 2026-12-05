import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createSeedState } from "../seed/seed-data";
import type { PersistedState, Transaction } from "../types";
import { createEmptyPersistedState } from "./storage";
import { initializeAppStore, useAppStore } from "./store";
import { buildSnapshotHash, markLocalSnapshotSynced } from "./sync";
import { syncNow } from "./sync-engine";
import type { RemoteSnapshotMetadata, RemoteSnapshotRecord } from "./sync-types";

// An in-memory cloud with the same compare-and-swap rule as the real upload.
const cloud: { record: RemoteSnapshotRecord | null; uploads: number } = {
  record: null,
  uploads: 0,
};
const session: { userId: string | null } = { userId: "user-1" };

function buildCloudRecord(snapshot: PersistedState, deviceId: string): RemoteSnapshotRecord {
  return {
    metadata: {
      userId: "user-1",
      schemaVersion: snapshot.version,
      snapshotHash: buildSnapshotHash(snapshot),
      deviceId,
      updatedAt: new Date().toISOString(),
    },
    snapshot: structuredClone(snapshot),
  };
}

vi.mock("./supabase", () => ({
  getSupabaseAvailability: () => ({ available: true, client: {}, config: {} }),
}));

vi.mock("./auth", () => ({
  getCurrentSession: async () => ({
    success: true,
    session: session.userId ? {} : null,
    user: session.userId ? { id: session.userId } : null,
  }),
  subscribeToAuthStateChanges: () => () => {},
}));

vi.mock("./remote-storage", () => ({
  fetchRemoteSnapshotMetadata: async () => ({
    success: true,
    data: cloud.record ? { ...cloud.record.metadata } : null,
  }),
  fetchRemoteSnapshot: async () => ({
    success: true,
    data: cloud.record ? structuredClone(cloud.record) : null,
  }),
  uploadRemoteSnapshot: async (
    _userId: string,
    snapshot: PersistedState,
    options: { expectedRemoteHash: string | null }
  ) => {
    if ((cloud.record?.metadata.snapshotHash ?? null) !== options.expectedRemoteHash) {
      return { success: false, error: "conflict", code: "conflict" };
    }

    cloud.uploads += 1;
    cloud.record = buildCloudRecord(snapshot, "this-device");
    return { success: true, data: structuredClone(cloud.record) };
  },
}));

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

function makeTransaction(id: string): Transaction {
  return {
    id,
    kind: "standard",
    date: "2026-05-01",
    amountCents: -1000,
    accountId: "acct-checking",
    categoryId: "cat-groceries",
    source: "manual",
    createdAt: "2026-05-01T10:00:00.000Z",
    updatedAt: "2026-05-01T10:00:00.000Z",
  };
}

function currentTransactionIds(): string[] {
  return useAppStore.getState().transactions.map((transaction) => transaction.id);
}

function setCloud(snapshot: PersistedState): RemoteSnapshotMetadata {
  cloud.record = buildCloudRecord(snapshot, "other-device");
  return cloud.record.metadata;
}

/** Puts this device in the state right after a successful sync of `snapshot`. */
function startSynced(snapshot: PersistedState): void {
  initializeAppStore(structuredClone(snapshot));
  markLocalSnapshotSynced(snapshot, setCloud(snapshot));
}

describe("automatic sync", () => {
  beforeEach(() => {
    vi.stubGlobal("localStorage", createMemoryStorage());
    cloud.record = null;
    cloud.uploads = 0;
    session.userId = "user-1";
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("pulls the cloud copy onto a new, empty device", async () => {
    initializeAppStore(createEmptyPersistedState());
    setCloud(createSeedState());

    const outcome = await syncNow();

    expect(outcome.state).toBe("idle");
    expect(currentTransactionIds()).toHaveLength(createSeedState().transactions.length);
    expect(cloud.uploads).toBe(0);
  });

  it("refuses a cloud copy that fails validation and keeps local data", async () => {
    initializeAppStore(createEmptyPersistedState());
    const broken = createSeedState();
    broken.categories = broken.categories.filter((category) => category.id !== "cat-rent");
    setCloud(broken);

    const outcome = await syncNow();

    expect(outcome.state).toBe("error");
    expect(outcome.message).toMatch(/couldn't be used/);
    expect(currentTransactionIds()).toEqual([]);
    expect(cloud.uploads).toBe(0);
  });

  it("pushes local changes when the cloud has not changed", async () => {
    startSynced(createSeedState());
    useAppStore.getState().addTransaction(makeTransaction("txn-phone"));

    const outcome = await syncNow();

    expect(outcome.state).toBe("idle");
    expect(cloud.record?.snapshot.transactions.map((transaction) => transaction.id)).toContain(
      "txn-phone"
    );
  });

  it("combines edits made on both devices", async () => {
    const base = createSeedState();
    startSynced(base);
    useAppStore.getState().addTransaction(makeTransaction("txn-phone"));

    const pcCopy = structuredClone(base);
    pcCopy.transactions.push(makeTransaction("txn-pc"));
    setCloud(pcCopy);

    const outcome = await syncNow();

    expect(outcome.state).toBe("idle");
    expect(outcome.message).toContain("combined");
    expect(currentTransactionIds()).toEqual(expect.arrayContaining(["txn-phone", "txn-pc"]));
    expect(cloud.record?.snapshot.transactions.map((transaction) => transaction.id)).toEqual(
      expect.arrayContaining(["txn-phone", "txn-pc"])
    );

    // A second run finds nothing left to do.
    const uploads = cloud.uploads;
    expect((await syncNow()).message).toBe("up to date");
    expect(cloud.uploads).toBe(uploads);
  });

  it("asks the user when both changed and there is no record of the last sync", async () => {
    const base = createSeedState();
    startSynced(base);
    localStorage.removeItem("budget-mvp-sync-base");
    useAppStore.getState().addTransaction(makeTransaction("txn-phone"));
    const pcCopy = structuredClone(base);
    pcCopy.transactions.push(makeTransaction("txn-pc"));
    setCloud(pcCopy);

    const outcome = await syncNow();

    expect(outcome.state).toBe("needs-attention");
    expect(cloud.uploads).toBe(0);
    expect(currentTransactionIds()).not.toContain("txn-pc");
  });

  it("does not overwrite either side when a device with real data first syncs", async () => {
    initializeAppStore(createEmptyPersistedState());
    useAppStore.getState().addAccount({
      id: "acct-phone",
      name: "phone wallet",
      type: "cash",
      createdAt: "2026-05-01T10:00:00.000Z",
      updatedAt: "2026-05-01T10:00:00.000Z",
    });
    setCloud(createSeedState());

    const outcome = await syncNow();

    expect(outcome.state).toBe("needs-attention");
    expect(cloud.uploads).toBe(0);
    expect(useAppStore.getState().accounts.map((account) => account.id)).toEqual([
      "acct-phone",
    ]);
  });

  it("uploads the first copy when the cloud is empty", async () => {
    initializeAppStore(createSeedState());
    useAppStore.getState().addTransaction(makeTransaction("txn-real"));

    const outcome = await syncNow();

    expect(outcome.state).toBe("idle");
    expect(cloud.uploads).toBe(1);
  });

  it("does not upload untouched demo data to a new account", async () => {
    initializeAppStore(createSeedState());

    const outcome = await syncNow();

    expect(outcome.message).toMatch(/only has demo data/);
    expect(cloud.uploads).toBe(0);
  });

  it("does nothing while signed out", async () => {
    session.userId = null;
    initializeAppStore(createSeedState());

    const outcome = await syncNow();

    expect(outcome.state).toBe("signed-out");
    expect(cloud.uploads).toBe(0);
  });
});
