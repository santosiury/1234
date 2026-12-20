import { ClientReputation } from "../reviews/ClientReputation";
import { RequestReviewPanel } from "../reviews/RequestReviewPanel";
import { RequestFinancePanel } from "../finance/RequestFinancePanel";
import { CancellationDialog } from "./CancellationDialog";
import { useMonitorRefresh } from "./useMonitorRefresh";
import { RequestContactPanel } from "../contact/RequestContactPanel";
import { useRequestUpdates, updateMessage } from "./notifications/provider";
import { useRequestsApi, RequestRoleGate } from "./access";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { theme } from "../theme";
import {
  Redirect,
  router,
  useLocalSearchParams,
  useFocusEffect,
} from "expo-router";
import { randomUUID } from "expo-crypto";
import {
  REQUEST_STATUS_LABELS,
  FINAL_REQUEST_STATUSES,
  CANCELLATION_EXECUTION_LABELS,
  type RequestAction,
  type RequestActionInput,
  type RequestParticipant,
  type RequestStatus,
  type RequestEventView,
  type ServiceRequestDetail,
} from "@omini/shared";
import { useSession } from "../auth/session";
import { AuthFailure } from "../auth/api";
import { useMode } from "../mode";
import {
  Header,
  ScreenContainer,
  PrimaryButton,
  TextButton,
  EmptyState,
  Feedback,
  FutureFeature,
  OminiInput,
  ui,
} from "../components/ui";
import { useRemote } from "../marketplace/hooks";
import { RemoteStatus } from "../marketplace/components";
import { FlowDialog, ProviderHeader } from "../marketplace/provider/FlowUI";
import { isRequestId } from "./api";
import { SafetyActions } from "../moderation/components";
import { useRequestFeedback } from "./feedback";
import { PendingRequestHint } from "./NewRequest";
import {
  InfoLine,
  Initials,
  RequestCard,
  RequestStatusFilter,
  StatusPill,
  requestDate,
} from "./components";
const errorMessage = (error: unknown) =>
  error instanceof AuthFailure
    ? error.message
    : "Não foi possível concluir. Tente novamente.";
function listPath(side: RequestParticipant) {
  return side === "client" ? "/client/requests" : "/provider/requests";
}
export function RequestListScreen({ side }: { side: RequestParticipant }) {
  const { state } = useSession();
  const { catalogSource } = useMode();
  const title =
    side === "client" ? "Suas solicitações" : "Solicitações recebidas";
  if (catalogSource === "demo")
    return (
      <ScreenContainer>
        <Header
          title={title}
          back={side === "provider"}
          onBack={
            side === "provider"
              ? () => router.dismissTo("/provider")
              : undefined
          }
        />
        <FutureFeature title="Nenhuma solicitação nesta demonstração" />
      </ScreenContainer>
    );
  if (state.status === "loading") return null;
  if (!state.user)
    return (
      <ScreenContainer>
        <Header title={title} />
        <EmptyState
          title="Entre para acompanhar"
          description="Suas solicitações reais ficam disponíveis na sua conta."
        />
        <PrimaryButton
          title="Entrar na minha conta"
          onPress={() =>
            router.push({
              pathname: "/login",
              params: {
                requestReturn: side === "client" ? "sent" : "received",
              },
            })
          }
        />
      </ScreenContainer>
    );
  if (!state.user.profiles[side]) return <RequestRoleGate role={side} />;
  return (
    <RequestList
      key={`${state.user.id}:${state.entryRevision}:${side}`}
      side={side}
    />
  );
}
function RequestList({ side }: { side: RequestParticipant }) {
  const { state: session } = useSession();
  const { monitor, state: updates } = useRequestUpdates();
  const api = useRequestsApi();
  const [page, setPage] = useState(1),
    [status, setStatus] = useState<RequestStatus>();
  const feedback = useRequestFeedback();
  const result = useRemote(
    useCallback(
      () => api.list(side, { page, pageSize: 10, status }),
      [api, side, page, status],
    ),
    true,
  );
  useMonitorRefresh(result.reload, updates.revision);
  const notice = updateMessage(updates, side);
  const total = result.data?.total ?? 0;
  const pages = result.data
    ? Math.max(1, Math.ceil(total / result.data.pageSize))
    : 1;
  return (
    <ScreenContainer>
      <ProviderHeader
        title={
          side === "client" ? "Suas solicitações" : "Solicitações recebidas"
        }
        topic="requests"
        back={side === "provider"}
        onBack={
          side === "provider" ? () => router.dismissTo("/provider") : undefined
        }
      />
      {side === "client" && feedback.sent && (
        <View style={[ui.card, listStyles.sent]}>
          <View style={[ui.row, { gap: theme.space.sm }]}>
            <View style={listStyles.sentIcon}>
              <Ionicons
                name="checkmark"
                size={20}
                color={theme.colors.onAccent}
              />
            </View>
            <Text
              accessibilityLiveRegion="polite"
              style={[ui.section, { flex: 1 }]}
            >
              Solicitação enviada!
            </Text>
          </View>
          <Text style={ui.text}>
            Seu pedido foi enviado ao profissional. Você poderá acompanhar as
            atualizações em Suas solicitações.
          </Text>
          <PrimaryButton
            title="Ver solicitação"
            onPress={() => {
              const id = feedback.sent?.id;
              if (!id) return;
              feedback.clear();
              router.push({
                pathname: "/client/requests/[id]",
                params: { id },
              });
            }}
          />
          <TextButton title="Entendi" onPress={feedback.clear} />
        </View>
      )}
      {side === "client" && session.user && (
        <PendingRequestHint owner={session.user.id} />
      )}
      {(!!notice || !!updates.error) && (
        <View style={listStyles.notice}>
          <Ionicons
            name={
              updates.error ? "alert-circle-outline" : "notifications-outline"
            }
            size={18}
            color={theme.colors.ink}
            accessible={false}
          />
          <Text
            accessibilityLiveRegion="polite"
            style={[ui.small, { flex: 1, color: theme.colors.ink }]}
          >
            {updates.error || notice}
          </Text>
          {!!updates.error && (
            <TextButton
              title="Atualizar avisos"
              onPress={() => void monitor?.refresh()}
            />
          )}
        </View>
      )}
      <RequestStatusFilter
        selected={status}
        onSelect={(value) => {
          setStatus(value);
          setPage(1);
        }}
      />
      <View style={listStyles.toolbar}>
        <Text style={listStyles.count}>
          {result.data
            ? `${total} ${total === 1 ? "solicitação" : "solicitações"}`
            : " "}
        </Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Atualizar solicitações"
          accessibilityState={{ busy: result.loading }}
          disabled={result.loading}
          onPress={() => {
            result.reload();
            void monitor?.refresh();
          }}
          style={({ pressed }) => [
            listStyles.refresh,
            pressed ? { backgroundColor: theme.colors.pale } : null,
          ]}
        >
          <Ionicons name="refresh" size={16} color={theme.colors.ink} />
          <Text style={listStyles.refreshText}>
            {result.loading ? "Atualizando…" : "Atualizar"}
          </Text>
        </Pressable>
      </View>
      <RemoteStatus {...result} loading={result.loading && !result.data} />
      {result.data && (
        <>
          {!result.data.items.length && (
            <EmptyState
              title="Nenhuma solicitação encontrada"
              description={
                status
                  ? "Nenhuma solicitação com este status. Escolha outro filtro."
                  : side === "client"
                    ? "Quando você solicitar um serviço, poderá acompanhar tudo por aqui."
                    : "As solicitações dos seus clientes aparecerão aqui."
              }
            />
          )}
          {result.data.items.map((row) => (
            <RequestCard
              key={row.id}
              row={row}
              onPress={() => {
                feedback.clear();
                router.push(
                  {
                    pathname:
                      side === "client"
                        ? "/client/requests/[id]"
                        : "/provider/requests/[id]",
                    params: { id: row.id },
                  },
                  { withAnchor: true },
                );
              }}
            />
          ))}
          {pages > 1 && (
            <View style={listStyles.pager}>
              <TextButton
                title="Página anterior"
                icon="chevron-back"
                disabled={page === 1}
                onPress={() => setPage((n) => n - 1)}
              />
              <Text style={listStyles.pageText}>
                {page} de {pages}
              </Text>
              <TextButton
                title="Próxima página"
                disabled={page >= pages}
                onPress={() => setPage((n) => n + 1)}
              />
            </View>
          )}
        </>
      )}
    </ScreenContainer>
  );
}
const listStyles = StyleSheet.create({
  sent: { gap: theme.space.sm, borderColor: theme.colors.focus },
  sentIcon: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: theme.colors.accent,
  },
  notice: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.space.xs,
    padding: theme.space.sm,
    borderRadius: theme.radii.small,
    backgroundColor: theme.colors.pale,
  },
  toolbar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  count: {
    fontFamily: theme.fonts.semibold,
    fontSize: theme.type.small,
    color: theme.colors.muted,
  },
  refresh: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    minHeight: 40,
    paddingHorizontal: theme.space.sm,
    borderRadius: theme.radii.pill,
    borderWidth: 1,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surface,
  },
  refreshText: {
    fontFamily: theme.fonts.semibold,
    fontSize: theme.type.small,
    color: theme.colors.ink,
  },
  pager: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  pageText: {
    fontFamily: theme.fonts.medium,
    fontSize: theme.type.small,
    color: theme.colors.muted,
  },
});
const actions: Record<
  RequestAction,
  { title: string; confirmation: string; description: string }
> = {
  accept: {
    title: "Aceitar",
    confirmation: "Aceitar solicitação?",
    description:
      "Ao aceitar, você demonstra interesse em atender e libera a consulta do contato autorizado. Combine o atendimento diretamente com o cliente antes de iniciar. Não há confirmação de preço pelo Omini.",
  },
  reject: {
    title: "Recusar",
    confirmation: "Recusar solicitação?",
    description:
      "O cliente será informado ao atualizar suas solicitações. Esta ação não poderá ser desfeita.",
  },
  start: {
    title: "Iniciar atendimento",
    confirmation: "Iniciar atendimento?",
    description:
      "Combine o atendimento com o cliente antes de iniciar. Caso seja necessário cancelar depois, será preciso informar a situação de execução.",
  },
  "propose-completion": {
    title: "Informar conclusão",
    confirmation: "Informar que terminou?",
    description:
      "O cliente precisará confirmar a conclusão ou informar o que ainda falta.",
  },
  "confirm-completion": {
    title: "Sim, confirmar conclusão",
    confirmation: "Confirmar conclusão?",
    description:
      "Confirme apenas se o serviço foi finalizado. Esta ação encerra a solicitação.",
  },
  reopen: {
    title: "Não, ainda precisa finalizar",
    confirmation: "O que ainda precisa finalizar?",
    description:
      "Explique o que falta. O atendimento voltará a ficar em andamento.",
  },
  cancel: {
    title: "Cancelar solicitação",
    confirmation: "Cancelar solicitação?",
    description:
      "Informe um motivo e confira a confirmação antes de encerrar esta solicitação.",
  },
};
export function RequestDetailScreen({ side }: { side: RequestParticipant }) {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { state } = useSession();
  const { catalogSource } = useMode();
  if (state.status === "loading") return null;
  if (!state.user)
    return (
      <Redirect
        href={{
          pathname: "/login",
          params: {
            requestId: isRequestId(id) ? id : undefined,
            requestSide: side,
          },
        }}
      />
    );
  if (!isRequestId(id) || catalogSource !== "real")
    return (
      <ScreenContainer>
        <Header title="Solicitação indisponível" back />
        <EmptyState
          title="Confira suas solicitações"
          description="Este endereço não está disponível."
        />
        <PrimaryButton
          title="Ver solicitações"
          onPress={() => router.dismissTo(listPath(side))}
        />
      </ScreenContainer>
    );
  return (
    <RequestDetail
      key={`${state.user.id}:${state.entryRevision}:${id}:${side}`}
      id={id}
      side={side}
    />
  );
}
function RequestDetail({ id, side }: { id: string; side: RequestParticipant }) {
  const api = useRequestsApi();
  const { monitor, state: updates } = useRequestUpdates();
  const { state: session } = useSession();
  const result = useRemote(
    useCallback(() => api.detail(id), [api, id]),
    true,
  );
  const [committed, setCommitted] = useState<ServiceRequestDetail | null>(null);
  // A confirmed POST is authoritative even if the following refresh is delayed.
  const row =
    committed && (!result.data || committed.version > result.data.version)
      ? committed
      : result.data;
  useFocusEffect(
    useCallback(() => {
      if (row && session.user) monitor?.viewed(row, session.user.id);
    }, [monitor, row, session.user?.id]),
  );
  const [history, setHistory] = useState(false);
  const [events, setEvents] = useState<RequestEventView[]>([]);
  const [historyBusy, setHistoryBusy] = useState(false),
    [historyError, setHistoryError] = useState("");
  const historyFlight = useRef(false);
  useEffect(() => {
    if (row)
      setEvents((old) =>
        [
          ...old,
          ...row.events.filter((item) => !old.some((e) => e.id === item.id)),
        ].sort((a, b) => a.version - b.version),
      );
    setHistoryError("");
  }, [row]);
  async function moreHistory() {
    if (historyFlight.current) return;
    historyFlight.current = true;
    setHistoryBusy(true);
    setHistoryError("");
    try {
      const page = await api.history(id, events.at(-1)?.version ?? 0);
      setEvents((old) => [
        ...old,
        ...page.items.filter((item) => !old.some((e) => e.id === item.id)),
      ]);
    } catch (e) {
      setHistoryError(errorMessage(e));
    } finally {
      historyFlight.current = false;
      setHistoryBusy(false);
    }
  }
  const [pending, setPending] = useState<{
      action: Exclude<RequestAction, "cancel">;
      input: RequestActionInput;
      submitted?: boolean;
    } | null>(null),
    [reason, setReason] = useState(""),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [message, setMessage] = useState("");
  const inFlight = useRef(false);
  const [cancellation, setCancellation] = useState<ServiceRequestDetail | null>(
    null,
  );
  useMonitorRefresh(
    result.reload,
    updates.revision,
    !busy && !pending && !cancellation,
  );
  function acceptedUpdate(updated: ServiceRequestDetail) {
    setCommitted(updated);
    if (session.user) monitor?.viewed(updated, session.user.id);
    void monitor?.refresh(true);
    result.reload();
  }
  function open(action: RequestAction) {
    if (
      !row ||
      busy ||
      result.loading ||
      !!result.error ||
      !row.allowedActions.includes(action) ||
      FINAL_REQUEST_STATUSES.includes(row.status)
    )
      return;
    setError("");
    setReason("");
    if (action === "cancel") {
      setCancellation(row);
      return;
    }
    setPending({
      action,
      input: { version: row.version, idempotencyKey: randomUUID() },
    });
  }
  const counterpart = row
    ? row.viewer === "client"
      ? row.providerNameSnapshot
      : row.clientNameSnapshot
    : "";
  async function submit() {
    if (!pending || inFlight.current) return;
    if (pending.action === "reopen" && reason.trim().length < 10) {
      setError("Explique o que falta, em pelo menos 10 caracteres.");
      return;
    }
    inFlight.current = true;
    setBusy(true);
    setError("");
    // Retain exact intent/key across uncertain responses, including the submitted reason.
    const input = pending.submitted
      ? pending.input
      : {
          ...pending.input,
          ...(reason.trim() ? { reason: reason.trim() } : {}),
        };
    setPending({ ...pending, input, submitted: true });
    try {
      const updated = await api.act(id, pending.action, input);
      acceptedUpdate(updated);
      setPending(null);
      setReason("");
      setMessage("Solicitação atualizada.");
    } catch (e) {
      setError(errorMessage(e));
      if (e instanceof AuthFailure && e.status === 400)
        setPending({ ...pending, submitted: false });
      if (e instanceof AuthFailure && e.status === 409) {
        setPending(null);
        result.reload();
      }
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }
  return (
    <ScreenContainer>
      <ProviderHeader
        title="Detalhes da solicitação"
        topic="requests"
        back
        onBack={() => router.dismissTo(listPath(side))}
      />
      {!!message && <Feedback message={message} error={false} />}
      {!!error && !pending && <Feedback message={error} />}
      <RemoteStatus {...result} loading={result.loading && !result.data} />
      {row && (
        <>
          <RequestSummary row={row} />
          <NextStep row={row}>
            {(FINAL_REQUEST_STATUSES.includes(row.status)
              ? []
              : row.allowedActions.filter((action) => action !== "cancel")
            ).map((action, index) => (
              <PrimaryButton
                key={action}
                secondary={index > 0}
                title={actions[action].title}
                disabled={busy || result.loading || !!result.error}
                onPress={() => open(action)}
              />
            ))}
          </NextStep>
          {row.viewer === "provider" && (
            <RequestContactPanel id={row.id} status={row.status} />
          )}
          <View style={[ui.card, { gap: theme.space.xs }]}>
            <Text style={ui.label}>
              {row.viewer === "client" ? "SEU PEDIDO" : "PEDIDO DO CLIENTE"}
            </Text>
            <Text style={[ui.text, { color: theme.colors.ink }]}>
              {row.description}
            </Text>
          </View>
          {row.status === "COMPLETED" && row.viewer === "provider" && (
            <RequestFinancePanel requestId={row.id} />
          )}
          {row.status === "COMPLETED" && (
            <RequestReviewPanel id={row.id} version={row.version} />
          )}
          {row.viewer === "provider" &&
            !["COMPLETED", "CANCELLED", "REJECTED"].includes(row.status) && (
              <ClientReputation requestId={row.id} />
            )}
          <SafetyActions
            key={`safety:${row.id}`}
            title="ALGUM PROBLEMA NESTE ATENDIMENTO?"
            report={{
              type: "REQUEST_USER",
              id: row.id,
              name: counterpart,
              asClient: row.viewer === "client",
            }}
            block={{
              input: { requestId: row.id },
              name: counterpart,
              label:
                row.viewer === "client"
                  ? "Bloquear profissional"
                  : "Bloquear cliente",
            }}
          />
          <TextButton
            title="Consultar histórico"
            icon="time-outline"
            expanded={history}
            onPress={() => setHistory((v) => !v)}
          />
          {history && (
            <View style={[ui.card, { gap: 0 }]}>
              <Text
                accessibilityRole="header"
                style={[ui.section, { marginBottom: theme.space.sm }]}
              >
                Histórico
              </Text>
              {events.map((event, index) => (
                <View key={event.id} style={detailStyles.timelineRow}>
                  <View style={detailStyles.timelineRail}>
                    <View
                      style={[
                        detailStyles.timelineDot,
                        index === events.length - 1
                          ? { backgroundColor: theme.colors.focus }
                          : null,
                      ]}
                    />
                    {index < events.length - 1 && (
                      <View style={detailStyles.timelineLine} />
                    )}
                  </View>
                  <View
                    style={{
                      flex: 1,
                      minWidth: 0,
                      gap: 2,
                      paddingBottom: theme.space.md,
                    }}
                  >
                    <Text style={detailStyles.timelineTitle}>
                      {REQUEST_STATUS_LABELS[event.newStatus]}
                    </Text>
                    <Text style={ui.small}>
                      {event.actor === row.viewer
                        ? "Você"
                        : event.actor === "client"
                          ? "Cliente"
                          : "Prestador"}{" "}
                      · {requestDate(event.occurredAt)}
                    </Text>
                    {!!event.reason && (
                      <Text style={[ui.small, { color: theme.colors.ink }]}>
                        {event.reason}
                      </Text>
                    )}
                    {!!event.executionContext && (
                      <Text style={ui.small}>
                        Situação informada:{" "}
                        {CANCELLATION_EXECUTION_LABELS[event.executionContext]}
                      </Text>
                    )}
                  </View>
                </View>
              ))}
              {!!historyError && <Feedback message={historyError} />}
              {events.length < row.eventTotal && (
                <PrimaryButton
                  secondary
                  title="Mostrar mais do histórico"
                  loading={historyBusy}
                  onPress={() => void moreHistory()}
                />
              )}
            </View>
          )}
          {!FINAL_REQUEST_STATUSES.includes(row.status) &&
            row.allowedActions.includes("cancel") && (
              <PrimaryButton
                variant="ghost"
                icon="close-circle-outline"
                title={actions.cancel.title}
                disabled={busy || result.loading || !!result.error}
                onPress={() => open("cancel")}
              />
            )}
        </>
      )}
      <TextButton
        title="Atualizar solicitação"
        icon="refresh"
        disabled={result.loading}
        onPress={() => {
          result.reload();
          void monitor?.refresh();
        }}
      />
      <FlowDialog
        visible={!!pending}
        title={
          pending ? actions[pending.action].confirmation : "Confirmar ação"
        }
        onClose={() => {
          if (!busy) setPending(null);
        }}
      >
        {pending && (
          <>
            <Text style={ui.text}>{actions[pending.action].description}</Text>
            {(pending.action === "reopen" || pending.action === "reject") && (
              <OminiInput
                label={
                  pending.action === "reopen"
                    ? "O que falta finalizar?"
                    : "Motivo (opcional)"
                }
                accessibilityLabel="Motivo da ação"
                hint="Não informe endereço completo, documentos ou contatos privados."
                multiline
                maxLength={500}
                editable={!busy && !pending.submitted}
                value={reason}
                onChangeText={setReason}
              />
            )}
            {!!error && <Feedback message={error} />}
            <PrimaryButton
              title={error ? "Tentar novamente" : actions[pending.action].title}
              loading={busy}
              onPress={() => void submit()}
            />
            <TextButton
              title="Voltar sem confirmar"
              disabled={busy}
              onPress={() => setPending(null)}
            />
          </>
        )}
      </FlowDialog>
      {cancellation && (
        <CancellationDialog
          request={cancellation}
          api={api}
          onClose={() => {
            setCancellation(null);
            result.reload();
          }}
          onSuccess={(updated) => {
            setCancellation(null);
            setMessage("Solicitação cancelada.");
            acceptedUpdate(updated);
          }}
          onInvalidated={(message) => {
            setCancellation(null);
            setError(message);
            result.reload();
          }}
        />
      )}
    </ScreenContainer>
  );
}
type Step = { label: string };
const STEPS: Step[] = [
  { label: "Pedido" },
  { label: "Aceite" },
  { label: "Execução" },
  { label: "Conclusão" },
];
/** Index of the current step; steps before it are done. COMPLETED marks all done. */
function stepIndex(status: RequestStatus) {
  switch (status) {
    case "REQUESTED":
      return 0;
    case "ACCEPTED":
      return 1;
    case "IN_PROGRESS":
      return 2;
    case "AWAITING_CONFIRMATION":
      return 3;
    case "COMPLETED":
      return 4;
    default:
      return -1;
  }
}
function RequestProgress({ status }: { status: RequestStatus }) {
  const current = stepIndex(status);
  if (current < 0) return null;
  const label =
    current >= STEPS.length
      ? "Todas as etapas concluídas"
      : `Etapa ${current + 1} de ${STEPS.length}: ${status === "AWAITING_CONFIRMATION" ? "aguardando confirmação" : STEPS[current].label}`;
  return (
    <View accessible accessibilityLabel={label} style={detailStyles.progress}>
      {STEPS.map((step, index) => {
        const done = index < current;
        const active = index === current;
        return (
          <View key={step.label} style={detailStyles.step}>
            <View style={detailStyles.stepTrack}>
              <View
                style={[
                  detailStyles.stepBar,
                  index === 0 ? { backgroundColor: "transparent" } : null,
                  index > 0 && index <= current
                    ? { backgroundColor: theme.colors.ink }
                    : null,
                ]}
              />
              <View
                style={[
                  detailStyles.stepDot,
                  done
                    ? {
                        backgroundColor: theme.colors.ink,
                        borderColor: theme.colors.ink,
                      }
                    : active
                      ? { borderColor: theme.colors.ink, borderWidth: 2 }
                      : null,
                ]}
              >
                {done ? (
                  <Ionicons
                    name="checkmark"
                    size={13}
                    color={theme.colors.accent}
                  />
                ) : active ? (
                  <View style={detailStyles.stepCore} />
                ) : null}
              </View>
              <View
                style={[
                  detailStyles.stepBar,
                  index === STEPS.length - 1
                    ? { backgroundColor: "transparent" }
                    : null,
                  index < current
                    ? { backgroundColor: theme.colors.ink }
                    : null,
                ]}
              />
            </View>
            <Text
              numberOfLines={2}
              style={[
                detailStyles.stepLabel,
                done || active
                  ? {
                      color: theme.colors.ink,
                      fontFamily: theme.fonts.semibold,
                    }
                  : null,
              ]}
            >
              {active && status === "AWAITING_CONFIRMATION"
                ? "Confirmação"
                : step.label}
            </Text>
          </View>
        );
      })}
    </View>
  );
}
function RequestSummary({ row }: { row: ServiceRequestDetail }) {
  const other =
    row.viewer === "client" ? row.providerNameSnapshot : row.clientNameSnapshot;
  return (
    <View style={[ui.card, theme.shadow, { gap: theme.space.md }]}>
      <View style={[ui.row, { justifyContent: "space-between" }]}>
        <StatusPill status={row.status} />
        <Text style={[ui.small, { fontSize: theme.type.caption }]}>
          Enviada em {requestDate(row.createdAt)}
        </Text>
      </View>
      <Text accessibilityRole="header" style={detailStyles.title}>
        {row.serviceTitleSnapshot}
      </Text>
      <View style={[ui.row, { gap: theme.space.sm }]}>
        <Initials name={other} />
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={ui.label}>
            {row.viewer === "client" ? "PROFISSIONAL" : "CLIENTE"}
          </Text>
          <Text style={detailStyles.person}>{other}</Text>
        </View>
      </View>
      <InfoLine icon="location-outline">{`${row.city} — ${row.state}`}</InfoLine>
      <RequestProgress status={row.status} />
    </View>
  );
}
function nextStepCopy(row: ServiceRequestDetail): {
  title: string;
  text: string;
} {
  const client = row.viewer === "client";
  switch (row.status) {
    case "REQUESTED":
      return client
        ? {
            title: "Aguardando o profissional",
            text: "O profissional vai aceitar ou recusar sua solicitação. Você será avisado aqui.",
          }
        : {
            title: "Nova solicitação",
            text: "Leia o pedido abaixo. Ao aceitar, o contato autorizado do cliente é liberado para vocês combinarem o atendimento.",
          };
    case "ACCEPTED":
      return client
        ? {
            title: "Solicitação aceita",
            text: "O profissional pode entrar em contato para combinar data e detalhes.",
          }
        : {
            title: "Combine e inicie o atendimento",
            text: "Fale com o cliente pelo contato abaixo. Quando começar o serviço, toque em Iniciar atendimento.",
          };
    case "IN_PROGRESS":
      return client
        ? {
            title: "Atendimento em andamento",
            text: "Quando o profissional terminar, você confirma a conclusão aqui.",
          }
        : {
            title: "Atendimento em andamento",
            text: "Quando terminar, informe a conclusão para o cliente confirmar.",
          };
    case "AWAITING_CONFIRMATION":
      return client
        ? {
            title: "O serviço foi concluído?",
            text: "Confirme somente se tudo foi finalizado. Se ainda falta algo, informe o motivo.",
          }
        : {
            title: "Aguardando confirmação do cliente",
            text: "A solicitação será concluída quando o cliente confirmar.",
          };
    case "COMPLETED":
      return {
        title: "Atendimento concluído",
        text: "Obrigado por usar o Omini. Você pode avaliar o atendimento abaixo.",
      };
    case "REJECTED":
      return {
        title: "Solicitação recusada",
        text: client
          ? "O profissional não pôde atender. Você pode buscar outro profissional no catálogo."
          : "Você recusou esta solicitação.",
      };
    default:
      return {
        title: "Solicitação cancelada",
        text: "Esta solicitação foi encerrada. Consulte o histórico para ver o motivo.",
      };
  }
}
function NextStep({
  row,
  children,
}: {
  row: ServiceRequestDetail;
  children: ReactNode;
}) {
  const copy = nextStepCopy(row);
  const final = FINAL_REQUEST_STATUSES.includes(row.status);
  return (
    <View
      style={[
        ui.card,
        { gap: theme.space.sm },
        final ? null : detailStyles.nextActive,
      ]}
    >
      <Text style={ui.label}>{final ? "SITUAÇÃO" : "PRÓXIMO PASSO"}</Text>
      <Text style={ui.section}>{copy.title}</Text>
      <Text style={ui.text}>{copy.text}</Text>
      {children}
    </View>
  );
}
const detailStyles = StyleSheet.create({
  title: {
    fontFamily: theme.fonts.bold,
    fontSize: 24,
    lineHeight: 30,
    letterSpacing: -0.6,
    color: theme.colors.ink,
  },
  person: {
    fontFamily: theme.fonts.semibold,
    fontSize: theme.type.body,
    lineHeight: 22,
    color: theme.colors.ink,
  },
  progress: {
    flexDirection: "row",
    paddingTop: theme.space.sm,
    borderTopWidth: 1,
    borderTopColor: theme.colors.border,
  },
  step: { flex: 1, alignItems: "center", gap: 6 },
  stepTrack: {
    flexDirection: "row",
    alignItems: "center",
    alignSelf: "stretch",
  },
  stepBar: { flex: 1, height: 2, backgroundColor: theme.colors.border },
  stepDot: {
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 1.5,
    borderColor: theme.colors.inputBorder,
    backgroundColor: theme.colors.surface,
    alignItems: "center",
    justifyContent: "center",
  },
  stepCore: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: theme.colors.ink,
  },
  stepLabel: {
    fontFamily: theme.fonts.regular,
    fontSize: theme.type.caption,
    lineHeight: 16,
    textAlign: "center",
    color: theme.colors.subtle,
  },
  nextActive: {
    borderColor: theme.colors.focus,
    backgroundColor: theme.colors.pale,
  },
  timelineRow: { flexDirection: "row", gap: theme.space.sm },
  timelineRail: { width: 12, alignItems: "center" },
  timelineDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
    marginTop: 6,
    backgroundColor: theme.colors.ink,
  },
  timelineLine: {
    flex: 1,
    width: 2,
    marginTop: 4,
    backgroundColor: theme.colors.border,
  },
  timelineTitle: {
    fontFamily: theme.fonts.semibold,
    fontSize: theme.type.body,
    lineHeight: 22,
    color: theme.colors.ink,
  },
});
