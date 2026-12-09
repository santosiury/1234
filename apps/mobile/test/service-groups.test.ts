import type { CatalogCategory } from "@omini/shared";
import { groupByCategory } from "../src/marketplace/service-groups";

const a: CatalogCategory = { id: "a", slug: "a", name: "A", isActive: true };
const b: CatalogCategory = { id: "b", slug: "b", name: "B", isActive: false };
const s = (id: string, category: CatalogCategory, isActive = true) => ({
  id,
  categoryId: category.id,
  category,
  isActive,
});

test("groups by first appearance, counts active and moves inactive last", () => {
  const groups = groupByCategory([
    s("1", b, false),
    s("2", a),
    s("3", b),
    s("4", a, false),
    s("5", a),
  ]);
  expect(groups.map((g) => g.category.id)).toEqual(["b", "a"]);
  expect(groups.map((g) => g.items.map((i) => i.id))).toEqual([
    ["3", "1"],
    ["2", "5", "4"],
  ]);
  expect(groups.map((g) => g.active)).toEqual([1, 2]);
  expect(groups[0].category.isActive).toBe(false);
});

test("empty input yields no groups", () => {
  expect(groupByCategory([])).toEqual([]);
});
