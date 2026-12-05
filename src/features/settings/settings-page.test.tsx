// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { SettingsPage } from "./settings-page";
import * as storageModule from "../../app/storage";
import {
  LATEST_PERSISTED_STATE_VERSION,
  type PersistedState,
} from "../../types";

type MockStoreState = {
  accounts: PersistedState["accounts"];
  categories: PersistedState["categories"];
  transactions: PersistedState["transactions"];
  budgets: PersistedState["budgets"];
  recurringRules: PersistedState["recurringRules"];
  addCategory: ReturnType<typeof vi.fn>;
  updateCategory: ReturnType<typeof vi.fn>;
  archiveCategory: ReturnType<typeof vi.fn>;
  unarchiveCategory: ReturnType<typeof vi.fn>;
  replacePersistedState: ReturnType<typeof vi.fn>;
  resetSeedData: ReturnType<typeof vi.fn>;
};

let storeState: MockStoreState;
const authModule = vi.hoisted(() => ({
  getCurrentSession: vi.fn(),
  sendMagicLinkSignIn: vi.fn(),
  verifyEmailOtp: vi.fn(),
  signOut: vi.fn(),
  subscribeToAuthStateChanges: vi.fn(),
}));
const remoteStorageModule = vi.hoisted(() => ({
  fetchRemoteSnapshotMetadata: vi.fn(),
  fetchRemoteSnapshot: vi.fn(),
  uploadRemoteSnapshot: vi.fn(),
}));
const supabaseModule = vi.hoisted(() => ({
  getSupabaseAvailability: vi.fn(),
}));
const syncEngineModule = vi.hoisted(() => ({
  isAutoSyncEnabled: vi.fn(() => true),
  setAutoSyncEnabled: vi.fn(),
  syncNow: vi.fn(),
  useSyncStatus: Object.assign(
    vi.fn(() => ({ state: "idle", message: "", revision: 0 })),
    { subscribe: vi.fn(() => () => {}) }
  ),
}));

vi.mock("../../app/store", () => ({
  useAppStore: (selector: (state: MockStoreState) => unknown) => selector(storeState),
}));

vi.mock("../../app/auth", () => authModule);
vi.mock("../../app/remote-storage", () => remoteStorageModule);
vi.mock("../../app/supabase", () => supabaseModule);
vi.mock("../../app/sync-engine", () => syncEngineModule);

function createPersistedState(
  overrides: Partial<PersistedState> = {}
): PersistedState {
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

function createStoreState(overrides: Partial<MockStoreState> = {}): MockStoreState {
  return {
    accounts: [],
    categories: [],
    transactions: [],
    budgets: [],
    recurringRules: [],
    addCategory: vi.fn(),
    updateCategory: vi.fn(),
    archiveCategory: vi.fn(),
    unarchiveCategory: vi.fn(),
    replacePersistedState: vi.fn(() => ({ ok: true })),
    resetSeedData: vi.fn(() => ({ ok: true })),
    ...overrides,
  };
}

describe("settings page backup import", () => {
  beforeEach(() => {
    storeState = createStoreState({
      accounts: [
        {
          id: "acct-existing",
          name: "existing",
          type: "checking",
          createdAt: "2026-04-01T00:00:00.000Z",
          updatedAt: "2026-04-01T00:00:00.000Z",
        },
      ],
    });
    authModule.getCurrentSession.mockResolvedValue({
      success: true,
      session: null,
      user: null,
    });
    authModule.sendMagicLinkSignIn.mockResolvedValue({ success: true });
    authModule.verifyEmailOtp.mockResolvedValue({ success: true });
    authModule.signOut.mockResolvedValue({ success: true });
    authModule.subscribeToAuthStateChanges.mockReturnValue(() => {});
    remoteStorageModule.fetchRemoteSnapshotMetadata.mockResolvedValue({
      success: true,
      data: null,
    });
    remoteStorageModule.fetchRemoteSnapshot.mockResolvedValue({
      success: true,
      data: null,
    });
    remoteStorageModule.uploadRemoteSnapshot.mockResolvedValue({
      success: true,
      data: {
        metadata: {
          userId: "user-1",
          schemaVersion: LATEST_PERSISTED_STATE_VERSION,
          updatedAt: "2026-04-21T00:00:00.000Z",
          deviceId: "device-a",
          snapshotHash: "hash-a",
        },
        snapshot: createPersistedState(),
      },
    });
    supabaseModule.getSupabaseAvailability.mockReturnValue({
      available: true,
      client: {},
      config: {
        url: "https://example.supabase.co",
        anonKey: "anon-key",
      },
    });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });


  it("erases all data after confirmation", () => {
    vi.spyOn(window, "confirm").mockReturnValue(true);
    render(<SettingsPage />);

    fireEvent.click(screen.getByRole("button", { name: "erase all data" }));

    expect(storeState.replacePersistedState).toHaveBeenCalledWith(
      storageModule.createEmptyPersistedState()
    );
    expect(screen.getByText("all data erased")).toBeTruthy();
  });

  it("replaces all current data after importing a valid backup", async () => {
    const replacement = createPersistedState({
      accounts: [
        {
          id: "acct-new",
          name: "new checking",
          type: "checking",
          createdAt: "2026-04-21T00:00:00.000Z",
          updatedAt: "2026-04-21T00:00:00.000Z",
        },
      ],
      categories: [
        {
          id: "cat-rent",
          name: "rent",
          kind: "expense",
          createdAt: "2026-04-21T00:00:00.000Z",
          updatedAt: "2026-04-21T00:00:00.000Z",
        },
      ],
    });
    vi.spyOn(window, "confirm").mockReturnValue(true);

    render(<SettingsPage />);

    fireEvent.change(screen.getByLabelText("import json backup"), {
      target: {
        files: [
          new File([JSON.stringify(replacement)], "backup.json", {
            type: "application/json",
          }),
        ],
      },
    });

    expect(await screen.findByText("backup imported successfully")).toBeTruthy();
    expect(storeState.replacePersistedState).toHaveBeenCalledWith(replacement);
  });

  it("reports a backup the store refuses and leaves current data alone", async () => {
    storeState.replacePersistedState = vi.fn(() => ({
      ok: false,
      issues: [{ code: "invalid-data", message: "a budget uses a category that no longer exists." }],
    }));
    vi.spyOn(window, "confirm").mockReturnValue(true);

    render(<SettingsPage />);

    fireEvent.change(screen.getByLabelText("import json backup"), {
      target: {
        files: [
          new File([JSON.stringify(createPersistedState())], "backup.json", {
            type: "application/json",
          }),
        ],
      },
    });

    expect(
      await screen.findByText(
        "backup not imported, nothing was changed: a budget uses a category that no longer exists."
      )
    ).toBeTruthy();
    expect(screen.queryByText("backup imported successfully")).toBeNull();
  });

  it("rejects invalid backup files without replacing in-memory data", async () => {
    render(<SettingsPage />);

    fireEvent.change(screen.getByLabelText("import json backup"), {
      target: {
        files: [
          new File(["{bad json}"], "backup.json", {
            type: "application/json",
          }),
        ],
      },
    });

    expect(await screen.findByText("file is not valid json")).toBeTruthy();
    expect(storeState.replacePersistedState).not.toHaveBeenCalled();
  });

  it("leaves current data untouched when the replacement confirmation is cancelled", async () => {
    const replacement = createPersistedState({
      accounts: [
        {
          id: "acct-imported",
          name: "imported",
          type: "cash",
          createdAt: "2026-04-21T00:00:00.000Z",
          updatedAt: "2026-04-21T00:00:00.000Z",
        },
      ],
    });
    vi.spyOn(window, "confirm").mockReturnValue(false);

    render(<SettingsPage />);

    fireEvent.change(screen.getByLabelText("import json backup"), {
      target: {
        files: [
          new File([JSON.stringify(replacement)], "backup.json", {
            type: "application/json",
          }),
        ],
      },
    });

    expect(storeState.replacePersistedState).not.toHaveBeenCalled();
    expect(screen.queryByText("backup imported successfully")).toBeNull();
  });

  it("no longer renders category management controls", () => {
    render(<SettingsPage />);

    expect(
      screen.queryByRole("heading", { name: "manage categories" })
    ).toBeNull();
    expect(
      screen.queryByRole("button", { name: "add category" })
    ).toBeNull();
  });

  it("shows the signed-out auth prompt while keeping local-only messaging", async () => {
    render(<SettingsPage />);

    expect(
      await screen.findByText(
        /everything works without an account/i
      )
    ).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "email me a sign-in code" })
    ).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: "backup local before pull" })
    ).toBeNull();
  });

  it("signs in with an emailed code typed into the app", async () => {
    render(<SettingsPage />);

    fireEvent.change(await screen.findByLabelText("email"), {
      target: { value: " me@example.com " },
    });
    fireEvent.click(screen.getByRole("button", { name: "email me a sign-in code" }));

    const codeInput = await screen.findByLabelText("sign-in code");
    expect(authModule.sendMagicLinkSignIn).toHaveBeenCalledWith("me@example.com");
    expect(screen.getByRole("button", { name: "sign in" })).toHaveProperty("disabled", true);

    fireEvent.change(codeInput, { target: { value: "12-34 56" } });
    fireEvent.click(screen.getByRole("button", { name: "sign in" }));

    await vi.waitFor(() =>
      expect(authModule.verifyEmailOtp).toHaveBeenCalledWith("me@example.com", "123456")
    );
  });

  it("shows the error and keeps the code form when the code is wrong", async () => {
    authModule.verifyEmailOtp.mockResolvedValue({
      success: false,
      error: "Token has expired or is invalid",
    });

    render(<SettingsPage />);

    fireEvent.change(await screen.findByLabelText("email"), {
      target: { value: "me@example.com" },
    });
    fireEvent.click(screen.getByRole("button", { name: "email me a sign-in code" }));
    fireEvent.change(await screen.findByLabelText("sign-in code"), {
      target: { value: "000000" },
    });
    fireEvent.click(screen.getByRole("button", { name: "sign in" }));

    expect(await screen.findByText("Token has expired or is invalid")).toBeTruthy();
    expect(screen.getByLabelText("sign-in code")).toBeTruthy();
  });

  it("shows signed-in sync actions for an authenticated user", async () => {
    authModule.getCurrentSession.mockResolvedValue({
      success: true,
      session: {
        user: {
          id: "user-1",
          email: "user@example.com",
        },
      },
      user: {
        id: "user-1",
        email: "user@example.com",
      },
    });

    render(<SettingsPage />);

    expect(await screen.findByText(/signed in as/i)).toBeTruthy();
    expect(screen.getByRole("button", { name: "push local to cloud" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "pull cloud to this device" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "sync now" })).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: "backup local before pull" })
    ).toBeNull();
  });

  it("shows backup-before-pull only when cloud state could overwrite local data", async () => {
    authModule.getCurrentSession.mockResolvedValue({
      success: true,
      session: {
        user: {
          id: "user-1",
          email: "user@example.com",
        },
      },
      user: {
        id: "user-1",
        email: "user@example.com",
      },
    });
    remoteStorageModule.fetchRemoteSnapshotMetadata.mockResolvedValue({
      success: true,
      data: {
        userId: "user-1",
        schemaVersion: LATEST_PERSISTED_STATE_VERSION,
        updatedAt: "2026-04-21T12:00:00.000Z",
        deviceId: "device-remote",
        snapshotHash: "hash-cloud-newer",
      },
    });

    render(<SettingsPage />);

    expect(
      await screen.findByRole("button", { name: "backup local before pull" })
    ).toBeTruthy();
  });

  it("reuses the shared backup export path before pull", async () => {
    const downloadBackupSpy = vi
      .spyOn(storageModule, "downloadPersistedStateBackup")
      .mockImplementation(() => {});
    authModule.getCurrentSession.mockResolvedValue({
      success: true,
      session: {
        user: {
          id: "user-1",
          email: "user@example.com",
        },
      },
      user: {
        id: "user-1",
        email: "user@example.com",
      },
    });
    remoteStorageModule.fetchRemoteSnapshotMetadata.mockResolvedValue({
      success: true,
      data: {
        userId: "user-1",
        schemaVersion: LATEST_PERSISTED_STATE_VERSION,
        updatedAt: "2026-04-21T12:00:00.000Z",
        deviceId: "device-remote",
        snapshotHash: "hash-cloud-newer",
      },
    });

    render(<SettingsPage />);

    fireEvent.click(
      await screen.findByRole("button", { name: "backup local before pull" })
    );

    expect(downloadBackupSpy).toHaveBeenCalledTimes(1);
    expect(
      await screen.findByText("local backup exported. you can pull from cloud when ready.")
    ).toBeTruthy();
  });

  it("pulls a validated cloud snapshot through the existing replace path", async () => {
    const replacement = createPersistedState({
      accounts: [
        {
          id: "acct-cloud",
          name: "cloud checking",
          type: "checking",
          createdAt: "2026-04-21T00:00:00.000Z",
          updatedAt: "2026-04-21T00:00:00.000Z",
        },
      ],
    });
    authModule.getCurrentSession.mockResolvedValue({
      success: true,
      session: {
        user: {
          id: "user-1",
          email: "user@example.com",
        },
      },
      user: {
        id: "user-1",
        email: "user@example.com",
      },
    });
    remoteStorageModule.fetchRemoteSnapshot.mockResolvedValue({
      success: true,
      data: {
        metadata: {
          userId: "user-1",
          schemaVersion: LATEST_PERSISTED_STATE_VERSION,
          updatedAt: "2026-04-21T12:00:00.000Z",
          deviceId: "device-b",
          snapshotHash: "hash-cloud",
        },
        snapshot: replacement,
      },
    });
    vi.spyOn(window, "confirm").mockReturnValue(true);

    render(<SettingsPage />);

    fireEvent.click(await screen.findByRole("button", { name: "pull cloud to this device" }));

    expect(await screen.findByText("cloud snapshot pulled into local storage.")).toBeTruthy();
    expect(storeState.replacePersistedState).toHaveBeenCalledWith(replacement);
  });

  it("hides backup-before-pull when no remote snapshot exists", async () => {
    authModule.getCurrentSession.mockResolvedValue({
      success: true,
      session: {
        user: {
          id: "user-1",
          email: "user@example.com",
        },
      },
      user: {
        id: "user-1",
        email: "user@example.com",
      },
    });
    remoteStorageModule.fetchRemoteSnapshotMetadata.mockResolvedValue({
      success: true,
      data: null,
    });

    render(<SettingsPage />);

    expect(
      await screen.findByRole("button", { name: "pull cloud to this device" })
    ).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: "backup local before pull" })
    ).toBeNull();
  });
  describe("sync safety", () => {
    const signedInSession = {
      success: true,
      session: { user: { id: "user-1", email: "user@example.com" } },
      user: { id: "user-1", email: "user@example.com" },
    };
    const cloudMetadata = {
      userId: "user-1",
      schemaVersion: LATEST_PERSISTED_STATE_VERSION,
      updatedAt: "2020-01-01T00:00:00.000Z",
      deviceId: "device-pc",
      snapshotHash: "fnv1a-c1-cloud",
    };

    beforeEach(() => {
      const values = new Map<string, string>();
      vi.stubGlobal("localStorage", {
        getItem: (key: string) => values.get(key) ?? null,
        setItem: (key: string, value: string) => values.set(key, value),
        removeItem: (key: string) => values.delete(key),
      });
      remoteStorageModule.uploadRemoteSnapshot.mockClear();
      authModule.getCurrentSession.mockResolvedValue(signedInSession);
      remoteStorageModule.fetchRemoteSnapshotMetadata.mockResolvedValue({
        success: true,
        data: cloudMetadata,
      });
    });

    afterEach(() => {
      vi.unstubAllGlobals();
    });

    it("runs the automatic sync on sync now and shows when it needs a choice", async () => {
      const confirmSpy = vi.spyOn(window, "confirm");
      syncEngineModule.syncNow.mockResolvedValue({
        state: "needs-attention",
        message: "this device has data that has never been synced. choose pull or push.",
      });

      render(<SettingsPage />);

      fireEvent.click(await screen.findByRole("button", { name: "sync now" }));

      expect(await screen.findByText(/has never been synced/i)).toBeTruthy();
      expect(syncEngineModule.syncNow).toHaveBeenCalledTimes(1);
      expect(remoteStorageModule.uploadRemoteSnapshot).not.toHaveBeenCalled();
      expect(confirmSpy).not.toHaveBeenCalled();
    });

    it("turns automatic sync off from the checkbox", async () => {
      render(<SettingsPage />);

      fireEvent.click(await screen.findByRole("checkbox", { name: "sync automatically" }));

      expect(syncEngineModule.setAutoSyncEnabled).toHaveBeenCalledWith(false);
      expect(screen.getByText(/automatic sync: off/)).toBeTruthy();
    });

    it("asks before an explicit push replaces cloud data, then guards on the cloud hash", async () => {
      const confirmSpy = vi.spyOn(window, "confirm").mockReturnValue(true);

      render(<SettingsPage />);

      fireEvent.click(await screen.findByRole("button", { name: "push local to cloud" }));

      expect(await screen.findByText("local snapshot pushed to cloud.")).toBeTruthy();
      expect(confirmSpy).toHaveBeenCalledTimes(1);
      expect(remoteStorageModule.uploadRemoteSnapshot).toHaveBeenCalledWith(
        "user-1",
        expect.anything(),
        { expectedRemoteHash: "fnv1a-c1-cloud" }
      );
    });

    it("does not upload when the push confirmation is cancelled", async () => {
      const confirmSpy = vi.spyOn(window, "confirm").mockReturnValue(false);

      render(<SettingsPage />);

      fireEvent.click(await screen.findByRole("button", { name: "push local to cloud" }));
      await vi.waitFor(() => expect(confirmSpy).toHaveBeenCalledTimes(1));

      expect(remoteStorageModule.uploadRemoteSnapshot).not.toHaveBeenCalled();
    });

    it("shows a conflict and refreshes status instead of overwriting", async () => {
      vi.spyOn(window, "confirm").mockReturnValue(true);
      remoteStorageModule.uploadRemoteSnapshot.mockResolvedValue({
        success: false,
        error: "the cloud snapshot changed since this device last checked. refresh status and try again.",
        code: "conflict",
      });

      render(<SettingsPage />);
      await screen.findByText(/this device has not synced yet/i);
      const metadataCallsBeforePush =
        remoteStorageModule.fetchRemoteSnapshotMetadata.mock.calls.length;

      fireEvent.click(screen.getByRole("button", { name: "push local to cloud" }));

      expect(
        await screen.findByText(/the cloud snapshot changed since this device last checked/i)
      ).toBeTruthy();
      expect(
        remoteStorageModule.fetchRemoteSnapshotMetadata.mock.calls.length
      ).toBeGreaterThanOrEqual(metadataCallsBeforePush + 2);
    });
  });
});