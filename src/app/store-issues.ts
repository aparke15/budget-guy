export type StoreIssueCode =
  | "invalid-data"
  | "invalid-input"
  | "not-found"
  | "category-in-use"
  | "transfer-pair-missing"
  | "duplicate-budget"
  | "already-posted";

export type StoreIssue = {
  code: StoreIssueCode;
  message: string;
  path?: (string | number)[];
};

export type StoreFailure = { ok: false; issues: StoreIssue[] };

export type StoreResult<TExtra extends object = object> =
  | ({ ok: true } & TExtra)
  | StoreFailure;

export function storeIssue(
  code: StoreIssueCode,
  message: string,
  path?: (string | number)[]
): StoreIssue {
  return path ? { code, message, path } : { code, message };
}

export function fail(
  code: StoreIssueCode,
  message: string,
  path?: (string | number)[]
): StoreFailure {
  return { ok: false, issues: [storeIssue(code, message, path)] };
}

export function firstIssueMessage(result: StoreResult<object>): string | null {
  return result.ok ? null : (result.issues[0]?.message ?? "Couldn't save changes.");
}
