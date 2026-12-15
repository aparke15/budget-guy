/** Splits a list into its groups, by name. What has no group comes first, under null. */
export function byGroup<T extends { group_name: string | null }>(categories: T[]): [group: string | null, categories: T[]][] {
  const groups = new Map<string | null, T[]>()
  for (const category of categories) groups.set(category.group_name, [...(groups.get(category.group_name) ?? []), category])
  return [...groups].sort(([a], [b]) => (a === null ? -1 : b === null ? 1 : a.localeCompare(b)))
}
