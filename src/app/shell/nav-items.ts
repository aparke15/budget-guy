export type NavItem = { to: string; label: string; end?: boolean };

export const NAV_ITEMS: NavItem[] = [
  { to: "/", label: "dashboard", end: true },
  { to: "/transactions", label: "transactions" },
  { to: "/budgets", label: "budgets" },
  { to: "/categories", label: "categories" },
  { to: "/accounts", label: "accounts" },
  { to: "/forecast", label: "forecast" },
  { to: "/settings", label: "settings" },
];

/** Shown directly in the phone tab bar; everything else lives under "more". */
export const PRIMARY_MOBILE_PATHS = ["/", "/transactions", "/budgets"];

export const MORE_NAV_ITEMS = NAV_ITEMS.filter(
  (item) => !PRIMARY_MOBILE_PATHS.includes(item.to)
);
