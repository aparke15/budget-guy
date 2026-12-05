// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createSeedState } from "../../seed/seed-data";
import { appRoutes } from "../router";
import { initializeAppStore, useAppStore } from "../store";

function renderApp(path = "/") {
  const router = createMemoryRouter(appRoutes, { initialEntries: [path] });
  render(<RouterProvider router={router} />);
  return router;
}

describe("phone app shell", () => {
  beforeEach(() => {
    const values = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => values.set(key, value),
      removeItem: (key: string) => values.delete(key),
    });
    initializeAppStore(createSeedState());
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("quick-adds a transaction from the tab bar with the amount focused", async () => {
    renderApp();
    const before = useAppStore.getState().transactions.length;

    fireEvent.click(screen.getByRole("button", { name: "add transaction" }));

    const dialog = await screen.findByRole("dialog", { name: "add transaction" });
    const amount = within(dialog).getByLabelText("amount");
    expect(document.activeElement).toBe(amount);

    fireEvent.change(amount, { target: { value: "12.34" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "save" }));

    expect(await screen.findByText("transaction saved.")).toBeTruthy();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(useAppStore.getState().transactions).toHaveLength(before + 1);
    expect(
      useAppStore.getState().transactions.some((transaction) => transaction.amountCents === -1234)
    ).toBe(true);
  });

  it("keeps the sheet open and reports an error when the form is invalid", async () => {
    renderApp();
    const before = useAppStore.getState().transactions.length;

    fireEvent.click(screen.getByRole("button", { name: "add transaction" }));
    const dialog = await screen.findByRole("dialog", { name: "add transaction" });
    fireEvent.click(within(dialog).getByRole("button", { name: "save" }));

    expect(screen.getByRole("dialog", { name: "add transaction" })).toBeTruthy();
    expect(useAppStore.getState().transactions).toHaveLength(before);
  });

  it("closes the sheet on Escape and returns focus to the trigger", async () => {
    renderApp();
    const trigger = screen.getByRole("button", { name: "add transaction" });
    trigger.focus();

    fireEvent.click(trigger);
    const dialog = await screen.findByRole("dialog", { name: "add transaction" });
    fireEvent.keyDown(dialog, { key: "Escape" });

    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it("opens secondary pages from the more sheet", async () => {
    const router = renderApp();

    fireEvent.click(screen.getByRole("button", { name: "more" }));
    const dialog = await screen.findByRole("dialog", { name: "more" });
    fireEvent.click(within(dialog).getByRole("link", { name: "accounts" }));

    expect(router.state.location.pathname).toBe("/accounts");
    expect(screen.queryByRole("dialog")).toBeNull();
    // The route renders in a transition; wait for it to commit.
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "more" }).className).toContain(
        "bottom-nav__item--active"
      )
    );
  });
});
