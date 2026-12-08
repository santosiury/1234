import {
  cityLocation,
  FINAL_REQUEST_STATUSES,
  REQUEST_STATUS_LABELS,
  type CatalogCategory,
  type CityLocation,
  type PublicProvider,
  type ServiceRequestSummary,
} from "@omini/shared";
import { ProviderReviews } from "../reviews/ProviderReviews";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ComponentRef,
} from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import {
  Redirect,
  router,
  useFocusEffect,
  useLocalSearchParams,
} from "expo-router";
import {
  ActionRow,
  Header,
  ScreenContainer,
  SectionHeading,
  PrimaryButton,
  OminiInput,
  Avatar,
  ui,
} from "../components/ui";
import { useSession } from "../auth/session";
import { useRequestsApi } from "../requests/access";
import { FlowDialog } from "./provider/FlowUI";
import { useMode } from "../mode";
import { CatalogApi } from "./api";
import { useRemote } from "./hooks";
import { groupByCategory } from "./service-groups";
import { theme } from "../theme";
import { CityPicker } from "../location/CityPicker";
import {
  searchSuggestions,
  SearchSuggestionList,
  type SearchSuggestion,
} from "./search-suggestions";
import {
  categoryIcon,
  NoProviders,
  PublicProfessionalCard,
  RemoteStatus,
} from "./components";
const api = new CatalogApi();
const DEFAULT_LOCATION: CityLocation = { city: "Araranguá", state: "SC" };
const PAGE_SIZE = 10;
const SEARCH_DELAY_MS = 400;
type ResultsParams = {
  q?: string;
  category?: string;
  city?: string;
  state?: string;
};
function openResults(params: ResultsParams) {
  const clean = Object.fromEntries(
    Object.entries(params).filter(([, v]) => !!v),
  ) as ResultsParams;
  router.push({ pathname: "/catalog/results", params: clean });
}
/** City chip for the header; opens a full-screen dialog that always closes. */
function CityButton({
  location,
  onChange,
}: {
  location: CityLocation;
  onChange: (location: CityLocation) => void;
}) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<ComponentRef<typeof View>>(null);
  // Leaving the screen (tab, back, deep link) never keeps the dialog open.
  useFocusEffect(useCallback(() => () => setOpen(false), []));
  return (
    <>
      <Pressable
        ref={trigger}
        accessibilityRole="button"
        accessibilityLabel={`Cidade da busca: ${location.city} — ${location.state}. Alterar cidade`}
        onPress={() => setOpen(true)}
        style={({ pressed }) => [
          ui.row,
          {
            flexShrink: 1,
            gap: theme.space.xxs,
            minHeight: 44,
            paddingHorizontal: theme.space.sm,
            borderRadius: theme.radii.pill,
            borderWidth: 1,
            borderColor: theme.colors.border,
            backgroundColor: pressed ? theme.colors.pale : theme.colors.surface,
          },
        ]}
      >
        <Ionicons name="location-outline" size={16} color={theme.colors.ink} />
        <Text
          numberOfLines={1}
          style={[ui.small, { color: theme.colors.ink, flexShrink: 1 }]}
        >
          {location.city} — {location.state}
        </Text>
        <Ionicons name="chevron-down" size={14} color={theme.colors.ink} />
      </Pressable>
      <FlowDialog
        visible={open}
        title="Onde você precisa do serviço?"
        onClose={() => setOpen(false)}
        returnFocus={trigger}
      >
        {open && (
          <CityPicker
            label="Cidade da busca"
            value={null}
            onChange={(city) => {
              if (!city) return;
              onChange(cityLocation(city) ?? DEFAULT_LOCATION);
              setOpen(false);
            }}
          />
        )}
        <PrimaryButton
          secondary
          title="Cancelar"
          onPress={() => setOpen(false)}
        />
      </FlowDialog>
    </>
  );
}
function CategoryTile({
  category,
  onPress,
}: {
  category: CatalogCategory;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={category.name}
      onPress={onPress}
      style={({ pressed }) => [
        ui.card,
        {
          flexBasis: "30%",
          flexGrow: 1,
          minWidth: 96,
          minHeight: 112,
          justifyContent: "space-between",
          backgroundColor: pressed ? theme.colors.pale : theme.colors.surface,
        },
      ]}
    >
      <View
        style={{
          alignSelf: "flex-start",
          padding: theme.space.xs,
          backgroundColor: theme.colors.pale,
          borderRadius: theme.radii.small,
        }}
      >
        <Ionicons
          name={categoryIcon(category.slug)}
          size={24}
          color={theme.colors.ink}
        />
      </View>
      <Text
        style={{
          fontFamily: theme.fonts.semibold,
          fontSize: theme.type.small,
          lineHeight: 20,
          color: theme.colors.ink,
        }}
      >
        {category.name}
      </Text>
    </Pressable>
  );
}
/** Most recent open request of a signed-in client; hidden on any failure. */
function ActiveRequestCard() {
  const { state } = useSession();
  const enabled = !!state.user?.profiles.client;
  const requests = useRequestsApi();
  const [item, setItem] = useState<ServiceRequestSummary | null>(null);
  useFocusEffect(
    useCallback(() => {
      if (!enabled) {
        setItem(null);
        return;
      }
      let active = true;
      requests
        .list("client", { page: 1, pageSize: 10 })
        .then((page) => {
          if (!active) return;
          const open = page.items.find(
            (r) => !FINAL_REQUEST_STATUSES.includes(r.status),
          );
          setItem(open ?? null);
        })
        .catch(() => {
          if (active) setItem(null);
        });
      return () => {
        active = false;
      };
    }, [enabled, requests]),
  );
  if (!item) return null;
  return (
    <View style={ui.group}>
      <SectionHeading title="Sua solicitação" />
      <ActionRow
        title={item.serviceTitleSnapshot}
        description={`${REQUEST_STATUS_LABELS[item.status]} · ${item.providerNameSnapshot}`}
        icon="time-outline"
        onPress={() =>
          router.push({
            pathname: "/client/requests/[id]",
            params: { id: item.id },
          })
        }
      />
    </View>
  );
}
const steps = [
  {
    icon: "search-outline",
    title: "Escolha",
    text: "Encontre um profissional.",
  },
  {
    icon: "paper-plane-outline",
    title: "Solicite",
    text: "Descreva o que precisa.",
  },
  { icon: "star-outline", title: "Avalie", text: "Conte como foi." },
] as const;
export function CatalogHome() {
  const categories = useRemote(useCallback(() => api.categories(), []));
  const [text, setText] = useState("");
  const [suggesting, setSuggesting] = useState(false);
  const [location, setLocation] = useState<CityLocation>(DEFAULT_LOCATION);
  const search = () => {
    const q = text.trim();
    setSuggesting(false);
    if (q) openResults({ q, ...location });
  };
  const pick = (item: SearchSuggestion) => {
    setSuggesting(false);
    setText("");
    openResults(
      item.kind === "category"
        ? { category: item.category.id, ...location }
        : { q: item.label, category: item.category.id, ...location },
    );
  };
  return (
    <ScreenContainer>
      <Header
        title="De que você precisa hoje?"
        action={<CityButton location={location} onChange={setLocation} />}
      />
      <OminiInput
        icon="search-outline"
        accessibilityLabel="Buscar por nome ou serviço"
        value={text}
        onChangeText={(value) => {
          setText(value);
          setSuggesting(true);
        }}
        placeholder="Eletricista, reparo, nome…"
        maxLength={80}
        returnKeyType="search"
        onSubmitEditing={search}
        trailingAction={
          text.trim()
            ? {
                label: "Pesquisar",
                icon: "arrow-forward",
                onPress: search,
              }
            : undefined
        }
      />
      <SearchSuggestionList
        items={suggesting ? searchSuggestions(text, categories.data ?? []) : []}
        onPick={pick}
      />
      <RemoteStatus {...categories} />
      {!!categories.data?.length && (
        <View style={ui.group}>
          <SectionHeading title="Categorias" />
          <View style={ui.grid}>
            {categories.data.map((category) => (
              <CategoryTile
                key={category.id}
                category={category}
                onPress={() =>
                  openResults({ category: category.id, ...location })
                }
              />
            ))}
          </View>
        </View>
      )}
      <ActiveRequestCard />
      <View style={ui.group}>
        <SectionHeading title="Como funciona" />
        <View style={[ui.row, { alignItems: "stretch", gap: theme.space.xs }]}>
          {steps.map((step, index) => (
            <View
              key={step.title}
              style={[ui.card, { flex: 1, minWidth: 0, gap: theme.space.xxs }]}
            >
              <Ionicons name={step.icon} size={20} color={theme.colors.ink} />
              <Text style={[ui.small, { color: theme.colors.ink }]}>
                {index + 1}. {step.title}
              </Text>
              <Text style={ui.small}>{step.text}</Text>
            </View>
          ))}
        </View>
      </View>
    </ScreenContainer>
  );
}
export function CatalogResults() {
  const params = useLocalSearchParams<ResultsParams>();
  const { mode } = useMode();
  const categories = useRemote(useCallback(() => api.categories(), []));
  const [text, setText] = useState(params.q ?? "");
  const [suggesting, setSuggesting] = useState(false);
  const [q, setQ] = useState((params.q ?? "").trim());
  const [categoryId, setCategoryId] = useState(params.category ?? "");
  const [location, setLocation] = useState<CityLocation>(
    cityLocation({ city: params.city, state: params.state }) ??
      DEFAULT_LOCATION,
  );
  const [more, setMore] = useState({ key: "", page: 1 });
  const [attempt, setAttempt] = useState(0);
  const [list, setList] = useState<{
    key: string;
    items: PublicProvider[];
    total: number;
    loading: boolean;
    error: string;
  }>({ key: "", items: [], total: 0, loading: true, error: "" });
  useEffect(() => {
    const value = text.trim();
    if (value === q) return;
    const timer = setTimeout(() => setQ(value), SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [text, q]);
  const key = JSON.stringify([q, categoryId, location.city, location.state]);
  // A new query, category or city always starts again at the first page.
  const page = more.key === key ? more.page : 1;
  useEffect(() => {
    let active = true;
    setList((old) =>
      old.key === key && page > 1
        ? { ...old, loading: true, error: "" }
        : { key, items: [], total: 0, loading: true, error: "" },
    );
    api
      .providers({
        q: q || undefined,
        categoryId: categoryId || undefined,
        city: location.city,
        state: location.state,
        page,
        pageSize: PAGE_SIZE,
      })
      .then((data) => {
        if (!active) return;
        setList((old) => {
          const previous = old.key === key && page > 1 ? old.items : [];
          const seen = new Set(previous.map((p) => p.id));
          return {
            key,
            items: [...previous, ...data.items.filter((p) => !seen.has(p.id))],
            total: data.total,
            loading: false,
            error: "",
          };
        });
      })
      .catch((error) => {
        if (!active) return;
        setList((old) => ({
          ...old,
          loading: false,
          error:
            error instanceof Error
              ? error.message
              : "Não foi possível carregar. Tente novamente.",
        }));
      });
    return () => {
      active = false;
    };
  }, [key, q, categoryId, location.city, location.state, page, attempt]);
  if (mode !== "client") return <Redirect href="/" />;
  const selected = categories.data?.find((c) => c.id === categoryId);
  return (
    <ScreenContainer>
      <Header
        title={selected ? selected.name : "Profissionais"}
        back
        onBack={() =>
          router.canGoBack() ? router.back() : router.replace("/client")
        }
        action={<CityButton location={location} onChange={setLocation} />}
      />
      <OminiInput
        icon="search-outline"
        accessibilityLabel="Buscar por nome ou serviço"
        value={text}
        onChangeText={(value) => {
          setText(value);
          setSuggesting(true);
        }}
        placeholder="Eletricista, reparo, nome…"
        maxLength={80}
        returnKeyType="search"
        onSubmitEditing={() => {
          setSuggesting(false);
          setQ(text.trim());
        }}
      />
      <SearchSuggestionList
        items={suggesting ? searchSuggestions(text, categories.data ?? []) : []}
        onPick={(item) => {
          setSuggesting(false);
          setCategoryId(item.category.id);
          const term = item.kind === "service" ? item.label : "";
          setText(term);
          setQ(term);
        }}
      />
      {!!categories.data?.length && (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ gap: theme.space.xs }}
        >
          {categories.data.map((category) => {
            const active = category.id === categoryId;
            return (
              <Pressable
                key={category.id}
                accessibilityRole="button"
                accessibilityLabel={category.name}
                accessibilityHint={
                  active
                    ? "Remove o filtro de categoria"
                    : "Filtra por categoria"
                }
                accessibilityState={{ selected: active }}
                onPress={() => setCategoryId(active ? "" : category.id)}
                style={({ pressed }) => [
                  ui.row,
                  {
                    gap: theme.space.xxs,
                    minHeight: 44,
                    paddingHorizontal: theme.space.sm,
                    borderRadius: theme.radii.pill,
                    borderWidth: 1,
                    borderColor: active
                      ? theme.colors.ink
                      : theme.colors.border,
                    backgroundColor: active
                      ? theme.colors.accent
                      : theme.colors.surface,
                    opacity: pressed ? 0.7 : 1,
                  },
                ]}
              >
                <Ionicons
                  name={categoryIcon(category.slug)}
                  size={18}
                  color={theme.colors.ink}
                />
                <Text style={[ui.small, { color: theme.colors.ink }]}>
                  {category.name}
                </Text>
                {active && (
                  <Ionicons name="close" size={16} color={theme.colors.ink} />
                )}
              </Pressable>
            );
          })}
        </ScrollView>
      )}
      <RemoteStatus
        loading={
          !(list.error || categories.error) &&
          ((list.loading && page === 1) || categories.loading)
        }
        error={list.error || categories.error}
        reload={() => {
          if (categories.error) categories.reload();
          if (list.error) setAttempt((v) => v + 1);
        }}
      />
      {list.key === key && !list.error && !(list.loading && page === 1) && (
        <>
          <Text accessibilityLiveRegion="polite" style={ui.text}>
            {list.total} {list.total === 1 ? "profissional" : "profissionais"}
            {selected ? ` de ${selected.name}` : ""} em {location.city}
          </Text>
          {list.items.map((professional) => (
            <PublicProfessionalCard
              key={professional.id}
              professional={professional}
              location={location}
            />
          ))}
          {!list.items.length && <NoProviders />}
          {list.items.length < list.total && (
            <PrimaryButton
              secondary
              title="Ver mais profissionais"
              loading={list.loading}
              disabled={list.loading}
              onPress={() => setMore({ key, page: page + 1 })}
            />
          )}
        </>
      )}
    </ScreenContainer>
  );
}
export function CatalogDetail() {
  const { id, city, state } = useLocalSearchParams<{
    id: string;
    city?: string;
    state?: string;
  }>();
  const { mode } = useMode();
  return mode === "client" ? (
    <LoadedDetail id={id} location={cityLocation({ city, state })} />
  ) : (
    <Redirect href="/" />
  );
}
function LoadedDetail({
  id,
  location,
}: {
  id: string;
  location: CityLocation | null;
}) {
  const result = useRemote(useCallback(() => api.provider(id), [id]));
  const person = result.data;
  return (
    <ScreenContainer>
      <Header title="Conheça o profissional" back />
      <RemoteStatus {...result} />
      {person && (
        <>
          <View style={ui.darkCard}>
            <Avatar
              initials={person.professionalName
                .split(/\s+/)
                .map((p) => p[0])
                .slice(0, 2)
                .join("")
                .toUpperCase()}
              large
            />
            <Text style={[ui.title, ui.onDark]}>{person.professionalName}</Text>
            <Text style={[ui.text, ui.onDarkMuted]}>
              {person.bio || "Descrição não informada."}
            </Text>
          </View>
          <ProviderReviews providerId={person.id} />
          <SectionHeading title="Serviços oferecidos" />
          {groupByCategory(person.services).map((group) => (
            <View key={group.category.id} style={ui.card}>
              <Text accessibilityRole="header" style={ui.label}>
                {group.category.name.toLocaleUpperCase("pt-BR")}
              </Text>
              {group.items.map((service, index) => (
                <View
                  key={service.id}
                  style={{
                    gap: theme.space.xs,
                    ...(index > 0 && {
                      paddingTop: theme.space.sm,
                      borderTopWidth: 1,
                      borderTopColor: theme.colors.border,
                    }),
                  }}
                >
                  <Text style={ui.section}>{service.title}</Text>
                  {!!service.description && (
                    <Text style={ui.text}>{service.description}</Text>
                  )}
                </View>
              ))}
            </View>
          ))}
          <SectionHeading title="Áreas de atendimento" />
          {person.areas.map((area) => (
            <View key={area.id} style={ui.card}>
              <Text style={ui.section}>
                {area.city}/{area.state}
              </Text>
              <Text style={ui.text}>Atendimento em toda a cidade</Text>
            </View>
          ))}
          <PrimaryButton
            title="Solicitar serviço"
            onPress={() =>
              router.navigate({
                pathname: "/service-request/new",
                params: { providerId: person.id, ...(location ?? {}) },
              })
            }
          />
        </>
      )}
    </ScreenContainer>
  );
}
