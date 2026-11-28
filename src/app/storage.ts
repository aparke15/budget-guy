import { migratePersistedStateToLatest } from "../lib/persistence";
import { latestPersistedStateSchema } from "../lib/validation";
import { LATEST_PERSISTED_STATE_VERSION, type PersistedState } from "../types";
import {
  buildPersistedStateSnapshot,
  clearPersistedState,
  savePersistedState,
  STORAGE_KEY,
} from "./storage-runtime";

type ParsedPersistedStateResult =
  | {
      success: true;
      data: PersistedState;
    }
  | {
      success: false;
      error: string;
    };

export { buildPersistedStateSnapshot, clearPersistedState, savePersistedState, STORAGE_KEY };

export type { ParsedPersistedStateResult };

export function exportPersistedStateJson(state: PersistedState): string {
  const result = latestPersistedStateSchema.safeParse(state);

  if (!result.success) {
    throw new Error(result.error.issues[0]?.message ?? "invalid persisted state");
  }

  return JSON.stringify(result.data, null, 2);
}

export function downloadPersistedStateBackup(
  state: PersistedState,
  options: {
    fileName?: string;
  } = {}
): void {
  const json = exportPersistedStateJson(state);
  const blob = new Blob([json], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");

  link.href = url;
  link.download = options.fileName ?? buildBackupFileName();
  document.body.append(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

export function parsePersistedStateValue(
  input: unknown
): ParsedPersistedStateResult {
  return migratePersistedStateToLatest(input);
}

export function parsePersistedStateJson(raw: string): ParsedPersistedStateResult {
  try {
    const parsed = JSON.parse(raw);
    return parsePersistedStateValue(parsed);
  } catch {
    return {
      success: false,
      error: "file is not valid json",
    };
  }
}

export function buildBackupFileName(date = new Date()): string {
  return `budget-mvp-backup-${date.toISOString().slice(0, 10)}.json`;
}

export function loadPersistedState(): PersistedState | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);

    if (!raw) {
      return null;
    }

    const result = parsePersistedStateJson(raw);

    if (!result.success) {
      console.warn("invalid persisted state, ignoring local data", {
        error: result.error,
      });
      return null;
    }

    return result.data;
  } catch (error) {
    console.warn("failed to load persisted state", error);
    return null;
  }
}

export function createEmptyPersistedState(): PersistedState {
  return {
    version: LATEST_PERSISTED_STATE_VERSION,
    accounts: [],
    categories: [],
    transactions: [],
    budgets: [],
    recurringRules: [],
  };
}

/**
 * Loads saved data, or starts this device with `createInitial()` (empty by
 * default, so a new phone never has demo data to confuse a first sync).
 */
export function loadOrCreatePersistedState(
  createInitial: () => PersistedState = createEmptyPersistedState
): PersistedState {
  const existing = loadPersistedState();

  if (existing) {
    return existing;
  }

  const initial = createInitial();
  savePersistedState(initial);
  return initial;
}
