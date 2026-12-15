/** Splits a list into its groups, by name. What has no group comes first, under null. */
export function byGroup<T>(items: T[], groupOf: (item: T) => string | null): [group: string | null, items: T[]][] {
  const groups = new Map<string | null, T[]>()
  for (const item of items) groups.set(groupOf(item), [...(groups.get(groupOf(item)) ?? []), item])
  return [...groups].sort(([a], [b]) => (a === null ? -1 : b === null ? 1 : a.localeCompare(b)))
}
