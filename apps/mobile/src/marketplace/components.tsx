import {
  cityKey,
  type CatalogCategory,
  type PublicProvider,
  type CityLocation,
} from "@omini/shared";
import type { ComponentProps } from "react";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { router } from "expo-router";
import {
  Avatar,
  EmptyState,
  Feedback,
  PrimaryButton,
  ui,
} from "../components/ui";
import { theme } from "../theme";
export function RemoteStatus({
  loading,
  error,
  reload,
}: {
  loading: boolean;
  error: string;
  reload: () => void;
}) {
  return (
    <>
      {loading && (
        <View style={[ui.card, { alignItems: "center" }]}>
          <ActivityIndicator
            color={theme.colors.ink}
            accessibilityLabel="Carregando dados"
          />
          <Text style={ui.text}>Carregando…</Text>
        </View>
      )}
      {!!error && (
        <>
          <Feedback message={error} />
          <PrimaryButton secondary title="Tentar novamente" onPress={reload} />
        </>
      )}
    </>
  );
}
const icons: Record<string, string> = {
  eletrica: "flash-outline",
  hidraulica: "water-outline",
  climatizacao: "snow-outline",
};
export function categoryIcon(
  slug: CatalogCategory["slug"],
): ComponentProps<typeof Ionicons>["name"] {
  return (icons[slug] ?? "grid-outline") as ComponentProps<
    typeof Ionicons
  >["name"];
}
const MAX_SERVICES_ON_CARD = 2;
export function PublicProfessionalCard({
  professional,
  location,
}: {
  professional: PublicProvider;
  location?: CityLocation | null;
}) {
  const categories = [
    ...new Set(professional.services.map((s) => s.category.name)),
  ];
  const titles = professional.services.map((s) => s.title);
  const shown = titles.slice(0, MAX_SERVICES_ON_CARD);
  const hidden = titles.length - shown.length;
  // Prefer the area that matches the searched city, so the card confirms it.
  const area =
    (location &&
      professional.areas.find((a) => cityKey(a) === cityKey(location))) ||
    professional.areas[0];
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Ver perfil de ${professional.professionalName}`}
      onPress={() =>
        router.push({
          pathname: "/professional/[id]",
          params: { id: professional.id, ...(location ?? {}) },
        })
      }
      style={({ pressed }) => [
        ui.card,
        {
          backgroundColor: pressed ? theme.colors.pale : theme.colors.surface,
        },
      ]}
    >
      <View style={ui.row}>
        <Avatar
          initials={professional.professionalName
            .split(/\s+/)
            .map((p) => p[0])
            .slice(0, 2)
            .join("")
            .toUpperCase()}
        />
        <View style={{ flex: 1, minWidth: 0, gap: theme.space.xxs }}>
          <Text style={ui.section} numberOfLines={2}>
            {professional.professionalName}
          </Text>
          <Text style={ui.small} numberOfLines={1}>
            {categories.join(" · ")}
          </Text>
        </View>
      </View>
      {!!shown.length && (
        <Text style={ui.text} numberOfLines={2}>
          {shown.join(" · ")}
          {hidden > 0 && <Text style={ui.small}>{`  +${hidden}`}</Text>}
        </Text>
      )}
      <View
        style={[
          ui.row,
          { justifyContent: "space-between", gap: theme.space.xs },
        ]}
      >
        {area ? (
          <View style={[ui.row, { flexShrink: 1, gap: theme.space.xxs }]}>
            <Ionicons
              name="location-outline"
              size={14}
              color={theme.colors.muted}
            />
            <Text style={ui.small} numberOfLines={1}>
              {area.city} — {area.state}
            </Text>
          </View>
        ) : (
          <View />
        )}
        <Text
          style={{
            fontFamily: theme.fonts.semibold,
            fontSize: theme.type.small,
            color: theme.colors.ink,
          }}
        >
          Ver perfil ›
        </Text>
      </View>
    </Pressable>
  );
}
export function NoProviders() {
  return (
    <EmptyState
      title="Nenhum profissional encontrado"
      description="Tente outro serviço ou localização. Apenas perfis com serviço e área de atendimento ativos aparecem aqui."
      icon="search-outline"
    />
  );
}
