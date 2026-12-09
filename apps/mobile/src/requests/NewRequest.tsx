import { ContactEditor } from "../contact/ContactForm";
import { useRequestUpdates } from "./notifications/provider";
import { useCallback, useRef, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { Redirect, router, useLocalSearchParams } from "expo-router";
import { randomUUID } from "expo-crypto";
import {
  hasPrivateRequestData,
  cityLocation,
  cityAreas,
  cityKey,
  type CityLocation,
  type CreateRequestInput,
  type PublicProvider,
} from "@omini/shared";
import { useSession } from "../auth/session";
import { AuthFailure } from "../auth/api";
import { useMode } from "../mode";
import {
  ScreenContainer,
  Header,
  EmptyState,
  PrimaryButton,
  TextButton,
  OminiInput,
  Feedback,
  ui,
} from "../components/ui";
import { theme } from "../theme";
import { CatalogApi } from "../marketplace/api";
import { useRemote } from "../marketplace/hooks";
import { categoryIcon, RemoteStatus } from "../marketplace/components";
import { groupByCategory } from "../marketplace/service-groups";
import { ProviderHeader, useFormExit } from "../marketplace/provider/FlowUI";
import { isRequestId, RequestsApi } from "./api";
import { pendingRequests, type PendingRequest } from "./pending";
import { useRequestFeedback } from "./feedback";
import { RequestRoleGate, useRequestsApi } from "./access";
import { Initials } from "./components";
const catalog = new CatalogApi();
const message = (error: unknown) =>
  error instanceof AuthFailure
    ? error.message
    : error instanceof Error
      ? error.message
      : "Não foi possível concluir. Tente novamente.";
export function NewRequestScreen() {
  const {
    providerId,
    serviceId,
    city,
    state: locationState,
  } = useLocalSearchParams<{
    providerId: string;
    serviceId?: string;
    city?: string;
    state?: string;
  }>();
  const location = cityLocation({ city, state: locationState });
  const { state } = useSession();
  const { mode, catalogSource, setMode, setCatalogSource } = useMode();
  if (!isRequestId(providerId))
    return (
      <ScreenContainer>
        <Header title="Serviço indisponível" back />
        <EmptyState
          title="Escolha um profissional"
          description="Abra um perfil no catálogo real para solicitar um serviço."
        />
      </ScreenContainer>
    );
  if (state.status === "loading") return null;
  if (!state.user)
    return (
      <Redirect
        href={{
          pathname: "/login",
          params: {
            requestProvider: providerId,
            ...(location
              ? { requestCity: location.city, requestState: location.state }
              : {}),
            ...(isRequestId(serviceId) ? { requestService: serviceId } : {}),
          },
        }}
      />
    );
  if (!state.user.profiles.client) return <RequestRoleGate role="client" />;
  if (mode !== "client" || catalogSource !== "real")
    return (
      <ScreenContainer>
        <Header title="Solicitar serviço real" />
        <Text style={ui.text}>
          Continue como cliente no catálogo real. Nenhuma solicitação será
          enviada sem sua confirmação.
        </Text>
        <PrimaryButton
          title="Continuar como cliente"
          onPress={() => {
            setMode("client");
            setCatalogSource("real");
          }}
        />
      </ScreenContainer>
    );
  return (
    <RequestLoader
      key={`${state.user.id}:${state.entryRevision}:${providerId}:${location ? cityKey(location) : ""}`}
      owner={state.user.id}
      providerId={providerId}
      serviceId={serviceId}
      location={location}
    />
  );
}
function RequestLoader({
  owner,
  providerId,
  serviceId,
  location,
}: {
  owner: string;
  providerId: string;
  serviceId?: string;
  location: CityLocation | null;
}) {
  const api = useRequestsApi();
  const { state } = useSession();
  const result = useRemote(
    useCallback(async () => {
      const pending = await pendingRequests.read(owner);
      return pending
        ? { pending, person: null }
        : { pending: null, person: await catalog.provider(providerId) };
    }, [owner, providerId]),
  );
  if (!result.data)
    return (
      <ScreenContainer>
        <ProviderHeader title="Solicitar serviço" topic="new-request" back />
        <RemoteStatus {...result} />
      </ScreenContainer>
    );
  return result.data.pending ? (
    <RecoverCreation pending={result.data.pending} owner={owner} api={api} />
  ) : !state.user?.contactReady ? (
    <ScreenContainer>
      <Header title="Atualize seu contato" back />
      <ContactEditor />
    </ScreenContainer>
  ) : result.data.person ? (
    <CreateForm
      person={result.data.person}
      owner={owner}
      api={api}
      initialService={serviceId}
      context={location}
    />
  ) : null;
}
export function PendingRequestHint({ owner }: { owner: string }) {
  const result = useRemote(
    useCallback(() => pendingRequests.read(owner), [owner]),
  );
  if (result.error)
    return (
      <View style={ui.card}>
        <Text style={ui.text}>
          Não foi possível conferir um possível envio pendente.
        </Text>
        <TextButton title="Tentar recuperar envio" onPress={result.reload} />
      </View>
    );
  return result.data ? (
    <View style={ui.card}>
      <Text style={ui.text}>
        Há um envio pendente de verificação. Confira antes de criar outra
        solicitação.
      </Text>
      <PrimaryButton
        title="Conferir envio pendente"
        onPress={() =>
          router.navigate({
            pathname: "/service-request/new",
            params: { providerId: result.data!.input.providerId },
          })
        }
      />
    </View>
  ) : null;
}
function RecoverCreation({
  pending,
  owner,
  api,
}: {
  pending: PendingRequest;
  owner: string;
  api: RequestsApi;
}) {
  const { manager, state: session } = useSession();
  const { monitor } = useRequestUpdates();
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const [rejected, setRejected] = useState(false);
  const lock = useRef(false),
    feedback = useRequestFeedback();
  const exit = useFormExit(false, busy, "/client/requests");
  async function recover() {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      const row = await api.byKey(pending.input.idempotencyKey).catch((e) => {
        if (e instanceof AuthFailure && e.status === 404)
          return api.create(pending.input);
        throw e;
      });
      await pendingRequests.clear(owner).catch(() => undefined);
      if (
        manager.state.user?.id !== owner ||
        manager.state.entryRevision !== session.entryRevision
      )
        return;
      feedback.confirm(owner, row.id, session.entryRevision ?? 0);
      void monitor?.refresh(true);
      exit.finish();
    } catch (e) {
      setError(message(e));
      if (
        e instanceof AuthFailure &&
        [400, 403].includes(e.status) &&
        e.code !== "ACCOUNT_CHANGED" &&
        e.code !== "CONTACT_REQUIRED"
      )
        setRejected(true);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  return (
    <ScreenContainer>
      <ProviderHeader
        title="Conferir envio pendente"
        topic="new-request"
        back
        onBack={exit.leave}
      />
      <Text style={ui.text}>
        A resposta do envio anterior não foi confirmada. Vamos localizar ou
        reenviar a mesma solicitação com o mesmo identificador, sem duplicá-la.
      </Text>
      <View style={ui.card}>
        <Text style={ui.text}>{pending.input.description}</Text>
        <Text style={ui.small}>
          {pending.input.city}/{pending.input.state}
        </Text>
      </View>
      {!!error && <Feedback message={error} />}
      <ContactEditor />
      <PrimaryButton
        title="Conferir e retomar envio"
        loading={busy}
        onPress={() => void recover()}
      />
      {rejected && (
        <TextButton
          title="Descartar envio não aceito"
          disabled={busy}
          onPress={() =>
            void pendingRequests
              .clear(owner)
              .then(() => {
                if (
                  manager.state.user?.id === owner &&
                  manager.state.entryRevision === session.entryRevision
                )
                  exit.finish();
              })
              .catch(() =>
                setError(
                  "Não foi possível limpar o envio com segurança. Tente novamente.",
                ),
              )
          }
        />
      )}
      {exit.dialog}
    </ScreenContainer>
  );
}
function CreateForm({
  person,
  owner,
  api,
  initialService,
  context,
}: {
  person: PublicProvider;
  owner: string;
  api: RequestsApi;
  initialService?: string;
  context: CityLocation | null;
}) {
  const { manager, state: session } = useSession();
  const { monitor } = useRequestUpdates();
  const selectedInitially = person.services.some((s) => s.id === initialService)
    ? initialService!
    : "";
  const cities = cityAreas(person.areas).filter((a) => a.isActive);
  const contextual = context
    ? cities.find((a) => cityKey(a) === cityKey(context))
    : undefined;
  const initialCity = contextual
    ? cityKey(contextual)
    : !context && cities.length === 1
      ? cityKey(cities[0])
      : "";
  const [selectedCity, setSelectedCity] = useState(initialCity);
  const location = cities.find((a) => cityKey(a) === selectedCity);
  const [service, setService] = useState(selectedInitially),
    [description, setDescription] = useState("");
  const [review, setReview] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const lock = useRef(false);
  const prepared = useRef<PendingRequest | null>(null),
    feedback = useRequestFeedback();
  const dirty =
    description !== "" ||
    service !== selectedInitially ||
    selectedCity !== initialCity;
  const exit = useFormExit(dirty, busy, "/client/requests");
  function prepare() {
    if (hasPrivateRequestData(description)) {
      setError(
        "Não informe endereço completo, documentos, telefone ou e-mail. Informe somente o trabalho necessário.",
      );
      return;
    }
    if (
      !person.services.some(
        (s) => s.id === service && s.isActive && s.category.isActive,
      ) ||
      description.trim().length < 10 ||
      description.trim().length > 1000 ||
      !location
    ) {
      setError(
        "Escolha o serviço e uma cidade atendida, e descreva o que precisa em 10 a 1000 caracteres.",
      );
      return;
    }
    setError("");
    setReview(true);
  }
  async function send() {
    if (lock.current || !location) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      const input: CreateRequestInput = prepared.current?.input ?? {
        providerId: person.id,
        providerServiceId: service,
        description: description.trim(),
        city: location.city,
        state: location.state,
        idempotencyKey: randomUUID(),
      };
      prepared.current = { input };
      await pendingRequests.write(owner, prepared.current);
      const row = await api.byKey(input.idempotencyKey).catch((e) => {
        if (e instanceof AuthFailure && e.status === 404)
          return api.create(input);
        throw e;
      });
      await pendingRequests.clear(owner).catch(() => undefined);
      if (
        manager.state.user?.id !== owner ||
        manager.state.entryRevision !== session.entryRevision
      )
        return;
      feedback.confirm(owner, row.id, session.entryRevision ?? 0);
      void monitor?.refresh(true);
      exit.finish();
    } catch (e) {
      setError(message(e));
      // A validation/business rejection is definitive. Unknown network/server/401 responses retain the journal/key.
      if (
        e instanceof AuthFailure &&
        [400, 403].includes(e.status) &&
        e.code !== "ACCOUNT_CHANGED" &&
        e.code !== "CONTACT_REQUIRED"
      ) {
        await pendingRequests.clear(owner).catch(() => undefined);
        prepared.current = null;
        setReview(false);
      }
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  const selected = person.services.find((s) => s.id === service);
  return (
    <ScreenContainer>
      <ProviderHeader
        title={review ? "Revise sua solicitação" : "Solicitar serviço"}
        topic="new-request"
        back
        onBack={() => {
          if (review && !busy && !prepared.current) setReview(false);
          else exit.leave();
        }}
      />
      <View style={[ui.card, ui.row, { gap: theme.space.sm }]}>
        <Initials name={person.professionalName} size={48} />
        <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
          <Text style={ui.label}>SOLICITAÇÃO PARA</Text>
          <Text style={ui.section}>{person.professionalName}</Text>
          {location && (
            <Text style={ui.small}>
              Atendimento em {location.city}, {location.state}
            </Text>
          )}
        </View>
      </View>
      {!review && (
        <>
          {context && !contextual && (
            <Feedback message="A cidade da busca não está entre as cidades atendidas. Escolha uma opção disponível antes de continuar." />
          )}
          {!contextual && cities.length > (context ? 0 : 1) && (
            <View
              style={ui.group}
              accessibilityRole="radiogroup"
              accessibilityLabel="Cidade de atendimento"
            >
              <Text style={ui.section}>Em qual cidade será o atendimento?</Text>
              {cities.map((item) => (
                <Pressable
                  key={cityKey(item)}
                  accessibilityRole="radio"
                  accessibilityLabel={`${item.city}, ${item.state}`}
                  accessibilityState={{
                    checked: selectedCity === cityKey(item),
                  }}
                  onPress={() => setSelectedCity(cityKey(item))}
                  style={[
                    ui.card,
                    {
                      minHeight: 48,
                      backgroundColor:
                        selectedCity === cityKey(item)
                          ? theme.colors.pale
                          : theme.colors.surface,
                    },
                  ]}
                >
                  <Text style={ui.text}>
                    {item.city}, {item.state}
                  </Text>
                </Pressable>
              ))}
            </View>
          )}
          {!cities.length && (
            <EmptyState
              title="Nenhuma cidade disponível"
              description="Confira o catálogo e escolha um profissional com atendimento ativo."
            />
          )}
        </>
      )}
      {review ? (
        <>
          <View style={[ui.card, { gap: theme.space.md }]}>
            <SummaryRow
              label="SERVIÇO"
              value={
                selected ? `${selected.title} · ${selected.category.name}` : ""
              }
            />
            <SummaryRow
              label="CIDADE"
              value={location ? `${location.city} — ${location.state}` : ""}
            />
            <SummaryRow
              label="O QUE PRECISA SER FEITO"
              value={description.trim()}
            />
          </View>
          <Text style={ui.small}>
            O prestador poderá aceitar ou recusar. Não há pagamento ou
            negociação de valores pelo aplicativo nesta etapa.
          </Text>
          <PrimaryButton
            title={
              prepared.current ? "Conferir e reenviar" : "Enviar solicitação"
            }
            loading={busy}
            onPress={() => void send()}
          />
          {!prepared.current && (
            <TextButton
              title="Corrigir informações"
              disabled={busy}
              onPress={() => setReview(false)}
            />
          )}
        </>
      ) : (
        <>
          <Text style={ui.section}>Qual serviço você precisa?</Text>
          <ServicePicker
            services={person.services}
            value={service}
            onChange={setService}
          />
          <OminiInput
            label="O que precisa ser feito?"
            accessibilityLabel="Descrição do atendimento"
            hint="De 10 a 1000 caracteres. Não informe telefone, e-mail, documentos ou endereço completo."
            multiline
            maxLength={1000}
            value={description}
            onChangeText={setDescription}
          />
          <PrimaryButton title="Revisar solicitação" onPress={prepare} />
        </>
      )}
      {!!error && <Feedback message={error} />}
      <TextButton
        title={prepared.current ? "Voltar às solicitações" : "Cancelar"}
        disabled={busy}
        onPress={exit.leave}
      />
      {exit.dialog}
    </ScreenContainer>
  );
}
/** Services grouped by category, like the provider panel; a category expands into radio rows. */
function ServicePicker({
  services,
  value,
  onChange,
}: {
  services: PublicProvider["services"];
  value: string;
  onChange: (id: string) => void;
}) {
  const groups = groupByCategory(services);
  const [open, setOpen] = useState<ReadonlySet<string>>(
    () =>
      new Set(
        groups
          .filter(
            (g) => groups.length === 1 || g.items.some((i) => i.id === value),
          )
          .map((g) => g.category.id),
      ),
  );
  return (
    <View
      accessibilityRole="radiogroup"
      accessibilityLabel="Serviço"
      style={ui.group}
    >
      {groups.map((group) => {
        const expanded = open.has(group.category.id);
        const chosen = group.items.find((item) => item.id === value);
        const count = `${group.items.length} ${group.items.length === 1 ? "serviço" : "serviços"}`;
        return (
          <View
            key={group.category.id}
            style={[
              ui.card,
              { gap: theme.space.xs, paddingVertical: theme.space.sm },
              chosen ? { borderColor: theme.colors.focus } : null,
            ]}
          >
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`${group.category.name}. ${count}${chosen ? `. Selecionado: ${chosen.title}` : ""}.`}
              accessibilityHint={
                expanded ? "Recolhe os serviços" : "Mostra os serviços"
              }
              accessibilityState={{ expanded }}
              onPress={() =>
                setOpen((old) => {
                  const next = new Set(old);
                  if (!next.delete(group.category.id))
                    next.add(group.category.id);
                  return next;
                })
              }
              style={({ pressed }) => [
                ui.row,
                { minHeight: 56, opacity: pressed ? 0.7 : 1 },
              ]}
            >
              <View style={pickerStyles.tile}>
                <Ionicons
                  name={categoryIcon(group.category.slug)}
                  size={22}
                  color={theme.colors.ink}
                  accessible={false}
                />
              </View>
              <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                <Text accessibilityRole="header" style={ui.section}>
                  {group.category.name}
                </Text>
                <Text
                  numberOfLines={1}
                  style={[
                    ui.small,
                    chosen
                      ? {
                          color: theme.colors.focus,
                          fontFamily: theme.fonts.semibold,
                        }
                      : null,
                  ]}
                >
                  {chosen ? `Selecionado: ${chosen.title}` : count}
                </Text>
              </View>
              <Ionicons
                name={expanded ? "chevron-up" : "chevron-down"}
                size={20}
                color={theme.colors.ink}
                accessible={false}
              />
            </Pressable>
            {expanded &&
              group.items.map((item) => {
                const checked = item.id === value;
                return (
                  <Pressable
                    key={item.id}
                    accessibilityRole="radio"
                    accessibilityLabel={item.title}
                    accessibilityHint={group.category.name}
                    accessibilityState={{ checked }}
                    onPress={() => onChange(item.id)}
                    style={({ pressed }) => [
                      pickerStyles.option,
                      checked ? pickerStyles.optionChecked : null,
                      { opacity: pressed ? 0.7 : 1 },
                    ]}
                  >
                    <Ionicons
                      name={checked ? "radio-button-on" : "radio-button-off"}
                      size={22}
                      color={checked ? theme.colors.focus : theme.colors.subtle}
                      accessible={false}
                    />
                    <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                      <Text style={pickerStyles.optionTitle}>{item.title}</Text>
                      {!!item.description && (
                        <Text style={ui.small} numberOfLines={2}>
                          {item.description}
                        </Text>
                      )}
                    </View>
                  </Pressable>
                );
              })}
          </View>
        );
      })}
    </View>
  );
}
function SummaryRow({ label, value }: { label: string; value: string }) {
  return (
    <View style={{ gap: 2 }}>
      <Text style={ui.label}>{label}</Text>
      <Text style={[ui.text, { color: theme.colors.ink }]}>{value}</Text>
    </View>
  );
}
const pickerStyles = StyleSheet.create({
  tile: {
    width: 44,
    height: 44,
    borderRadius: theme.radii.small,
    backgroundColor: theme.colors.pale,
    alignItems: "center",
    justifyContent: "center",
  },
  option: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: theme.space.sm,
    minHeight: 52,
    padding: theme.space.sm,
    borderRadius: theme.radii.medium,
    borderWidth: 1,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.background,
  },
  optionChecked: {
    borderColor: theme.colors.focus,
    backgroundColor: theme.colors.pale,
  },
  optionTitle: {
    fontFamily: theme.fonts.semibold,
    fontSize: theme.type.body,
    lineHeight: 22,
    color: theme.colors.ink,
  },
});
