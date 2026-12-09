import type { CatalogCategory } from "@omini/shared";
import { Pressable, Text, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { ui } from "../components/ui";
import { theme } from "../theme";
import { categoryIcon } from "./components";
import { serviceSuggestions } from "./provider/service-suggestions";

export interface SearchSuggestion {
  kind: "category" | "service";
  label: string;
  category: CatalogCategory;
}
const MIN_CHARS = 2;
const MAX_SUGGESTIONS = 6;
const fold = (value: string) =>
  value
    .trim()
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLocaleLowerCase("pt-BR");
/** 0 = starts the text, 1 = starts a later word, 2 = anywhere, -1 = no match. */
function rank(text: string, query: string) {
  const value = fold(text);
  if (value.startsWith(query)) return 0;
  if (value.split(/[\s-]+/).some((word) => word.startsWith(query))) return 1;
  return value.includes(query) ? 2 : -1;
}
/**
 * Offline suggestions while typing: active categories and the service names
 * providers pick from when registering, so a suggestion usually finds someone.
 */
export function searchSuggestions(
  text: string,
  categories: readonly CatalogCategory[],
): SearchSuggestion[] {
  const query = fold(text);
  if (query.length < MIN_CHARS) return [];
  const found: (SearchSuggestion & { score: number; order: number })[] = [];
  let order = 0;
  for (const category of categories) {
    if (!category.isActive) continue;
    const score = rank(category.name, query);
    if (score >= 0)
      found.push({
        kind: "category",
        label: category.name,
        category,
        score,
        order: order++,
      });
    for (const { title } of serviceSuggestions(category.slug)) {
      const serviceScore = rank(title, query);
      if (serviceScore >= 0)
        found.push({
          kind: "service",
          label: title,
          category,
          // Categories win ties so "ele" offers Eletricista first.
          score: serviceScore + 0.5,
          order: order++,
        });
    }
  }
  return found
    .sort((a, b) => a.score - b.score || a.order - b.order)
    .slice(0, MAX_SUGGESTIONS)
    .map(({ kind, label, category }) => ({ kind, label, category }));
}
export function SearchSuggestionList({
  items,
  onPick,
}: {
  items: SearchSuggestion[];
  onPick: (item: SearchSuggestion) => void;
}) {
  if (!items.length) return null;
  return (
    <View style={[ui.card, { padding: theme.space.xs, gap: 0 }]}>
      {items.map((item, index) => (
        <Pressable
          key={`${item.kind}:${item.category.id}:${item.label}`}
          accessibilityRole="button"
          accessibilityLabel={`Sugestão: ${item.label}`}
          accessibilityHint={
            item.kind === "category"
              ? "Mostra profissionais desta categoria"
              : `Serviço de ${item.category.name}`
          }
          onPress={() => onPick(item)}
          style={({ pressed }) => [
            ui.row,
            {
              minHeight: 48,
              gap: theme.space.sm,
              paddingHorizontal: theme.space.xs,
              borderRadius: theme.radii.small,
              backgroundColor: pressed ? theme.colors.pale : "transparent",
              borderTopWidth: index ? 1 : 0,
              borderTopColor: theme.colors.border,
            },
          ]}
        >
          <Ionicons
            name={
              item.kind === "category"
                ? categoryIcon(item.category.slug)
                : "search-outline"
            }
            size={18}
            color={theme.colors.ink}
          />
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={ui.text} numberOfLines={1}>
              {item.label}
            </Text>
            <Text style={ui.small} numberOfLines={1}>
              {item.kind === "category" ? "Categoria" : item.category.name}
            </Text>
          </View>
          <Ionicons name="arrow-forward" size={16} color={theme.colors.muted} />
        </Pressable>
      ))}
    </View>
  );
}
