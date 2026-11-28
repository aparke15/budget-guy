import { useEffect, useState } from "react";
import { NavLink, Outlet } from "react-router-dom";

import "./app.css";
import { consumeAuthRedirectError } from "./app/auth-redirect";
import { UpdatePrompt } from "./app/pwa/update-prompt";
import { BottomNav } from "./app/shell/bottom-nav";
import { MORE_NAV_ITEMS, NAV_ITEMS } from "./app/shell/nav-items";
import { QuickAddSheet } from "./app/shell/quick-add-sheet";
import { Sheet } from "./app/shell/sheet";
import { SyncIndicator } from "./app/shell/sync-indicator";
import { applyTheme, getPreferredTheme, persistThemePreference, type Theme } from "./app/theme";

const TOAST_DURATION_MS = 3000;
const ERROR_TOAST_DURATION_MS = 8000;

type Toast = { tone: "success" | "error"; message: string };

export default function App() {
  const [theme, setTheme] = useState<Theme>(() => getPreferredTheme());
  const [openSheet, setOpenSheet] = useState<"quick-add" | "more" | null>(null);
  const [toast, setToast] = useState<Toast | null>(() => {
    const authError = consumeAuthRedirectError();
    return authError ? { tone: "error", message: authError } : null;
  });

  useEffect(() => {
    applyTheme(theme);
  }, [theme]);

  useEffect(() => {
    if (!toast) {
      return;
    }

    const timeout = window.setTimeout(
      () => setToast(null),
      toast.tone === "error" ? ERROR_TOAST_DURATION_MS : TOAST_DURATION_MS
    );
    return () => window.clearTimeout(timeout);
  }, [toast]);

  function handleThemeToggle() {
    const nextTheme = theme === "dark" ? "light" : "dark";
    persistThemePreference(nextTheme);
    setTheme(nextTheme);
  }

  function closeSheet() {
    setOpenSheet(null);
  }

  return (
    <div className="app-shell">
      <header className="app-header">
        <div className="app-header__content">
          <div className="app-brand">
            <div className="app-brand__title">budget guy</div>
            <div className="app-brand__subtitle">
              local-first and gloriously unbank-synced
            </div>
          </div>

          <div className="app-header__actions">
            <SyncIndicator />
            <button
              type="button"
              className="theme-toggle"
              onClick={handleThemeToggle}
              aria-label={`Switch to ${theme === "dark" ? "light" : "dark"} mode`}
              aria-pressed={theme === "dark"}
            >
              <span className="theme-toggle__icon" aria-hidden="true">
                {theme === "dark" ? "☀" : "☾"}
              </span>
            </button>
          </div>

          <nav className="app-nav" aria-label="main">
            {NAV_ITEMS.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                className={({ isActive }) =>
                  isActive
                    ? "app-nav__link app-nav__link--active"
                    : "app-nav__link"
                }
              >
                {item.label}
              </NavLink>
            ))}
          </nav>
        </div>
      </header>

      <main className="app-main">
        <Outlet />
      </main>

      <BottomNav
        onQuickAdd={() => setOpenSheet("quick-add")}
        onMore={() => setOpenSheet("more")}
      />

      {openSheet === "quick-add" ? (
        <QuickAddSheet
          onClose={closeSheet}
          onSaved={(saved) =>
            setToast(
              saved
                ? { tone: "success", message: "transaction saved." }
                : {
                    tone: "error",
                    message: "couldn't save that transaction. check the details and try again.",
                  }
            )
          }
        />
      ) : null}

      {openSheet === "more" ? (
        <Sheet title="more" onClose={closeSheet}>
          <nav className="more-nav" aria-label="more">
            {MORE_NAV_ITEMS.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                className={({ isActive }) =>
                  isActive ? "more-nav__link more-nav__link--active" : "more-nav__link"
                }
                onClick={closeSheet}
              >
                {item.label}
              </NavLink>
            ))}
          </nav>
        </Sheet>
      ) : null}

      {toast ? (
        <div
          className={`app-toast app-toast--${toast.tone}`}
          role={toast.tone === "error" ? "alert" : "status"}
        >
          {toast.message}
        </div>
      ) : null}

      <UpdatePrompt />
    </div>
  );
}
