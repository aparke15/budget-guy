import { beforeEach, expect, it, vi } from "vitest";
import { mirroredStore, type Keeper } from "./mirrored-store.ts";

let removed: Set<string>;
beforeEach(() => void (removed = new Set()));

function keeper(start: Record<string, string> = {}) {
  const kept = new Map(Object.entries(start));
  const fake: Keeper & {
    kept: Map<string, string>;
    broken: boolean;
    reads: number;
  } = {
    kept,
    broken: false,
    reads: 0,
    get(key) {
      fake.reads++;
      if (fake.broken) throw new Error("the keychain is locked");
      return kept.get(key) ?? null;
    },
    set(key, value) {
      if (fake.broken) throw new Error("the keychain is locked");
      kept.set(key, value);
    },
    remove: vi.fn(async (key: string) => void kept.delete(key)),
  };
  return fake;
}

it("reads what was kept, and asks only once", () => {
  const kept = keeper({ session: "ann" });
  const store = mirroredStore(kept, removed);
  expect([
    store.getItem("session"),
    store.getItem("session"),
    store.getItem("other"),
    store.getItem("other"),
  ]).toEqual(["ann", "ann", null, null]);
  expect(kept.reads).toBe(2);
});

it("says what was written or removed at once, and passes it on", async () => {
  const kept = keeper({ session: "ann" });
  const store = mirroredStore(kept, removed);
  store.setItem("session", "ben");
  expect(store.getItem("session")).toBe("ben");
  expect(kept.kept.get("session")).toBe("ben");

  store.removeItem("session");
  expect(store.getItem("session")).toBeNull();
  await vi.waitFor(() => expect(kept.kept.has("session")).toBe(false));
});

it("removes for good even when the keychain never gets to deleting", () => {
  const kept = keeper({ session: "ann" });
  kept.remove = vi.fn(() => Promise.reject(new Error("not now")));
  mirroredStore(kept, removed).removeItem("session");
  // The app starts again, and reads what the keychain has.
  expect(kept.kept.get("session")).toBe("");
  expect(mirroredStore(kept, removed).getItem("session")).toBeNull();
});

it("removes for good even when the keychain takes nothing at all", () => {
  const kept = keeper({ session: "ann" });
  kept.remove = vi.fn(() => Promise.reject(new Error("not now")));
  kept.broken = true;
  mirroredStore(kept, removed).removeItem("session");
  expect(kept.kept.get("session")).toBe("ann");

  // The app starts again with the keychain working, and what it still has isn't used.
  kept.broken = false;
  const next = mirroredStore(kept, removed);
  expect(next.getItem("session")).toBeNull();
  expect(kept.kept.get("session")).toBe("");
  expect(removed.size).toBe(0);

  // Signing in again is kept as usual.
  next.setItem("session", "ben");
  expect(mirroredStore(kept, removed).getItem("session")).toBe("ben");
});

it("signs nobody in when there is no telling what was removed", () => {
  const kept = keeper({ session: "ann" });
  const unreadable = {
    has: () => {
      throw new Error("no");
    },
    add: () => undefined,
    delete: () => undefined,
  };
  expect(mirroredStore(kept, unreadable).getItem("session")).toBeNull();
});

it("keeps going when the keychain refuses, and asks it again later", () => {
  const kept = keeper({ session: "ann" });
  const store = mirroredStore(kept, removed);
  kept.broken = true;
  expect(store.getItem("session")).toBeNull();
  store.setItem("owner", "ann");
  expect(store.getItem("owner")).toBe("ann");

  kept.broken = false;
  expect(store.getItem("session")).toBe("ann");
});
