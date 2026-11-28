import { useEffect, useState } from "react";
import { NavLink, Outlet } from "react-router-dom";

import "./app.css";
import { UpdatePrompt } from "./app/pwa/update-prompt";
import { applyTheme, getPreferredTheme, persistThemePreference, type Theme } from "./app/theme";

const navItems: Array<{ to: string; label: string; end?: boolean }> = [
  { to: "/", label: "dashboard", end: true },
  { to: "/transactions", label: "transactions" },
  { to: "/budgets", label: "budgets" },
  { to: "/categories", label: "categories" },
  { to: "/accounts", label: "accounts" },
  { to: "/forecast", label: "forecast" },
  { to: "/settings", label: "settings" },
];

export default function App() {
  const [theme, setTheme] = useState<Theme>(() => getPreferredTheme());

  useEffect(() => {
    applyTheme(theme);
  }, [theme]);

  function handleThemeToggle() {
    const nextTheme = theme === "dark" ? "light" : "dark";
    persistThemePreference(nextTheme);
    setTheme(nextTheme);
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

          <nav className="app-nav">
            {navItems.map((item) => (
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

      <UpdatePrompt />
    </div>
  );
}
