import { ProviderReviews } from "../reviews/ProviderReviews";
import { useState, type ReactNode } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import type { ProviderServiceRecord } from "@omini/shared";
import { router } from "expo-router";
import {
  ScreenContainer,
  PrimaryButton,
  TextButton,
  Feedback,
  EmptyState,
  ui,
} from "../components/ui";
import { useOwnProvider } from "./hooks";
import { categoryIcon, RemoteStatus } from "./components";
import { ProviderHeader, StepRow } from "./provider/FlowUI";
import { ManagedItem } from "./provider/ManagedItem";
import { useProviderNotice } from "./provider/feedback";
import { groupByCategory, type CategoryGroup } from "./service-groups";
import {
  listedServices,
  profileHiddenMessage,
  serviceHiddenMessage,
  servicesHiddenMessage,
} from "./provider/moderation";
import { theme } from "../theme";
import { groupByState } from "../location/states";
export function ProviderGuest() {
  return (
    <ScreenContainer>
      <ProviderHeader title="Meu espaço profissional" topic="dashboard" />
      <EmptyState
        title="Entre para configurar seu perfil"
        description="Use sua conta para ativar o perfil de prestador e cadastrar os dados reais."
      />
      <PrimaryButton
        title="Entrar na minha conta"
        onPress={() => router.push("/login")}
      />
    </ScreenContainer>
  );
}
export function ProviderDashboard() {
  const result = useOwnProvider();
  const profile = result.data;
  const hasProfile = !!profile && profile.professionalName.trim().length >= 2;
  const hasServices = !!profile?.services.some(
    (s) => s.isActive && s.category.isActive,
  );
  const hasAreas = !!profile?.areas.some((a) => a.isActive);
  // Same visibility requirements as the existing API; bio is optional.
  // A hide by the Omini team takes the profile or a service out of the search.
  const visible =
    !!profile?.isActive &&
    !profile.hiddenByModerationAt &&
    listedServices(profile.services).length > 0 &&
    hasAreas;
  const hiddenMessage = profile
    ? (profileHiddenMessage(profile) ?? servicesHiddenMessage(profile))
    : null;
  const next = !hasProfile
    ? {
        title: "Editar meu perfil profissional",
        path: "/provider/profile/edit" as const,
      }
    : !hasServices
      ? profile?.services.length
        ? {
            title: "Revisar meus serviços",
            path: "/provider/services" as const,
          }
        : {
            title: "Adicionar serviço",
            path: "/provider/services/edit" as const,
          }
      : !hasAreas
        ? profile?.areas.length
          ? {
              title: "Revisar onde atendo",
              path: "/provider/areas" as const,
            }
          : {
              title: "Informar onde atendo",
              path: "/provider/areas/edit" as const,
            }
        : null;
  return (
    <ScreenContainer>
      <ProviderHeader
        title="Meu espaço profissional"
        subtitle="Configure seu cadastro para aparecer na busca."
        topic="dashboard"
      />
      <RemoteStatus {...result} />
      {profile && (
        <>
          {hiddenMessage && <HiddenByTeam message={hiddenMessage} />}
          {visible ? (
            <View style={ui.darkCard}>
              <Text
                accessibilityLiveRegion="polite"
                style={[ui.section, ui.onDark]}
              >
                Seu cadastro está visível para clientes
              </Text>
            </View>
          ) : (
            next && (
              <PrimaryButton
                title={next.title}
                onPress={() => router.push(next.path, { withAnchor: true })}
              />
            )
          )}
          <View style={ui.group}>
            <StepRow
              title="Meu perfil"
              description="Seu nome e apresentação."
              complete={hasProfile}
              icon="person-outline"
              onPress={() => router.push("/provider/profile")}
            />
            <StepRow
              title="Meus serviços"
              description="Os serviços que você oferece."
              complete={hasServices}
              icon="construct-outline"
              onPress={() => router.push("/provider/services")}
            />
            <StepRow
              title="Onde atendo"
              description="As cidades onde você atende."
              complete={hasAreas}
              icon="location-outline"
              onPress={() => router.push("/provider/areas")}
            />
          </View>
        </>
      )}
    </ScreenContainer>
  );
}
export function ProviderProfileOverview() {
  const result = useOwnProvider();
  const notice = useProviderNotice("profile");
  return (
    <ScreenContainer>
      <ProviderHeader
        title="Meu perfil"
        subtitle="As informações que os clientes veem."
        topic="profile"
        back
        onBack={() => router.dismissTo("/provider")}
      />
      <RemoteStatus {...result} />
      {!!notice.message && <Feedback message={notice.message} error={false} />}
      {result.data && (
        <>
          {result.data.hiddenByModerationAt && (
            <HiddenByTeam message={profileHiddenMessage(result.data)!} />
          )}
          <View style={ui.card}>
            <Text style={ui.section}>{result.data.professionalName}</Text>
            <Text style={ui.text}>
              {result.data.bio
                ? "Apresentação cadastrada."
                : "Você pode adicionar uma apresentação, se quiser."}
            </Text>
          </View>
          <PrimaryButton
            title="Editar meu perfil profissional"
            onPress={() =>
              router.push("/provider/profile/edit", { withAnchor: true })
            }
          />
          <ProviderReviews providerId={result.data.id} own />
        </>
      )}
    </ScreenContainer>
  );
}
export function ProviderServices() {
  const result = useOwnProvider();
  const notice = useProviderNotice("services");
  // Categories start collapsed; a single category is always shown open.
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const groups = groupByCategory(result.data?.services ?? []);
  return (
    <ScreenContainer>
      <ProviderHeader
        title="Meus serviços"
        topic="services"
        back
        onBack={() => router.dismissTo("/provider")}
      />
      <PrimaryButton
        title="Adicionar serviço"
        disabled={!result.data}
        onPress={() => {
          notice.clear();
          router.push("/provider/services/edit", { withAnchor: true });
        }}
      />
      {!!notice.message && <Feedback message={notice.message} error={false} />}
      <RemoteStatus {...result} />
      {["Serviço salvo.", "Serviços salvos."].includes(notice.message) &&
        result.data &&
        result.data.services.some(
          (service) => service.isActive && service.category.isActive,
        ) &&
        !result.data.areas.some((area) => area.isActive) && (
          <TextButton
            title="Continuar: onde atendo"
            onPress={() =>
              router.replace(
                result.data!.areas.length
                  ? "/provider/areas"
                  : "/provider/areas/edit",
                { withAnchor: true },
              )
            }
          />
        )}
      {result.data && (
        <>
          {!result.data.services.length && (
            <EmptyState
              title="Seu primeiro serviço começa aqui"
              description={
                'Toque em "Adicionar serviço". Por exemplo: Instalação de tomadas.'
              }
              icon="construct-outline"
            />
          )}
          {groups.map((group) => (
            <ServiceGroupCard
              key={group.category.id}
              group={group}
              open={groups.length === 1 || expanded.has(group.category.id)}
              onToggle={() =>
                setExpanded((old) => {
                  const next = new Set(old);
                  if (!next.delete(group.category.id))
                    next.add(group.category.id);
                  return next;
                })
              }
            >
              {group.items.map((service) => (
                <ManagedItem
                  key={service.id}
                  nested
                  kind="service"
                  name={service.title}
                  description={service.description || "Sem descrição."}
                  active={service.isActive}
                  hiddenNotice={serviceHiddenMessage(service)}
                  onEdit={() => {
                    notice.clear();
                    router.push({
                      pathname: "/provider/services/edit",
                      params: { id: service.id },
                    });
                  }}
                  onToggle={() =>
                    result.api.updateService(service.id, {
                      isActive: !service.isActive,
                    })
                  }
                  onChanged={(message) => {
                    notice.success("services", message);
                    result.reload();
                  }}
                />
              ))}
              {group.category.isActive && (
                <TextButton
                  title={`+ Adicionar em ${group.category.name}`}
                  onPress={() => {
                    notice.clear();
                    router.push({
                      pathname: "/provider/services/edit",
                      params: { categoryId: group.category.id },
                    });
                  }}
                />
              )}
            </ServiceGroupCard>
          ))}
        </>
      )}
    </ScreenContainer>
  );
}
/** A hide by the Omini team: what it means for the provider, never the reason. */
function HiddenByTeam({ message }: { message: string }) {
  return (
    <View
      accessible
      accessibilityLiveRegion="polite"
      accessibilityLabel={`Oculto pela equipe Omini. ${message}`}
      style={[ui.card, ui.row, { alignItems: "flex-start" }]}
    >
      <Ionicons
        name="eye-off-outline"
        size={22}
        color={theme.colors.ink}
        accessible={false}
      />
      <View style={{ flex: 1, minWidth: 0, gap: theme.space.xxs }}>
        <Text style={ui.section}>Oculto pela equipe Omini</Text>
        <Text style={ui.text}>{message}</Text>
      </View>
    </View>
  );
}
/** One category: a compact summary that expands into its services. */
function ServiceGroupCard({
  group,
  open,
  onToggle,
  children,
}: {
  group: CategoryGroup<ProviderServiceRecord>;
  open: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  const { category, items, active } = group;
  const count = `${active} de ${items.length} ${items.length === 1 ? "ativo" : "ativos"}`;
  return (
    <View
      style={[
        ui.card,
        { gap: theme.space.xs, paddingVertical: theme.space.sm },
      ]}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${category.name}. ${items.length} ${items.length === 1 ? "serviço" : "serviços"}, ${count}.`}
        accessibilityHint={open ? "Recolhe os serviços" : "Mostra os serviços"}
        accessibilityState={{ expanded: open }}
        onPress={onToggle}
        style={({ pressed }) => [
          ui.row,
          { minHeight: 56, opacity: pressed ? 0.7 : 1 },
        ]}
      >
        <View
          style={{
            width: 44,
            height: 44,
            borderRadius: theme.radii.small,
            alignItems: "center",
            justifyContent: "center",
            backgroundColor: theme.colors.pale,
          }}
        >
          <Ionicons
            name={categoryIcon(category.slug)}
            size={22}
            color={theme.colors.ink}
            accessible={false}
          />
        </View>
        <View style={{ flex: 1, minWidth: 0, gap: theme.space.xxs }}>
          <Text accessibilityRole="header" style={ui.section}>
            {category.name}
          </Text>
          <Text style={ui.small}>
            {items.length} {items.length === 1 ? "serviço" : "serviços"} ·{" "}
            {count}
          </Text>
        </View>
        <Ionicons
          name={open ? "chevron-up" : "chevron-down"}
          size={20}
          color={theme.colors.ink}
          accessible={false}
        />
      </Pressable>
      {!open && (
        <Text style={ui.small} numberOfLines={1}>
          {items.map((s) => s.title).join(" · ")}
        </Text>
      )}
      {!category.isActive && (
        <Text style={ui.small}>
          Categoria indisponível no momento: estes serviços não aparecem para
          clientes.
        </Text>
      )}
      {open && children}
    </View>
  );
}
export function ProviderAreas() {
  const result = useOwnProvider();
  const notice = useProviderNotice("areas");
  return (
    <ScreenContainer>
      <ProviderHeader
        title="Onde atendo"
        subtitle="Cada cidade cadastrada será atendida integralmente."
        topic="areas"
        onBack={() => router.dismissTo("/provider")}
        back
      />
      <PrimaryButton
        title="Adicionar cidades"
        disabled={!result.data}
        onPress={() => {
          notice.clear();
          router.push("/provider/areas/edit", { withAnchor: true });
        }}
      />
      {!!notice.message && <Feedback message={notice.message} error={false} />}
      <RemoteStatus {...result} />
      {result.data && (
        <>
          {!result.data.areas.length && (
            <EmptyState
              title="Onde você pode ajudar?"
              description="Marque uma ou mais cidades. A cobertura inclui todo o município."
              icon="location-outline"
            />
          )}
          {result.data.areas.length > 0 && (
            <Text style={ui.small}>
              {plural(
                result.data.areas.length,
                "cidade cadastrada",
                "cidades cadastradas",
              )}
              {" · "}
              {plural(
                result.data.areas.filter((area) => area.isActive).length,
                "ativa",
                "ativas",
              )}
            </Text>
          )}
          {groupByState(result.data.areas).map((group) => (
            <View
              key={group.state}
              style={[ui.card, { gap: 0, paddingVertical: theme.space.sm }]}
            >
              <View style={[ui.row, { paddingBottom: theme.space.xs }]}>
                <View style={areaStyles.ufTile}>
                  <Text style={areaStyles.ufText}>{group.state}</Text>
                </View>
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text accessibilityRole="header" style={areaStyles.stateName}>
                    {group.name}
                  </Text>
                  <Text style={[ui.small, { fontSize: theme.type.caption }]}>
                    {plural(group.items.length, "cidade", "cidades")}
                  </Text>
                </View>
              </View>
              {group.items.map((area) => (
                <View key={area.id} style={areaStyles.divider}>
                  <ManagedItem
                    row
                    kind="area"
                    name={area.city}
                    label={`${area.city} — ${area.state}`}
                    description="Atendimento em toda a cidade"
                    active={area.isActive}
                    onEdit={() => {
                      notice.clear();
                      router.push({
                        pathname: "/provider/areas/edit",
                        params: { id: area.id },
                      });
                    }}
                    onToggle={() =>
                      result.api.updateArea(area.id, {
                        isActive: !area.isActive,
                      })
                    }
                    onChanged={(message) => {
                      notice.success("areas", message);
                      result.reload();
                    }}
                  />
                </View>
              ))}
            </View>
          ))}
        </>
      )}
    </ScreenContainer>
  );
}
function plural(n: number, one: string, many: string) {
  return `${n} ${n === 1 ? one : many}`;
}
const areaStyles = StyleSheet.create({
  ufTile: {
    width: 44,
    height: 44,
    borderRadius: theme.radii.small,
    backgroundColor: theme.colors.pale,
    alignItems: "center",
    justifyContent: "center",
  },
  ufText: {
    fontFamily: theme.fonts.bold,
    fontSize: theme.type.small,
    color: theme.colors.ink,
    letterSpacing: 0.5,
  },
  stateName: {
    fontFamily: theme.fonts.semibold,
    fontSize: theme.type.body,
    lineHeight: 22,
    color: theme.colors.ink,
  },
  divider: { borderTopWidth: 1, borderTopColor: theme.colors.border },
});
