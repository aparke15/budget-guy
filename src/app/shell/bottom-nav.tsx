import { NavLink, useLocation } from "react-router-dom";

import { MORE_NAV_ITEMS } from "./nav-items";

type IconName = "home" | "list" | "plus" | "budget" | "more";

const ICON_PATHS: Record<IconName, string> = {
  home: "M4 11.5 12 5l8 6.5V20a1 1 0 0 1-1 1h-4.5v-6h-5v6H5a1 1 0 0 1-1-1z",
  list: "M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01",
  plus: "M12 5v14M5 12h14",
  budget: "M12 3a9 9 0 1 0 9 9h-9z M15 3.5A9 9 0 0 1 20.5 9H15z",
  more: "M5 12h.01M12 12h.01M19 12h.01",
};

function Icon({ name }: { name: IconName }) {
  return (
    <svg
      className="bottom-nav__icon"
      viewBox="0 0 24 24"
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      strokeWidth={name === "more" ? 3.5 : 2}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={ICON_PATHS[name]} />
    </svg>
  );
}

function tabClassName({ isActive }: { isActive: boolean }) {
  return isActive ? "bottom-nav__item bottom-nav__item--active" : "bottom-nav__item";
}

type BottomNavProps = {
  onQuickAdd: () => void;
  onMore: () => void;
};

/** Phone-only tab bar (hidden by CSS on wider screens). */
export function BottomNav({ onQuickAdd, onMore }: BottomNavProps) {
  const { pathname } = useLocation();
  const moreIsActive = MORE_NAV_ITEMS.some((item) => pathname.startsWith(item.to));

  return (
    <nav className="bottom-nav" aria-label="primary">
      <NavLink to="/" end className={tabClassName}>
        <Icon name="home" />
        <span>home</span>
      </NavLink>
      <NavLink to="/transactions" className={tabClassName}>
        <Icon name="list" />
        <span>activity</span>
      </NavLink>
      <button
        type="button"
        className="bottom-nav__add"
        onClick={onQuickAdd}
        aria-label="add transaction"
      >
        <Icon name="plus" />
      </button>
      <NavLink to="/budgets" className={tabClassName}>
        <Icon name="budget" />
        <span>budgets</span>
      </NavLink>
      <button
        type="button"
        className={
          moreIsActive ? "bottom-nav__item bottom-nav__item--active" : "bottom-nav__item"
        }
        onClick={onMore}
        aria-haspopup="dialog"
      >
        <Icon name="more" />
        <span>more</span>
      </button>
    </nav>
  );
}
