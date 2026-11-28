const ERROR_PARAMS = ["error", "error_code", "error_description"];

let pendingError: string | null = null;

function describeAuthError(params: URLSearchParams): string | null {
  const code = params.get("error_code") ?? params.get("error");

  if (!code) {
    return null;
  }

  if (code === "otp_expired") {
    return "that sign-in link has expired or was already used. request a new code in settings.";
  }

  const description = params.get("error_description")?.trim();

  return `sign-in failed: ${description ? description.toLowerCase() : code.replace(/_/g, " ")}. try again from settings.`;
}

/**
 * Reads the error Supabase adds to the URL when a sign-in link fails (in the
 * hash for the default flow, or the query string), and removes it from the
 * address bar. Call before Supabase initializes. Without this, a failed link
 * just opens the app signed out with no explanation.
 */
export function captureAuthRedirectError(location: Location = window.location): string | null {
  const hash = new URLSearchParams(location.hash.replace(/^#/, ""));
  const query = new URLSearchParams(location.search);
  const error = describeAuthError(hash) ?? describeAuthError(query);

  if (!error) {
    return null;
  }

  for (const name of ERROR_PARAMS) {
    hash.delete(name);
    query.delete(name);
  }

  const nextSearch = query.toString();
  const nextHash = hash.toString();
  window.history.replaceState(
    window.history.state,
    "",
    `${location.pathname}${nextSearch ? `?${nextSearch}` : ""}${nextHash ? `#${nextHash}` : ""}`
  );

  pendingError = error;
  return error;
}

/** Returns the captured sign-in link error once, then forgets it. */
export function consumeAuthRedirectError(): string | null {
  const error = pendingError;
  pendingError = null;
  return error;
}
