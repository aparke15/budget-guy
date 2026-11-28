import type { SupabaseClient } from "@supabase/supabase-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  parseRemoteSnapshotMetadataRow,
  parseRemoteSnapshotRow,
  uploadRemoteSnapshot,
} from "./remote-storage";
import { LATEST_PERSISTED_STATE_VERSION, type PersistedState } from "../types";

const LEGACY_REMOTE_SNAPSHOT = {
  accounts: [
    {
      id: "acct-1",
      name: "checking",
      type: "checking" as const,
      createdAt: "2026-04-01T00:00:00.000Z",
      updatedAt: "2026-04-01T00:00:00.000Z",
    },
  ],
  categories: [
    {
      id: "cat-rent",
      name: "rent",
      kind: "expense" as const,
      createdAt: "2026-04-01T00:00:00.000Z",
      updatedAt: "2026-04-01T00:00:00.000Z",
    },
  ],
  transactions: [
    {
      id: "txn-1",
      date: "2026-04-02",
      amountCents: -120000,
      accountId: "acct-1",
      categoryId: "cat-rent",
      source: "manual" as const,
      createdAt: "2026-04-02T00:00:00.000Z",
      updatedAt: "2026-04-02T00:00:00.000Z",
    },
  ],
  budgets: [],
  recurringRules: [],
};

function createPersistedState(overrides: Partial<PersistedState> = {}): PersistedState {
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

describe("remote snapshot parsing", () => {
  it("parses remote metadata rows", () => {
    expect(
      parseRemoteSnapshotMetadataRow({
        user_id: "user-1",
        schema_version: LATEST_PERSISTED_STATE_VERSION,
        updated_at: "2026-04-21T10:00:00.000Z",
        device_id: "device-a",
        snapshot_hash: "hash-1",
      })
    ).toEqual({
      success: true,
      data: {
        userId: "user-1",
        schemaVersion: LATEST_PERSISTED_STATE_VERSION,
        updatedAt: "2026-04-21T10:00:00.000Z",
        deviceId: "device-a",
        snapshotHash: "hash-1",
      },
    });
  });

  it("routes remote snapshots through the migration-aware parse path", () => {
    expect(
      parseRemoteSnapshotRow({
        user_id: "user-1",
        schema_version: 1,
        updated_at: "2026-04-21T10:00:00.000Z",
        device_id: "device-a",
        snapshot_hash: "hash-legacy",
        snapshot: LEGACY_REMOTE_SNAPSHOT,
      })
    ).toEqual({
      success: true,
      data: {
        metadata: {
          userId: "user-1",
          schemaVersion: 1,
          updatedAt: "2026-04-21T10:00:00.000Z",
          deviceId: "device-a",
          snapshotHash: "hash-legacy",
        },
        snapshot: createPersistedState({
          ...LEGACY_REMOTE_SNAPSHOT,
          transactions: [
            {
              kind: "standard",
              ...LEGACY_REMOTE_SNAPSHOT.transactions[0],
            },
          ],
        }),
      },
    });
  });

  it("rejects invalid remote snapshots before they reach the app", () => {
    expect(
      parseRemoteSnapshotRow({
        user_id: "user-1",
        schema_version: LATEST_PERSISTED_STATE_VERSION,
        updated_at: "2026-04-21T10:00:00.000Z",
        device_id: "device-a",
        snapshot_hash: "hash-bad",
        snapshot: {
          version: LATEST_PERSISTED_STATE_VERSION,
          accounts: [],
        },
      })
    ).toEqual({
      success: false,
      error: "Invalid input: expected array, received undefined",
    });
  });
});

type QueryResult = { data: unknown; error: { code?: string; message: string } | null };

function createFakeClient(result: QueryResult) {
  const calls: Array<[string, ...unknown[]]> = [];
  const builder = {
    insert: (...args: unknown[]) => (calls.push(["insert", ...args]), builder),
    update: (...args: unknown[]) => (calls.push(["update", ...args]), builder),
    upsert: (...args: unknown[]) => (calls.push(["upsert", ...args]), builder),
    eq: (...args: unknown[]) => (calls.push(["eq", ...args]), builder),
    select: (...args: unknown[]) => (calls.push(["select", ...args]), builder),
    single: async () => result,
    maybeSingle: async () => result,
  };
  const client = { from: () => builder } as unknown as SupabaseClient;

  return { client, calls };
}

function createStoredRow(snapshotHash: string) {
  return {
    user_id: "user-1",
    schema_version: LATEST_PERSISTED_STATE_VERSION,
    updated_at: "2026-04-21T10:00:00.000Z",
    device_id: "device-a",
    snapshot_hash: snapshotHash,
    snapshot: createPersistedState(),
  };
}

describe("remote snapshot upload", () => {
  beforeEach(() => {
    const values = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => values.set(key, value),
      removeItem: (key: string) => values.delete(key),
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("only replaces the cloud snapshot it expects", async () => {
    const { client, calls } = createFakeClient({
      data: createStoredRow("fnv1a-c1-new"),
      error: null,
    });

    const result = await uploadRemoteSnapshot(
      "user-1",
      createPersistedState(),
      { expectedRemoteHash: "fnv1a-c1-old" },
      client
    );

    expect(result.success).toBe(true);
    expect(calls.map(([name]) => name)).not.toContain("upsert");
    expect(calls).toContainEqual(["eq", "user_id", "user-1"]);
    expect(calls).toContainEqual(["eq", "snapshot_hash", "fnv1a-c1-old"]);
  });

  it("reports a conflict when the cloud snapshot changed in the meantime", async () => {
    const { client } = createFakeClient({ data: null, error: null });

    const result = await uploadRemoteSnapshot(
      "user-1",
      createPersistedState(),
      { expectedRemoteHash: "fnv1a-c1-old" },
      client
    );

    expect(result).toMatchObject({ success: false, code: "conflict" });
  });

  it("inserts when no cloud snapshot is expected", async () => {
    const { client, calls } = createFakeClient({
      data: createStoredRow("fnv1a-c1-new"),
      error: null,
    });

    const result = await uploadRemoteSnapshot(
      "user-1",
      createPersistedState(),
      { expectedRemoteHash: null },
      client
    );

    expect(result.success).toBe(true);
    expect(calls[0]?.[0]).toBe("insert");
  });

  it("reports a conflict when another device created the cloud snapshot first", async () => {
    const { client } = createFakeClient({
      data: null,
      error: { code: "23505", message: "duplicate key value violates unique constraint" },
    });

    const result = await uploadRemoteSnapshot(
      "user-1",
      createPersistedState(),
      { expectedRemoteHash: null },
      client
    );

    expect(result).toMatchObject({ success: false, code: "conflict" });
  });
});
