import type { CatalogCategory } from "@omini/shared";

export interface CategoryGroup<T> {
  category: CatalogCategory;
  items: T[];
  active: number;
}

/**
 * Groups services by category for display. Categories keep the order in
 * which they first appear (server order); inside a group active services come
 * first and inactive ones keep their relative order at the end.
 */
export function groupByCategory<
  T extends {
    categoryId: string;
    isActive: boolean;
    category: CatalogCategory;
  },
>(services: readonly T[]): CategoryGroup<T>[] {
  const groups = new Map<string, CategoryGroup<T>>();
  for (const service of services) {
    let group = groups.get(service.categoryId);
    if (!group) {
      group = { category: service.category, items: [], active: 0 };
      groups.set(service.categoryId, group);
    }
    group.items.push(service);
    if (service.isActive) group.active += 1;
  }
  return [...groups.values()].map((group) => ({
    ...group,
    items: [
      ...group.items.filter((s) => s.isActive),
      ...group.items.filter((s) => !s.isActive),
    ],
  }));
}
