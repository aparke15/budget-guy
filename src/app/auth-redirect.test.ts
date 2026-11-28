// @vitest-environment jsdom

import { afterEach, describe, expect, it } from "vitest";

import { captureAuthRedirectError, consumeAuthRedirectError } from "./auth-redirect";

describe("captureAuthRedirectError", () => {
  afterEach(() => {
    window.history.replaceState(null, "", "/");
    consumeAuthRedirectError();
  });

  it("reads a failed sign-in link from the hash and cleans the address bar", () => {
    window.history.replaceState(
      null,
      "",
      "/#error=server_error&error_code=unexpected_failure&error_description=Database+error+finding+token"
    );

    expect(captureAuthRedirectError()).toBe(
      "sign-in failed: database error finding token. try again from settings."
    );
    expect(window.location.hash).toBe("");
    expect(consumeAuthRedirectError()).toMatch(/database error/);
    expect(consumeAuthRedirectError()).toBeNull();
  });

  it("explains expired links and reads errors from the query string", () => {
    window.history.replaceState(null, "", "/settings?error=access_denied&error_code=otp_expired&tab=x");

    expect(captureAuthRedirectError()).toMatch(/expired or was already used/);
    expect(window.location.pathname).toBe("/settings");
    expect(window.location.search).toBe("?tab=x");
  });

  it("ignores urls without an error", () => {
    window.history.replaceState(null, "", "/#access_token=abc");

    expect(captureAuthRedirectError()).toBeNull();
    expect(window.location.hash).toBe("#access_token=abc");
  });
});
