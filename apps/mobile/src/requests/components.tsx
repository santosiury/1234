import type { ComponentProps } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import {
  REQUEST_STATUSES,
  REQUEST_STATUS_LABELS,
  type RequestStatus,
  type ServiceRequestSummary,
} from "@omini/shared";
import { ui } from "../components/ui";
import { theme } from "../theme";
export const requestDate = (v: string) =>
  new Date(v).toLocaleString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
/** Short day for list cards: "Hoje", "Ontem" or dd/mm/aaaa. */
export function requestDay(v: string, now = new Date()) {
  const day = new Date(v);
  const start = (d: Date) =>
    new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const diff = Math.round((start(now) - start(day)) / 86400000);
  const time = day.toLocaleTimeString("pt-BR", {
    hour: "2-digit",
    minute: "2-digit",
  });
  if (diff === 0) return `Hoje, ${time}`;
  if (diff === 1) return `Ontem, ${time}`;
  return day.toLocaleDateString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  });
}
/** Status label with a coloured dot; shared by the list and the detail. */
export function StatusPill({ status }: { status: RequestStatus }) {
  const ended = status === "CANCELLED" || status === "REJECTED";
  const done = status === "COMPLETED";
  return (
    <View
      style={[
        cardStyles.pill,
        {
          backgroundColor: ended
            ? theme.colors.dangerSurface
            : done
              ? theme.colors.pale
              : theme.colors.background,
        },
      ]}
    >
      <View
        style={[
          cardStyles.pillDot,
          {
            backgroundColor: ended
              ? theme.colors.danger
              : done
                ? theme.colors.success
                : theme.colors.focus,
          },
        ]}
      />
      <Text
        numberOfLines={1}
        style={[
          cardStyles.pillText,
          { color: ended ? theme.colors.danger : theme.colors.ink },
        ]}
      >
        {REQUEST_STATUS_LABELS[status]}
      </Text>
    </View>
  );
}
/** What the viewer has to do now, when the next move is theirs. */
export function requestAttention(
  row: Pick<ServiceRequestSummary, "status" | "viewer">,
): string | null {
  if (row.viewer === "provider") {
    if (row.status === "REQUESTED") return "Responda ao cliente";
    if (row.status === "ACCEPTED") return "Combine e inicie o atendimento";
    if (row.status === "IN_PROGRESS") return "Informe quando concluir";
    return null;
  }
  return row.status === "AWAITING_CONFIRMATION"
    ? "Confirme se o serviço foi concluído"
    : null;
}
export function RequestCard({
  row,
  onPress,
}: {
  row: ServiceRequestSummary;
  onPress: () => void;
}) {
  const other =
    row.viewer === "client" ? row.providerNameSnapshot : row.clientNameSnapshot;
  const attention = requestAttention(row);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Ver solicitação de ${row.serviceTitleSnapshot}. ${REQUEST_STATUS_LABELS[row.status]}. ${other}. ${requestDate(row.createdAt)}${attention ? `. ${attention}` : ""}`}
      onPress={onPress}
      style={({ pressed }) => [
        ui.card,
        cardStyles.card,
        attention ? cardStyles.cardAttention : null,
        pressed ? { opacity: 0.8 } : null,
      ]}
    >
      <View style={cardStyles.top}>
        <StatusPill status={row.status} />
        <Text style={cardStyles.date}>{requestDay(row.createdAt)}</Text>
      </View>
      <Text numberOfLines={2} style={cardStyles.title}>
        {row.serviceTitleSnapshot}
      </Text>
      {row.viewer === "provider" && !!row.description && (
        <Text numberOfLines={2} style={cardStyles.description}>
          {row.description}
        </Text>
      )}
      <View style={cardStyles.footer}>
        <Initials name={other} size={34} />
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text numberOfLines={1} style={cardStyles.person}>
            {other}
          </Text>
          <Text numberOfLines={1} style={cardStyles.meta}>
            {row.city} — {row.state}
          </Text>
        </View>
        <Ionicons
          name="chevron-forward"
          size={18}
          color={theme.colors.subtle}
          accessible={false}
        />
      </View>
      {!!attention && (
        <View style={cardStyles.attention}>
          <Ionicons
            name="arrow-forward-circle"
            size={16}
            color={theme.colors.focus}
            accessible={false}
          />
          <Text style={cardStyles.attentionText}>{attention}</Text>
        </View>
      )}
    </Pressable>
  );
}
/** Horizontal status chips; always visible above the list. */
export function RequestStatusFilter({
  selected,
  onSelect,
}: {
  selected: RequestStatus | undefined;
  onSelect: (status: RequestStatus | undefined) => void;
}) {
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      accessibilityRole="radiogroup"
      accessibilityLabel="Filtrar por status"
      style={cardStyles.chipScroll}
      contentContainerStyle={cardStyles.chips}
    >
      {[undefined, ...REQUEST_STATUSES].map((status) => {
        const checked = status === selected;
        const label = status ? REQUEST_STATUS_LABELS[status] : "Todas";
        return (
          <Pressable
            key={status ?? "all"}
            accessibilityRole="radio"
            accessibilityLabel={status ? label : "Todos os status"}
            accessibilityState={{ checked }}
            onPress={() => onSelect(status)}
            style={({ pressed }) => [
              cardStyles.chip,
              checked ? cardStyles.chipOn : null,
              pressed && !checked
                ? { backgroundColor: theme.colors.pale }
                : null,
            ]}
          >
            <Text
              style={[
                cardStyles.chipText,
                checked ? cardStyles.chipTextOn : null,
              ]}
            >
              {label}
            </Text>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}
/** Small round initials marker for people shown inside request cards. */
export function Initials({ name, size = 40 }: { name: string; size?: number }) {
  const initials = name
    .split(/\s+/)
    .filter(Boolean)
    .map((part) => part[0])
    .slice(0, 2)
    .join("")
    .toUpperCase();
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={{
        width: size,
        height: size,
        borderRadius: size / 2,
        backgroundColor: theme.colors.pale,
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <Text
        style={{
          fontFamily: theme.fonts.bold,
          fontSize: size * 0.38,
          color: theme.colors.ink,
        }}
      >
        {initials}
      </Text>
    </View>
  );
}
/** Labelled line with a leading icon, used for request facts. */
export function InfoLine({
  icon,
  children,
}: {
  icon: ComponentProps<typeof Ionicons>["name"];
  children: string;
}) {
  return (
    <View style={[ui.row, { gap: theme.space.xs }]}>
      <Ionicons
        name={icon}
        size={16}
        color={theme.colors.subtle}
        accessible={false}
      />
      <Text style={[ui.small, { flex: 1 }]}>{children}</Text>
    </View>
  );
}
const cardStyles = StyleSheet.create({
  card: { gap: theme.space.sm },
  cardAttention: { borderColor: theme.colors.focus },
  top: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: theme.space.sm,
  },
  date: {
    fontFamily: theme.fonts.regular,
    fontSize: theme.type.caption,
    lineHeight: 16,
    color: theme.colors.subtle,
  },
  title: {
    fontFamily: theme.fonts.bold,
    fontSize: 18,
    lineHeight: 24,
    letterSpacing: -0.3,
    color: theme.colors.ink,
  },
  description: {
    fontFamily: theme.fonts.regular,
    fontSize: theme.type.small,
    lineHeight: 20,
    color: theme.colors.muted,
  },
  footer: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.space.sm,
    paddingTop: theme.space.sm,
    borderTopWidth: 1,
    borderTopColor: theme.colors.border,
  },
  person: {
    fontFamily: theme.fonts.semibold,
    fontSize: theme.type.small,
    lineHeight: 20,
    color: theme.colors.ink,
  },
  meta: {
    fontFamily: theme.fonts.regular,
    fontSize: theme.type.caption,
    lineHeight: 16,
    color: theme.colors.muted,
  },
  attention: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: theme.space.sm,
    paddingVertical: 8,
    borderRadius: theme.radii.small,
    backgroundColor: theme.colors.pale,
  },
  attentionText: {
    flex: 1,
    fontFamily: theme.fonts.semibold,
    fontSize: theme.type.small,
    lineHeight: 20,
    color: theme.colors.ink,
  },
  pill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: theme.space.sm,
    paddingVertical: 6,
    borderRadius: theme.radii.pill,
    flexShrink: 1,
  },
  pillDot: { width: 8, height: 8, borderRadius: 4 },
  pillText: {
    fontFamily: theme.fonts.semibold,
    fontSize: theme.type.caption,
    lineHeight: 16,
  },
  // A horizontal ScrollView grows to fill a column; keep it to one chip row.
  chipScroll: { flexGrow: 0, flexShrink: 0 },
  chips: { gap: theme.space.xs, paddingVertical: 2, alignItems: "center" },
  chip: {
    height: 40,
    alignSelf: "center",
    justifyContent: "center",
    paddingHorizontal: theme.space.md,
    borderRadius: theme.radii.pill,
    borderWidth: 1,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surface,
  },
  chipOn: {
    borderColor: theme.colors.ink,
    backgroundColor: theme.colors.ink,
  },
  chipText: {
    fontFamily: theme.fonts.medium,
    fontSize: theme.type.small,
    color: theme.colors.ink,
  },
  chipTextOn: { color: theme.colors.onDark },
});
