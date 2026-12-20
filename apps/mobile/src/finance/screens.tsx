import { useCallback, useRef, useState, type ReactNode } from "react";
import { Pressable, Text, View } from "react-native";
import { router, useLocalSearchParams } from "expo-router";
import { randomUUID } from "expo-crypto";
import Ionicons from "@expo/vector-icons/Ionicons";
import {
  FINANCE_ACTION_LABELS,
  FINANCE_CATEGORIES,
  FINANCE_CATEGORY_LABELS,
  FINANCE_CLIENT_NAME_MAX,
  FINANCE_DESCRIPTION_MAX,
  FINANCE_INSTALLMENTS_MAX,
  FINANCE_JOB_NAME_MAX,
  FINANCE_INSTALLMENTS_MIN,
  FINANCE_PAYMENT_METHODS,
  FINANCE_PAYMENT_METHOD_LABELS,
  FINANCE_SUPPLIER_NAME_MAX,
  FINANCE_TRASH_DAYS,
  addDays,
  addMonths,
  financeEntryProblems,
  financeJobNameProblem,
  financeStatusLabel,
  formatBrl,
  formatFinanceDate,
  formatFinanceMonth,
  isFinanceMonth,
  monthOf,
  normalizeFinanceText,
  percentChange,
  splitInstallments,
  type FinanceCategory,
  type FinanceClient,
  type FinanceEntry,
  type FinanceEntryDetail,
  type FinanceEntryInput,
  type FinanceKind,
  type FinancePaymentMethod,
  type FinanceLinkableRequest,
  type FinanceProblems,
  type FinanceServiceSummary,
  type FinanceStatus,
  type FinanceSummary,
} from "@omini/shared";
import { useSession } from "../auth/session";
import { AuthFailure } from "../auth/api";
import { useRemote } from "../marketplace/hooks";
import { useRequestsApi } from "../requests/access";
import { isRequestId } from "../requests/api";
import {
  EmptyState,
  Feedback,
  OminiInput,
  PrimaryButton,
  ScreenContainer,
  SectionHeading,
  TextButton,
  ui,
} from "../components/ui";
import { theme } from "../theme";
import {
  AmountField,
  BillCard,
  Choices,
  DateField,
  EntryRow,
  FinanceHeader,
  Money,
  NO_SERVICE,
  SelectField,
  UNSET_SERVICE,
  ServicePicker,
  Sheet,
  ToggleHeader,
  daysFrom,
  useFinanceApi,
  type ServiceLink,
} from "./components";
import { deviceToday, setUndo, useUndo, useValuesHidden } from "./state";
import type { EntryContent, InstallmentsInput } from "./api";
import { ClientField, ClientSheet, documentText } from "./clients";
import { ReceiptLink, ReceiptNotice } from "./receipts";

const SUMMARY = "/provider/finance";
const failure = (error: unknown) =>
  error instanceof AuthFailure
    ? error.message
    : "Não foi possível concluir. Tente novamente.";
const back = () => router.dismissTo(SUMMARY);
/** Leaves the form to wherever it was opened from (summary or a request). */
const leave = () => (router.canGoBack() ? router.back() : back());
const openEntry = (params: { id?: string; kind?: FinanceKind }) =>
  router.push({ pathname: "/provider/finance/edit", params });
const openBills = (tab: "receive" | "pay") =>
  router.push({ pathname: "/provider/finance/receivables", params: { tab } });
const openServices = () => router.push("/provider/finance/services");
const openClients = () => router.push("/provider/finance/clients");
const openIssuer = () => router.push("/provider/finance/issuer");
const openOverdue = () => router.push("/provider/finance/overdue");
const openCompare = (month: string) =>
  router.push({ pathname: "/provider/finance/compare", params: { month } });
/** Both kinds of service open their finance screen: what came in, went out and was left. */
const openService = (service: Pick<FinanceServiceSummary, "type" | "id">) =>
  router.push({
    pathname: "/provider/finance/service",
    params: service.type === "REQUEST" ? { requestId: service.id } : { jobId: service.id },
  });
/** A Brasília calendar date for an instant the API returned. */
const dateOf = (instant: string) => deviceToday(new Date(instant));

/** Several pages of the month, loaded together so a refresh keeps them. */
async function monthEntries(
  api: ReturnType<typeof useFinanceApi>,
  month: string,
  pages: number,
) {
  const items: FinanceEntry[] = [];
  let next: number | null = 1;
  while (next !== null && next <= pages) {
    const page = await api.list(month, next);
    items.push(...page.items);
    next = page.nextPage;
  }
  return { items, more: next !== null };
}

// ---------------------------------------------------------------- summary

export function FinanceSummaryScreen() {
  const { state } = useSession();
  const api = useFinanceApi();
  const current = monthOf(deviceToday());
  const [month, setMonth] = useState(current);
  const [pages, setPages] = useState(1);
  const [showEntries, setShowEntries] = useState(false);
  const result = useRemote(
    useCallback(
      async () => {
        const [summary, list] = await Promise.all([
          api.summary(month),
          monthEntries(api, month, pages),
        ]);
        return { summary, ...list };
      },
      [api, month, pages],
    ),
    true,
  );
  const data = result.data;
  const today = data?.summary.today ?? deviceToday();
  function changeMonth(delta: number) {
    setPages(1);
    setMonth((value) => addMonths(value, delta));
  }
  return (
    <ScreenContainer>
      <FinanceHeader
        title="Finanças"
        subtitle="Quanto entrou, quanto saiu e o que falta receber ou pagar. Só você vê."
        onBack={() => router.dismissTo("/provider")}
      />
      <UndoBanner ownerId={state.user?.id} onRestored={result.reload} />
      <View style={[ui.row, { justifyContent: "space-between" }]}>
        <RoundButton
          icon="chevron-back"
          label={`Mês anterior, ${formatFinanceMonth(addMonths(month, -1))}`}
          onPress={() => changeMonth(-1)}
        />
        <Text
          accessibilityRole="header"
          style={[ui.section, { flex: 1, textAlign: "center" }]}
        >
          {capitalize(formatFinanceMonth(month))}
        </Text>
        <RoundButton
          icon="chevron-forward"
          label={`Próximo mês, ${formatFinanceMonth(addMonths(month, 1))}`}
          disabled={month >= current}
          onPress={() => changeMonth(1)}
        />
      </View>
      <View style={ui.row}>
        <View style={{ flex: 1 }}>
          <PrimaryButton
            title="Ganho"
            icon="add"
            onPress={() => openEntry({ kind: "INCOME" })}
          />
        </View>
        <View style={{ flex: 1 }}>
          <PrimaryButton
            title="Gasto"
            icon="remove"
            variant="dark"
            onPress={() => openEntry({ kind: "EXPENSE" })}
          />
        </View>
      </View>
      {result.error && !data && (
        <>
          <Feedback message={result.error} />
          <PrimaryButton title="Tentar novamente" secondary onPress={result.reload} />
        </>
      )}
      {!data && result.loading && <Text style={ui.small}>Carregando…</Text>}
      {data && (
        <>
          {result.error && <Feedback message={result.error} />}
          <Totals summary={data.summary} />
          <OpenBand
            title="A receber"
            empty="Nada pendente"
            cents={data.summary.pendingCents}
            count={data.summary.pendingCount}
            overdue={data.summary.overdueCount}
            hint="Abre a lista do que falta receber"
            onPress={() => openBills("receive")}
          />
          {data.summary.overdueCount > 0 && (
            <NavCard
              icon="alert-circle-outline"
              danger
              title="Clientes em atraso"
              detail={`${data.summary.overdueCount} ${data.summary.overdueCount === 1 ? "valor atrasado" : "valores atrasados"}. Veja quem deve e marque quando pagar.`}
              hint="Abre a lista de clientes que passaram da data de pagar"
              onPress={openOverdue}
            />
          )}
          <OpenBand
            title="A pagar"
            empty="Nenhuma conta"
            cents={data.summary.payableCents}
            count={data.summary.payableCount}
            overdue={data.summary.overduePayableCount}
            hint="Abre a lista do que falta pagar"
            onPress={() => openBills("pay")}
          />
          <NavCard
            icon="briefcase-outline"
            title="Serviços"
            detail="Quanto sobrou em cada serviço"
            hint="Abre a lista de serviços com o que recebeu e gastou em cada um"
            onPress={openServices}
          />
          <NavCard
            icon="people-outline"
            title="Clientes"
            detail="Nome e CPF ou CNPJ de quem você atende"
            hint="Abre a lista de clientes para cadastrar ou corrigir"
            onPress={openClients}
          />
          <NavCard
            icon="receipt-outline"
            title="Dados do recibo"
            detail="Seu nome e cidade nos recibos que você entrega"
            hint="Abre o seu nome, CPF ou CNPJ e cidade que aparecem nos recibos"
            onPress={openIssuer}
          />
          <Categories summary={data.summary} />
          <NavCard
            icon="stats-chart-outline"
            title="Comparação"
            detail={`${capitalize(formatFinanceMonth(month))} perto de ${formatFinanceMonth(addMonths(month, -1))} e o ano todo`}
            hint="Abre a comparação com o mês anterior e o total do ano"
            onPress={() => openCompare(month)}
          />
          {data.items.length === 0 ? (
            <>
              <SectionHeading title="Lançamentos do mês" />
              <EmptyState
                icon="wallet-outline"
                title="Nada anotado neste mês"
                description="Toque em Ganho quando receber por um serviço e em Gasto quando comprar material, abastecer ou pagar uma taxa."
              />
            </>
          ) : (
            <ToggleHeader
              title="Lançamentos do mês"
              detail={`${data.more ? "Mais de " : ""}${data.items.length} ${data.items.length === 1 ? "lançamento" : "lançamentos"}`}
              open={showEntries}
              onToggle={() => setShowEntries((value) => !value)}
            />
          )}
          {showEntries &&
            data.items.map((entry) => (
              <EntryRow
                key={entry.id}
                entry={entry}
                today={today}
                onPress={() => openEntry({ id: entry.id })}
              />
            ))}
          {showEntries && data.more && (
            <PrimaryButton
              title="Mostrar mais lançamentos"
              secondary
              loading={result.loading}
              onPress={() => setPages((value) => value + 1)}
            />
          )}
        </>
      )}
      <TextButton
        title="Excluídos recentemente"
        icon="trash-outline"
        onPress={() => router.push("/provider/finance/trash")}
      />
    </ScreenContainer>
  );
}

const capitalize = (value: string) => value.charAt(0).toUpperCase() + value.slice(1);

function RoundButton({
  icon,
  label,
  onPress,
  disabled = false,
}: {
  icon: "chevron-back" | "chevron-forward";
  label: string;
  onPress: () => void;
  disabled?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => ({
        minWidth: 48,
        minHeight: 48,
        alignItems: "center",
        justifyContent: "center",
        borderRadius: theme.radii.pill,
        borderWidth: 1,
        borderColor: theme.colors.border,
        backgroundColor: theme.colors.surface,
        opacity: disabled ? 0.35 : pressed ? 0.7 : 1,
      })}
    >
      <Ionicons name={icon} size={22} color={theme.colors.ink} accessible={false} />
    </Pressable>
  );
}

function Totals({ summary }: { summary: FinanceSummary }) {
  return (
    <View style={ui.darkCard}>
      <Text style={[ui.label, ui.onDarkMuted]}>SALDO DO MÊS</Text>
      <Money
        cents={summary.balanceCents}
        style={[ui.title, ui.onDark, { letterSpacing: -1 }]}
      />
      <View style={[ui.row, { alignItems: "flex-start" }]}>
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={[ui.small, ui.onDarkMuted]}>Recebido</Text>
          <Money
            cents={summary.receivedCents}
            style={[ui.text, { color: theme.colors.accent, fontFamily: theme.fonts.semibold }]}
          />
        </View>
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={[ui.small, ui.onDarkMuted]}>Gastos</Text>
          <Money
            cents={summary.expenseCents}
            style={[ui.text, ui.onDark, { fontFamily: theme.fonts.semibold }]}
          />
        </View>
      </View>
    </View>
  );
}

/** "A receber" / "A pagar": what is still open, with overdue highlighted. */
function OpenBand({
  title,
  empty,
  cents,
  count,
  overdue: late,
  hint,
  onPress,
}: {
  title: string;
  empty: string;
  cents: number;
  count: number;
  overdue: number;
  hint: string;
  onPress: () => void;
}) {
  const overdue = late > 0;
  const values = (n: number) => `${n} ${n === 1 ? "valor" : "valores"}`;
  const lateText = (n: number) => `${n} ${n === 1 ? "atrasado" : "atrasados"}`;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={
        count === 0
          ? `${title}: nenhum valor pendente`
          : `${title}: ${values(count)}${overdue ? `, ${lateText(late)}` : ""}`
      }
      accessibilityHint={hint}
      onPress={onPress}
      style={({ pressed }) => [
        ui.card,
        overdue && { borderColor: theme.colors.danger, backgroundColor: theme.colors.dangerSurface },
        { opacity: pressed ? 0.7 : 1 },
      ]}
    >
      <View style={[ui.row, { justifyContent: "space-between" }]}>
        <View style={[ui.row, { flex: 1 }]}>
          <Ionicons
            name={overdue ? "alert-circle-outline" : "time-outline"}
            size={24}
            color={overdue ? theme.colors.danger : theme.colors.ink}
            accessible={false}
          />
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={[ui.text, { color: theme.colors.ink, fontFamily: theme.fonts.semibold }]}>
              {title}
            </Text>
            <Text style={[ui.small, overdue && { color: theme.colors.danger }]}>
              {count === 0 ? empty : overdue ? `${lateText(late)} de ${count}` : values(count)}
            </Text>
          </View>
        </View>
        <Money
          cents={cents}
          style={[ui.text, { color: theme.colors.ink, fontFamily: theme.fonts.semibold }]}
        />
      </View>
    </Pressable>
  );
}

/** A row that opens another finance screen. */
function NavCard({
  icon,
  title,
  detail,
  hint,
  danger = false,
  onPress,
}: {
  icon: "briefcase-outline" | "stats-chart-outline" | "people-outline" | "alert-circle-outline" | "receipt-outline";
  title: string;
  detail: string;
  hint: string;
  /** Something late: red border, like "A receber" with overdue values. */
  danger?: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${title}. ${detail}`}
      accessibilityHint={hint}
      onPress={onPress}
      style={({ pressed }) => [
        ui.card,
        danger && { borderColor: theme.colors.danger, backgroundColor: theme.colors.dangerSurface },
        { opacity: pressed ? 0.7 : 1 },
      ]}
    >
      <View style={ui.row}>
        <Ionicons name={icon} size={24} color={danger ? theme.colors.danger : theme.colors.ink} accessible={false} />
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={[ui.text, { color: theme.colors.ink, fontFamily: theme.fonts.semibold }]}>
            {title}
          </Text>
          <Text style={[ui.small, danger && { color: theme.colors.danger }]}>{detail}</Text>
        </View>
        <Ionicons name="chevron-forward" size={20} color={theme.colors.ink} accessible={false} />
      </View>
    </Pressable>
  );
}

function Categories({ summary }: { summary: FinanceSummary }) {
  const [open, setOpen] = useState(false);
  const rows = summary.expensesByCategory.filter((row) => row.cents > 0);
  if (rows.length === 0) return null;
  const max = Math.max(...rows.map((row) => row.cents));
  return (
    <View style={ui.card}>
      <ToggleHeader
        title="Para onde foram os gastos"
        detail={`${rows.length} ${rows.length === 1 ? "tipo de gasto" : "tipos de gasto"}`}
        open={open}
        onToggle={() => setOpen((value) => !value)}
      />
      {open && rows.map((row) => (
        <View key={row.category} style={{ gap: theme.space.xxs }}>
          <View style={[ui.row, { justifyContent: "space-between" }]}>
            <Text style={[ui.small, { flex: 1, color: theme.colors.ink }]}>
              {FINANCE_CATEGORY_LABELS[row.category]}
            </Text>
            <Money cents={row.cents} style={[ui.small, { color: theme.colors.ink }]} />
          </View>
          <View
            accessible={false}
            style={{ height: 8, borderRadius: 4, backgroundColor: theme.colors.background }}
          >
            <View
              style={{
                height: 8,
                borderRadius: 4,
                width: `${Math.max(3, Math.round((row.cents * 100) / max))}%`,
                backgroundColor: theme.colors.ink,
              }}
            />
          </View>
        </View>
      ))}
    </View>
  );
}

function Line({ label, cents, note }: { label: string; cents: number; note?: string }) {
  return (
    <View style={[ui.row, { justifyContent: "space-between" }]}>
      <Text style={[ui.text, { flex: 1, color: theme.colors.ink }]}>{label}</Text>
      {note && <Text style={ui.small}>{note}</Text>}
      <Money cents={cents} style={[ui.text, { color: theme.colors.ink }]} />
    </View>
  );
}

function UndoBanner({
  ownerId,
  onRestored,
}: {
  ownerId: string | undefined;
  onRestored: () => void;
}) {
  const api = useFinanceApi();
  const notice = useUndo(ownerId);
  const key = useRef<{ id: string; key: string } | null>(null);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  if (!notice) return null;
  async function restore() {
    if (!notice) return;
    if (key.current?.id !== notice.id) key.current = { id: notice.id, key: randomUUID() };
    setBusy(true);
    setError("");
    try {
      await api.restore(notice.id, key.current.key, notice.version);
      setUndo(null);
      onRestored();
    } catch (cause) {
      setError(failure(cause));
    } finally {
      setBusy(false);
    }
  }
  return (
    <View style={[ui.card, { backgroundColor: theme.colors.pale, borderWidth: 0 }]}>
      <Text accessibilityRole="alert" style={[ui.small, { color: theme.colors.ink }]}>
        “{notice.description}” foi para Excluídos recentemente.
      </Text>
      {error ? <Feedback message={error} /> : null}
      <View style={ui.row}>
        <View style={{ flex: 1 }}>
          <PrimaryButton title="Desfazer" icon="arrow-undo" loading={busy} onPress={restore} />
        </View>
        <View style={{ flex: 1 }}>
          <PrimaryButton title="Fechar" variant="ghost" onPress={() => setUndo(null)} />
        </View>
      </View>
    </View>
  );
}

// ---------------------------------------------------------------- form

type Draft = {
  amountCents: number;
  occurredOn: string | null;
  description: string;
  category: FinanceCategory | null;
  paymentMethod: FinancePaymentMethod | null;
  clientName: string;
  /** Incomes: a registered client (its name is also in clientName). */
  clientId: string | null;
  /** Expenses: "Onde comprou?" (optional). */
  supplierName: string;
  status: FinanceStatus;
  dueOn: string | null;
  receivedOn: string | null;
  paidOn: string | null;
  /** Received or paid on a different day than the service: own date. */
  separateDate: boolean;
  /** A purchase to pay later in monthly installments (1 = de uma vez). */
  installments: number;
  /** New expense: every reason marked; `category` is the first one. */
  reasons: FinanceCategory[];
  /** With two or more reasons: how much of the total each one took. */
  shares: Partial<Record<FinanceCategory, number>>;
  /** New entry opened from Finanças: "É de qual serviço?". */
  service: ServiceLink;
};

/** What an entry is tied to: a completed request or an outside service. */
type Links = { requestId: string | null; jobId: string | null };

function blank(kind: FinanceKind, today: string): Draft {
  return {
    amountCents: 0,
    occurredOn: today,
    description: "",
    category: kind === "INCOME" ? "SERVICE" : null,
    paymentMethod: null,
    clientName: "",
    clientId: null,
    supplierName: "",
    status: kind === "INCOME" ? "RECEIVED" : "PAID",
    dueOn: null,
    receivedOn: null,
    paidOn: null,
    separateDate: false,
    installments: 1,
    reasons: [],
    shares: {},
    // Both say which service it is of: "Gasto geral" or "Outros" when none.
    service: UNSET_SERVICE,
  };
}
function fromEntry(entry: FinanceEntry): Draft {
  return {
    amountCents: entry.amountCents,
    occurredOn: entry.occurredOn,
    // A description that is just the reason's name was filled in for the
    // provider: show it blank so changing the reason renames it too.
    description:
      entry.kind === "EXPENSE" &&
      entry.description === FINANCE_CATEGORY_LABELS[entry.category]
        ? ""
        : entry.description,
    category: entry.category,
    paymentMethod: entry.paymentMethod,
    clientName: entry.clientName ?? "",
    clientId: entry.clientId ?? null,
    supplierName: entry.supplierName ?? "",
    status: entry.status,
    dueOn: entry.dueOn,
    receivedOn: entry.receivedOn,
    paidOn: entry.paidOn,
    separateDate:
      (entry.status === "RECEIVED" && entry.receivedOn !== entry.occurredOn) ||
      (entry.status === "PAID" && entry.paidOn !== entry.occurredOn),
    installments: 1,
    reasons: [],
    shares: {},
    service: NO_SERVICE,
  };
}
/**
 * The exact body the API receives for a draft. An expense only needs the
 * amount and the reason: a blank description becomes the reason's name.
 */
function inputOf(kind: FinanceKind, draft: Draft, links: Links): FinanceEntryInput {
  const income = kind === "INCOME";
  const settled = draft.separateDate ? (income ? draft.receivedOn : draft.paidOn) : draft.occurredOn;
  const clientName = normalizeFinanceText(draft.clientName);
  const description = normalizeFinanceText(draft.description);
  const supplierName = normalizeFinanceText(draft.supplierName);
  return {
    kind,
    amountCents: draft.amountCents,
    occurredOn: draft.occurredOn ?? "",
    description:
      description || income || !draft.category
        ? description
        : FINANCE_CATEGORY_LABELS[draft.category],
    category: (draft.category ?? "") as FinanceCategory,
    paymentMethod: draft.paymentMethod,
    clientName: income && clientName ? clientName : null,
    supplierName: !income && supplierName ? supplierName : null,
    status: draft.status,
    dueOn: draft.dueOn,
    receivedOn: income && draft.status === "RECEIVED" ? settled : null,
    paidOn: !income && draft.status === "PAID" ? settled : null,
    requestId: links.requestId,
    jobId: links.jobId,
    // Sent only when chosen, so an API without clients still accepts the rest.
    ...(income && draft.clientId ? { clientId: draft.clientId } : {}),
  };
}
/**
 * One entry per marked reason, each with its part of the total. The shared
 * description, date, situation and payment method go on every part.
 */
function partsOf(draft: Draft, links: Links): FinanceEntryInput[] {
  const base = inputOf("EXPENSE", draft, links);
  const typed = normalizeFinanceText(draft.description);
  return draft.reasons.map((reason) => ({
    ...base,
    amountCents: draft.shares[reason] ?? 0,
    category: reason,
    description: typed || FINANCE_CATEGORY_LABELS[reason],
  }));
}
function installmentsOf(input: FinanceEntryInput, installments: number): InstallmentsInput {
  return {
    amountCents: input.amountCents,
    occurredOn: input.occurredOn,
    description: input.description,
    category: input.category,
    paymentMethod: input.paymentMethod,
    supplierName: input.supplierName,
    requestId: input.requestId,
    jobId: input.jobId,
    dueOn: input.dueOn ?? "",
    installments,
  };
}
/** "3 parcelas de R$ 333,33 (a 1ª de R$ 333,34)". */
function installmentText(total: number, n: number) {
  if (total < n) return "";
  const [first, rest] = splitInstallments(total, n);
  return first === rest
    ? `${n} parcelas de ${formatBrl(rest)}`
    : `${n} parcelas de ${formatBrl(rest)} (a 1ª de ${formatBrl(first)})`;
}

function contentOf(input: FinanceEntryInput): EntryContent {
  return {
    amountCents: input.amountCents,
    occurredOn: input.occurredOn,
    description: input.description,
    category: input.category,
    paymentMethod: input.paymentMethod,
    clientName: input.clientName,
    ...(input.clientId ? { clientId: input.clientId } : {}),
    supplierName: input.supplierName,
    status: input.status,
    dueOn: input.dueOn,
    receivedOn: input.receivedOn,
    paidOn: input.paidOn,
  };
}

export function FinanceEntryScreen() {
  const params = useLocalSearchParams<{
    id?: string;
    kind?: string;
    requestId?: string;
    jobId?: string;
  }>();
  const id = typeof params.id === "string" ? params.id : undefined;
  const kind: FinanceKind = params.kind === "EXPENSE" ? "EXPENSE" : "INCOME";
  if (id) return <EditEntry id={id} />;
  if (typeof params.requestId === "string" && isRequestId(params.requestId))
    return <LinkedEntry key={kind} requestId={params.requestId} kind={kind} />;
  if (typeof params.jobId === "string" && isRequestId(params.jobId))
    return <JobEntry key={kind} jobId={params.jobId} kind={kind} />;
  return <EntryForm key={kind} initialKind={kind} />;
}

/**
 * "Registrar valor" or "Adicionar gastos deste serviço" from a completed
 * request. Only the request id travels in the route; the service, client and
 * completion date come from the API.
 */
function LinkedEntry({ requestId, kind }: { requestId: string; kind: FinanceKind }) {
  const requests = useRequestsApi();
  const result = useRemote(
    useCallback(() => requests.detail(requestId), [requests, requestId]),
  );
  const row = result.data;
  if (row && row.viewer === "provider" && row.status === "COMPLETED") {
    const today = deviceToday();
    const completed = row.completedAt ? dateOf(row.completedAt) : today;
    const occurredOn = completed <= today ? completed : today;
    const draft: Draft =
      kind === "EXPENSE"
        ? { ...blank("EXPENSE", today), occurredOn }
        : {
            ...blank("INCOME", today),
            occurredOn,
            description: normalizeFinanceText(row.serviceTitleSnapshot).slice(
              0,
              FINANCE_DESCRIPTION_MAX,
            ),
            clientName: normalizeFinanceText(row.clientNameSnapshot).slice(
              0,
              FINANCE_CLIENT_NAME_MAX,
            ),
          };
    return (
      <EntryForm
        key={row.id}
        initialKind={kind}
        initialDraft={draft}
        link={{ requestId: row.id, title: row.serviceTitleSnapshot }}
      />
    );
  }
  return (
    <ScreenContainer>
      <FinanceHeader title={kind === "EXPENSE" ? "Gastos do serviço" : "Registrar valor"} onBack={leave} />
      {row ? (
        <Feedback message="Só é possível registrar valor de uma solicitação sua já concluída." />
      ) : result.error ? (
        <>
          <Feedback message={result.error} />
          <PrimaryButton title="Tentar novamente" secondary onPress={result.reload} />
        </>
      ) : (
        <Text style={ui.small}>Carregando…</Text>
      )}
    </ScreenContainer>
  );
}

/** What was just saved for a service, to ask for the other side of it. */
type Saved = {
  kind: FinanceKind;
  amountCents: number;
  service: { type: "REQUEST" | "JOB"; id: string };
};

/** A new income or expense of the same service, replacing this screen. */
function noteForService(kind: FinanceKind, service: Saved["service"]) {
  router.replace({
    pathname: "/provider/finance/edit",
    params:
      service.type === "REQUEST"
        ? { kind, requestId: service.id }
        : { kind, jobId: service.id },
  });
}

/**
 * Right after saving a value of a service: what the service has so far, and
 * the other side in one tap (an expense after an income, the income after an
 * expense), so it is not forgotten.
 */
function FollowUp({ saved }: { saved: Saved }) {
  const api = useFinanceApi();
  const result = useRemote(useCallback(() => api.services(), [api]), true);
  const summary = result.data?.find(
    (service) => service.type === saved.service.type && service.id === saved.service.id,
  );
  const income = saved.kind === "INCOME";
  const received = (summary?.incomeCents ?? 0) > 0;
  const spent = (summary?.expenseCents ?? 0) > 0;
  const askIncome = !income && !received;
  return (
    <ScreenContainer>
      <FinanceHeader title={income ? "Ganho anotado" : "Gasto anotado"} onBack={leave} />
      <View style={[ui.card, { backgroundColor: theme.colors.pale, borderWidth: 0 }]}>
        <View style={ui.row}>
          <Ionicons name="checkmark-circle" size={28} color={theme.colors.success} accessible={false} />
          <Text accessibilityLiveRegion="polite" style={[ui.text, { flex: 1, color: theme.colors.ink, fontFamily: theme.fonts.semibold }]}>
            {income ? "Ganho de " : "Gasto de "}
            <Money cents={saved.amountCents} />
            {" anotado."}
          </Text>
        </View>
        {summary && (
          <>
            {summary.clientName && (
              <Text style={[ui.small, { color: theme.colors.ink }]}>Cliente: {summary.clientName}</Text>
            )}
            <Text style={[ui.small, { color: theme.colors.ink }]}>
              {summary.type === "REQUEST" ? "Atendimento do app" : "Serviço de fora do app"}: {summary.title}
            </Text>
            <View style={{ height: 1, backgroundColor: theme.colors.border }} />
            <Text style={ui.small}>Até agora neste serviço:</Text>
            <Line label="Recebido" cents={summary.incomeCents} />
            <Line label="Gastos" cents={summary.expenseCents} />
            <Line label="Sobrou" cents={summary.balanceCents} />
          </>
        )}
      </View>
      <View style={ui.card}>
        <Text accessibilityRole="header" style={ui.section}>
          {income
            ? spent
              ? "Teve mais algum gasto neste serviço?"
              : "Teve gasto neste serviço?"
            : askIncome
              ? "Já recebeu por este serviço?"
              : "Teve outro gasto neste serviço?"}
        </Text>
        <Text style={ui.small}>
          {income || !askIncome
            ? "Material, combustível, alimentação, taxas… Anote agora para saber quanto sobrou de verdade."
            : "Anote o que o cliente pagou para ver quanto sobrou. Se ainda não recebeu, dá para marcar “Vou receber”."}
        </Text>
        {askIncome && (
          <PrimaryButton
            title="Anotar ganho deste serviço"
            icon="add"
            onPress={() => noteForService("INCOME", saved.service)}
          />
        )}
        <PrimaryButton
          title={income ? "Anotar gasto deste serviço" : "Anotar outro gasto deste serviço"}
          icon="remove"
          variant={askIncome ? "outline" : "lime"}
          onPress={() => noteForService("EXPENSE", saved.service)}
        />
        <PrimaryButton
          title={income ? "Não teve gasto" : askIncome ? "Agora não" : "Terminei"}
          variant="ghost"
          onPress={leave}
        />
      </View>
    </ScreenContainer>
  );
}

/** "Ganho" or "Gasto" from an outside service: the entry goes to it. */
function JobEntry({ jobId, kind }: { jobId: string; kind: FinanceKind }) {
  const api = useFinanceApi();
  const result = useRemote(useCallback(() => api.jobLedger(jobId), [api, jobId]));
  const job = result.data?.job;
  if (job)
    return (
      <EntryForm
        key={job.id}
        initialKind={kind}
        jobLink={{ jobId: job.id, name: job.name, clientName: job.clientName }}
      />
    );
  return (
    <ScreenContainer>
      <FinanceHeader title={kind === "EXPENSE" ? "Novo gasto" : "Novo ganho"} onBack={leave} />
      {result.error ? (
        <>
          <Feedback message={result.error} />
          <PrimaryButton title="Tentar novamente" secondary onPress={result.reload} />
        </>
      ) : (
        <Text style={ui.small}>Carregando…</Text>
      )}
    </ScreenContainer>
  );
}

/** Who an outside service was for (when known) and, below, what was done. */
function JobLines({ name, clientName }: { name: string; clientName: string | null }) {
  return (
    <>
      {clientName && (
        <Text style={[ui.text, { color: theme.colors.ink, fontFamily: theme.fonts.semibold }]}>
          {clientName}
        </Text>
      )}
      <Text style={[ui.text, { color: theme.colors.ink }]}>
        {clientName ? `Serviço: ${name}` : name}
      </Text>
    </>
  );
}

/** An app request's client comes from who accepted it: shown, not asked. */
function RequestClient({ name }: { name: string }) {
  if (!name.trim()) return null;
  return (
    <Text style={[ui.small, { color: theme.colors.ink }]}>
      Cliente: <Text style={{ fontFamily: theme.fonts.semibold }}>{name}</Text>
    </Text>
  );
}

/** The outside service an entry belongs to. */
function JobName({ jobId }: { jobId: string }) {
  const api = useFinanceApi();
  const result = useRemote(useCallback(() => api.jobs(), [api]), true);
  const job = result.data?.find((item) => item.id === jobId);
  return job ? <JobLines name={job.name} clientName={job.clientName} /> : null;
}

function EditEntry({ id }: { id: string }) {
  const api = useFinanceApi();
  const [attempt, setAttempt] = useState(0);
  const result = useRemote(useCallback(() => api.get(id), [api, id, attempt]));
  if (result.data)
    return (
      <EntryForm
        key={`${result.data.id}:${result.data.version}`}
        initialKind={result.data.kind}
        entry={result.data}
        onStale={() => setAttempt((value) => value + 1)}
      />
    );
  return (
    <ScreenContainer>
      <FinanceHeader title="Lançamento" onBack={leave} />
      {result.error ? (
        <>
          <Feedback message={result.error} />
          <PrimaryButton title="Tentar novamente" secondary onPress={result.reload} />
        </>
      ) : (
        <Text style={ui.small}>Carregando…</Text>
      )}
    </ScreenContainer>
  );
}

function EntryForm({
  initialKind,
  entry,
  onStale,
  initialDraft,
  link,
  jobLink,
}: {
  initialKind: FinanceKind;
  entry?: FinanceEntryDetail;
  onStale?: () => void;
  initialDraft?: Draft;
  /** A new entry tied to a completed request. */
  link?: { requestId: string; title: string };
  /** A new entry tied to an outside service. */
  jobLink?: { jobId: string; name: string; clientName: string | null };
}) {
  const { state } = useSession();
  const api = useFinanceApi();
  const today = deviceToday();
  const [kind, setKind] = useState<FinanceKind>(initialKind);
  const [draft, setDraft] = useState<Draft>(() =>
    entry
      ? fromEntry(entry)
      : (initialDraft ??
        // A new income of an outside service starts with what was done.
        (jobLink && initialKind === "INCOME"
          ? { ...blank(initialKind, today), description: jobLink.name }
          : blank(initialKind, today))),
  );
  /** Opened from Finanças: the provider may tie it to a service here. */
  const choosing = !entry && !link && !jobLink;
  const service = draft.service;
  const requestId =
    entry?.requestId ??
    link?.requestId ??
    (choosing && service.type === "REQUEST" ? service.requestId : null);
  const chosenJob =
    entry?.jobId ??
    jobLink?.jobId ??
    (choosing && ((service.type === "JOB" && service.jobId !== "NEW") || service.type === "OTHER")
      ? service.jobId
      : null);
  const [linkProblem, setLinkProblem] = useState("");
  /** A new entry of a service was saved: ask for the other side before leaving. */
  const [saved, setSaved] = useState<Saved | null>(null);
  const [registered, setRegistered] = useState(false);
  const [problems, setProblems] = useState<FinanceProblems>({});
  const [shareProblems, setShareProblems] = useState<Partial<Record<FinanceCategory, string>>>({});
  const [sumProblem, setSumProblem] = useState("");
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [stale, setStale] = useState(false),
    [confirmDelete, setConfirmDelete] = useState(false);
  /** One key per distinct payload: a retry of the same data never duplicates. */
  const pending = useRef<{ body: string; key: string } | null>(null);
  /** Same for creating the outside service by its name. */
  const pendingJob = useRef<{ name: string; key: string } | null>(null);
  const income = kind === "INCOME";
  const deleted = !!entry?.deletedAt;
  const isNew = !entry;
  const paying = !income && draft.status === "PENDING";
  const split = isNew && paying && draft.installments > 1;
  /** A new expense may mark several reasons; then the total is divided. */
  const multiple = isNew && !income;
  const divided = multiple && draft.reasons.length > 1;
  const sharesTotal = draft.reasons.reduce((sum, reason) => sum + (draft.shares[reason] ?? 0), 0);
  const set = <K extends keyof Draft>(field: K, value: Draft[K]) => {
    setDraft((current) => ({ ...current, [field]: value }));
    setProblems((current) => ({ ...current, [field]: undefined }));
    setError("");
  };
  function keyFor(body: unknown) {
    const text = JSON.stringify(body);
    if (pending.current?.body !== text) pending.current = { body: text, key: randomUUID() };
    return pending.current.key;
  }
  function handle(cause: unknown) {
    if (cause instanceof AuthFailure && cause.code === "VERSION_CONFLICT") setStale(true);
    if (cause instanceof AuthFailure && cause.code === "REQUEST_ALREADY_REGISTERED")
      setRegistered(true);
    if (cause instanceof AuthFailure && cause.code === "VALIDATION_ERROR" && cause.details) {
      const details = cause.details as { problems?: FinanceProblems };
      if (details.problems) setProblems(details.problems);
    }
    setError(failure(cause));
  }
  async function openRegistered() {
    if (!requestId) return;
    setBusy(true);
    try {
      const existing = await api.byRequest(requestId);
      router.replace({
        pathname: "/provider/finance/edit",
        params: { id: existing.id },
      });
    } catch (cause) {
      setError(failure(cause));
    } finally {
      setBusy(false);
    }
  }
  /** Checks the draft locally; true when something must be fixed. */
  function check(input: FinanceEntryInput) {
    const found = financeEntryProblems(input, today);
    const parts: Partial<Record<FinanceCategory, string>> = {};
    let sum = "";
    if (divided) {
      for (const reason of draft.reasons)
        if (!draft.shares[reason])
          parts[reason] = `Informe quanto foi de ${FINANCE_CATEGORY_LABELS[reason]}.`;
      if (Object.keys(parts).length === 0 && draft.amountCents > 0 && sharesTotal !== draft.amountCents)
        sum = "A soma das partes precisa dar o total do gasto.";
    }
    setShareProblems(parts);
    setSumProblem(sum);
    let link = "";
    if (choosing && service.type === "UNSET")
      link = income
        ? "Escolha de qual serviço é o ganho, ou marque “Outros ganhos”."
        : "Escolha de qual serviço é o gasto, ou marque “Gasto geral”.";
    if (choosing && service.type === "OTHER" && !service.jobId) {
      const name = normalizeFinanceText(service.newName);
      link = name ? (financeJobNameProblem(name) ?? "") : "Escreva o que é esse ganho.";
    }
    if (choosing && service.type === "REQUEST" && !service.requestId)
      link = income
        ? "Escolha o atendimento ou marque “Outros ganhos”."
        : "Escolha o atendimento ou marque “Gasto geral”.";
    // The field asks what was done; its message says the same.
    if (income && !input.description)
      found.description =
        draft.category === "OTHER_INCOME" ? "Escreva do que foi esse ganho." : "Escreva qual serviço você fez.";
    if (choosing && service.type === "JOB") {
      if (service.jobId === "NEW") {
        // An income's new service is named by what was done; an expense names it apart.
        if (income) {
          const problem = financeJobNameProblem(input.description);
          if (problem && !found.description) found.description = problem;
          // The new service shows by its client's name.
          if (!input.clientName && !found.clientName)
            found.clientName = "Escolha o cliente ou cadastre um novo.";
        } else link = financeJobNameProblem(normalizeFinanceText(service.newName)) ?? "";
      } else if (!service.jobId) link = "Escolha o serviço ou crie um novo.";
    }
    setLinkProblem(link);
    // Both links are checked here, with their own message.
    delete found.jobId;
    if (draft.category === null) {
      found.category = income ? "Escolha uma categoria." : "Escolha o motivo do gasto.";
      // The reason fills a blank expense description; ask only for the reason.
      if (!income) delete found.description;
    }
    if (!draft.occurredOn) found.occurredOn = "Informe uma data válida.";
    if (split && draft.amountCents > 0 && draft.amountCents < draft.installments)
      found.amountCents = "O valor é menor que o número de parcelas.";
    setProblems(found);
    const bad =
      Object.values(found).some(Boolean) || Object.keys(parts).length > 0 || !!sum || !!link;
    if (bad) setError("Confira os campos destacados.");
    return bad;
  }
  /** Creates the outside service named in the form, once per name. */
  async function newJob(name: string) {
    if (pendingJob.current?.name !== name) pendingJob.current = { name, key: randomUUID() };
    const job = await api.createJob(pendingJob.current.key, name);
    pendingJob.current = null;
    // From now on the form points at it: saving again never creates another.
    setDraft((current) => ({ ...current, service: { ...current.service, jobId: job.id } }));
    return job.id;
  }
  async function save() {
    const input = inputOf(kind, draft, { requestId, jobId: chosenJob });
    if (check(input)) return;
    setBusy(true);
    setError("");
    try {
      if (choosing && service.type === "JOB" && service.jobId === "NEW")
        input.jobId = await newJob(income ? input.description : normalizeFinanceText(service.newName));
      // "Outros ganhos" gets its own card, named by what was typed; created once.
      if (choosing && service.type === "OTHER" && !service.jobId)
        input.jobId = await newJob(normalizeFinanceText(service.newName));
      if (entry) {
        const content = contentOf(input);
        await api.update(entry.id, keyFor({ id: entry.id, version: entry.version, content }), entry.version, content);
      } else if (split) {
        const body = installmentsOf(input, draft.installments);
        await api.createInstallments(keyFor(body), body);
      } else if (divided) {
        const parts = partsOf(draft, { requestId: input.requestId, jobId: input.jobId });
        await api.createBatch(keyFor(parts), parts);
      } else await api.create(keyFor(input), input);
      pending.current = null;
      const of: Saved["service"] | null = input.requestId
        ? { type: "REQUEST", id: input.requestId }
        : input.jobId
          ? { type: "JOB", id: input.jobId }
          : null;
      // "Outros ganhos" is not a service with costs to note: back to the month.
      if (!entry && of && service.type !== "OTHER") setSaved({ kind, amountCents: draft.amountCents, service: of });
      else leave();
    } catch (cause) {
      handle(cause);
    } finally {
      setBusy(false);
    }
  }
  async function remove() {
    if (!entry) return;
    setBusy(true);
    setError("");
    try {
      const done = await api.remove(
        entry.id,
        keyFor({ remove: entry.id, version: entry.version }),
        entry.version,
      );
      pending.current = null;
      if (state.user)
        setUndo({
          ownerId: state.user.id,
          id: done.id,
          version: done.version,
          description: done.description,
        });
      back();
    } catch (cause) {
      handle(cause);
      setConfirmDelete(false);
    } finally {
      setBusy(false);
    }
  }
  if (saved) return <FollowUp saved={saved} />;
  const title = entry
    ? income
      ? "Editar ganho"
      : "Editar gasto"
    : income
      ? "Novo ganho"
      : "Novo gasto";
  const namesNewJob = income && choosing && service.type === "JOB" && service.jobId === "NEW";
  const description = (
    <View style={{ gap: theme.space.xs }}>
      <OminiInput
        wrap
        label={
          !income
            ? "Descrição (opcional)"
            : draft.category === "OTHER_INCOME"
              ? "Do que foi esse ganho?"
              : "Qual serviço você fez?"
        }
        placeholder={income ? "Ex.: Instalação de chuveiro" : "Ex.: Fios e disjuntores"}
        value={draft.description}
        // It also names a new outside service, which is shorter.
        maxLength={namesNewJob ? FINANCE_JOB_NAME_MAX : FINANCE_DESCRIPTION_MAX}
        onChangeText={(value) => set("description", value)}
        error={!!problems.description}
        hint="Não escreva CPF, endereço ou telefone."
      />
      {problems.description && <FieldText message={problems.description} />}
    </View>
  );
  /** Who the outside service was for: asked only for "Serviço de fora do app". */
  const clientField = (
    <ClientField
      clientId={draft.clientId}
      clientName={draft.clientName}
      required={namesNewJob}
      onChange={(clientId, clientName) => {
        setDraft((current) => ({ ...current, clientId, clientName }));
        setProblems((current) => ({ ...current, clientId: undefined, clientName: undefined }));
        setError("");
      }}
      error={problems.clientId ?? problems.clientName}
    />
  );
  const categories = FINANCE_CATEGORIES[kind].map((value) => ({
    value,
    label: FINANCE_CATEGORY_LABELS[value],
  }));
  return (
    <ScreenContainer>
      <FinanceHeader title={title} onBack={leave} />
      {!choosing && chosenJob && (
        <View style={[ui.card, { backgroundColor: theme.colors.pale, borderWidth: 0 }]}>
          <Text style={ui.label}>LIGADO AO SERVIÇO DE FORA DO APP</Text>
          {jobLink ? (
            <JobLines name={jobLink.name} clientName={jobLink.clientName} />
          ) : (
            <JobName jobId={chosenJob} />
          )}
          {isNew && (
            <Text style={ui.small}>
              {income
                ? "Anote quanto recebeu deste serviço. Pode anotar mais de um valor, como entrada e restante."
                : "Anote quanto gastou neste serviço e o motivo, como material ou combustível."}
            </Text>
          )}
        </View>
      )}
      {!choosing && requestId && (
        <View style={[ui.card, { backgroundColor: theme.colors.pale, borderWidth: 0 }]}>
          <Text style={ui.label}>LIGADO À SOLICITAÇÃO CONCLUÍDA</Text>
          {link && (
            <Text style={[ui.text, { color: theme.colors.ink }]}>{link.title}</Text>
          )}
          {isNew && (
            <Text style={ui.small}>
              {income
                ? "Confira o valor e o que foi preenchido."
                : "Anote quanto gastou neste serviço e o motivo, como material ou combustível."}
            </Text>
          )}
          {income && <RequestClient name={draft.clientName} />}
        </View>
      )}
      {entry?.installment && entry.installments ? (
        <Text style={[ui.small, { color: theme.colors.ink }]}>
          Parcela {entry.installment} de {entry.installments} de uma compra parcelada.
        </Text>
      ) : null}
      {deleted && (
        <Feedback message="Este lançamento está em Excluídos recentemente. Restaure-o por lá para alterar." />
      )}
      {entry && <ReceiptNotice entry={entry} />}
      {isNew && !link && (
        <Choices
          label="O que você quer anotar?"
          value={kind}
          options={[
            { value: "INCOME", label: "Ganho (entrou dinheiro)", icon: "add-circle-outline" },
            { value: "EXPENSE", label: "Gasto (saiu dinheiro)", icon: "remove-circle-outline" },
          ]}
          onChange={(next) => {
            if (next === kind) return;
            setKind(next);
            setDraft((current) => ({
              ...blank(next, today),
              amountCents: current.amountCents,
              occurredOn: current.occurredOn,
              description: current.description,
              paymentMethod: current.paymentMethod,
              // A real choice carries over; "nothing chosen" follows the new kind.
              // An income's outside service is always a new one.
              service:
                current.service.type === "JOB"
                  ? { ...current.service, jobId: next === "INCOME" ? "NEW" : null, newName: "" }
                  : current.service.type === "REQUEST"
                    ? current.service
                    : blank(next, today).service,
            }));
            setProblems({});
            setShareProblems({});
          }}
        />
      )}
      <FormSection step={1} title={income ? "O que você recebeu" : "O que você gastou"}>
        <AmountField
          cents={draft.amountCents}
          onChange={(value) => set("amountCents", value)}
          error={problems.amountCents}
        />
        {income && description}
        {multiple ? (
          <SelectField
            label="Motivo do gasto"
            hint="Pode marcar mais de um."
            multiple
            values={draft.reasons}
            options={categories}
            onChange={(reasons) => {
              setDraft((current) => ({
                ...current,
                reasons,
                category: reasons[0] ?? null,
                // Installments are for one purchase with one reason.
                installments: reasons.length > 1 ? 1 : current.installments,
                shares: Object.fromEntries(
                  reasons.map((reason) => [reason, current.shares[reason] ?? 0]),
                ),
              }));
              setProblems((current) => ({ ...current, category: undefined }));
              setShareProblems({});
              setSumProblem("");
              setError("");
            }}
            error={problems.category}
          />
        ) : income ? (
          <Choices
            label="Categoria"
            value={draft.category}
            options={categories}
            onChange={(value) => set("category", value)}
            error={problems.category}
          />
        ) : (
          <SelectField
            label="Motivo do gasto"
            values={draft.category ? [draft.category] : []}
            options={categories}
            onChange={([value]) => set("category", value)}
            error={problems.category}
          />
        )}
        {divided && (
          <View
            style={{
              gap: theme.space.sm,
              padding: theme.space.sm,
              borderRadius: theme.radii.medium,
              backgroundColor: theme.colors.background,
            }}
          >
            <Text accessibilityRole="header" style={ui.section}>
              Quanto foi de cada?
            </Text>
            {draft.reasons.map((reason) => (
              <AmountField
                key={reason}
                label={FINANCE_CATEGORY_LABELS[reason]}
                accessibilityLabel={`Valor de ${FINANCE_CATEGORY_LABELS[reason]}`}
                cents={draft.shares[reason] ?? 0}
                onChange={(value) => {
                  setDraft((current) => ({
                    ...current,
                    shares: { ...current.shares, [reason]: value },
                  }));
                  setShareProblems((current) => ({ ...current, [reason]: undefined }));
                  setSumProblem("");
                  setError("");
                }}
                error={shareProblems[reason]}
              />
            ))}
            <Text accessibilityLiveRegion="polite" style={[ui.small, { color: theme.colors.ink }]}>
              {sharesTotal === draft.amountCents
                ? "Tudo dividido."
                : sharesTotal < draft.amountCents
                  ? `Falta dividir ${formatBrl(draft.amountCents - sharesTotal)}.`
                  : `Passou ${formatBrl(sharesTotal - draft.amountCents)} do total.`}
            </Text>
            {sumProblem ? <FieldText message={sumProblem} /> : null}
          </View>
        )}
        {!income && description}
        {!income && (
          <View style={{ gap: theme.space.xs }}>
            <OminiInput
              wrap
              label="Onde comprou? (opcional)"
              placeholder="Ex.: Elétrica Silva, loja de materiais"
              value={draft.supplierName}
              maxLength={FINANCE_SUPPLIER_NAME_MAX}
              onChangeText={(value) => set("supplierName", value)}
              error={!!problems.supplierName}
              hint={
                paying
                  ? "Ajuda a lembrar a quem você vai pagar."
                  : "O nome da loja ou de quem recebeu o pagamento."
              }
            />
            {problems.supplierName && <FieldText message={problems.supplierName} />}
          </View>
        )}
        {/* Already tied to an outside service: its client can still be set here. */}
        {income && !choosing && !!chosenJob && clientField}
      </FormSection>
      <FormSection step={2} title={income ? "Recebimento" : "Pagamento"}>
        <Question first>
          <Choices
            label={income ? "Já recebeu?" : "Já pagou?"}
            value={draft.status}
            options={
              income
                ? [
                    { value: "RECEIVED" as const, label: "Já recebi", icon: "checkmark-circle-outline" as const },
                    { value: "PENDING" as const, label: "Vou receber", icon: "time-outline" as const },
                  ]
                : [
                    { value: "PAID" as const, label: "Já paguei", icon: "checkmark-circle-outline" as const },
                    { value: "PENDING" as const, label: "Vou pagar", icon: "time-outline" as const },
                  ]
            }
            onChange={(value) => {
              set("status", value);
              if (value === "PENDING") {
                set("receivedOn", null);
                set("paidOn", null);
                set("separateDate", false);
              } else set("installments", 1);
            }}
            error={problems.status}
          />
        </Question>
        {isNew && paying && !divided && (
          <Question>
            <Choices
              label="Vai pagar de uma vez ou parcelado?"
              value={draft.installments > 1 ? "split" : "once"}
              options={[
                { value: "once" as const, label: "De uma vez" },
                { value: "split" as const, label: "Parcelado" },
              ]}
              onChange={(value) => set("installments", value === "split" ? 2 : 1)}
            />
            {split && (
              <SelectField
                label="Em quantas parcelas?"
                values={[String(draft.installments)]}
                options={Array.from(
                  { length: FINANCE_INSTALLMENTS_MAX - FINANCE_INSTALLMENTS_MIN + 1 },
                  (_, index) => {
                    const n = index + FINANCE_INSTALLMENTS_MIN;
                    return { value: String(n), label: `${n}x` };
                  },
                )}
                onChange={([value]) => set("installments", Number(value))}
              />
            )}
          </Question>
        )}
        {draft.status === "PENDING" && (
          <Question>
            <DateField
              key={`due:${draft.installments > 1}`}
              label={
                income
                  ? "Quando espera receber?"
                  : split
                    ? "Quando vence a 1ª parcela?"
                    : "Quando vence?"
              }
              value={draft.dueOn}
              today={today}
              shortcuts={[
                { days: 0, label: "Hoje" },
                { days: 7, label: "Em 7 dias" },
                { days: 30, label: "Em 30 dias" },
              ]}
              onChange={(value) => set("dueOn", value)}
              error={problems.dueOn}
            />
            {split && draft.amountCents >= draft.installments && (
              <View
                style={[
                  ui.row,
                  {
                    alignItems: "flex-start",
                    gap: theme.space.xs,
                    padding: theme.space.sm,
                    borderRadius: theme.radii.medium,
                    backgroundColor: theme.colors.pale,
                  },
                ]}
              >
                <Ionicons name="information-circle-outline" size={20} color={theme.colors.ink} accessible={false} />
                <Text accessibilityLiveRegion="polite" style={[ui.small, { flex: 1, color: theme.colors.ink }]}>
                  {installmentText(draft.amountCents, draft.installments)}, uma por mês
                  {draft.dueOn ? `, a partir de ${formatFinanceDate(draft.dueOn)}` : ""}.
                </Text>
              </View>
            )}
          </Question>
        )}
        <Question>
          <DateField
            key={`occurred:${kind}:${draft.status}`}
            label={
              income
                ? draft.status === "PENDING" || draft.separateDate
                  ? "Data do serviço"
                  : "Data"
                : draft.status === "PENDING"
                  ? "Data da compra"
                  : "Data do gasto"
            }
            value={draft.occurredOn}
            today={today}
            latest={today}
            latestHint={
              draft.status === "PENDING"
                ? income
                  ? "Esta é a data do serviço, que já aconteceu. Quando vai receber fica em “Quando espera receber?”, logo acima."
                  : "Esta é a data da compra, que já aconteceu. Quando vai pagar fica em “Quando vence?”, logo acima."
                : income
                  ? "Ainda não recebeu? Feche e marque “Vou receber”: aí dá para escolher uma data futura."
                  : "Ainda não pagou? Feche e marque “Vou pagar”: aí dá para escolher quando vence, inclusive no ano que vem."
            }
            shortcuts={[
              { days: 0, label: "Hoje" },
              { days: -1, label: "Ontem" },
            ]}
            onChange={(value) => set("occurredOn", value)}
            error={problems.occurredOn}
          />
          {draft.status !== "PENDING" &&
            (draft.separateDate ? (
              <DateField
                key="settled"
                label={income ? "Recebido em" : "Pago em"}
                value={income ? draft.receivedOn : draft.paidOn}
                today={today}
                latest={today}
                latestHint={
                  income
                    ? "Ainda não recebeu? Marque “Vou receber” acima para escolher uma data futura."
                    : "Ainda não pagou? Marque “Vou pagar” acima para escolher quando vence."
                }
                shortcuts={[
                  { days: 0, label: "Hoje" },
                  { days: -1, label: "Ontem" },
                ]}
                onChange={(value) => set(income ? "receivedOn" : "paidOn", value)}
                error={income ? problems.receivedOn : problems.paidOn}
              />
            ) : (
              <TextButton
                title={income ? "Recebi em outro dia" : "Paguei em outro dia"}
                icon="calendar-outline"
                onPress={() => {
                  set("separateDate", true);
                  set(income ? "receivedOn" : "paidOn", draft.occurredOn);
                }}
              />
            ))}
        </Question>
        <Question>
          <Choices
            label={
              income
                ? "Forma de pagamento (opcional)"
                : draft.status === "PENDING"
                  ? "Como vai pagar (opcional)"
                  : "Como pagou (opcional)"
            }
            value={draft.paymentMethod}
            options={FINANCE_PAYMENT_METHODS.map((value) => ({
              value,
              label: FINANCE_PAYMENT_METHOD_LABELS[value],
            }))}
            onChange={(value) => set("paymentMethod", draft.paymentMethod === value ? null : value)}
            error={problems.paymentMethod}
          />
        </Question>
      </FormSection>
      {choosing && (
        <FormSection step={3} title="Serviço">
          <ServicePicker
            value={service}
            required
            income={income}
            onChange={(next) => {
              setDraft((current) => ({
                ...current,
                // "Outros ganhos" starts with what was already written about the ganho.
                service:
                  next.type === "OTHER" && current.service.type !== "OTHER"
                    ? { ...next, newName: normalizeFinanceText(current.description).slice(0, FINANCE_JOB_NAME_MAX) }
                    : next,
                // The client belongs to the kind of service: a new choice starts without one.
                ...(next.type !== current.service.type ? { clientId: null, clientName: "" } : {}),
              }));
              setProblems((current) => ({ ...current, clientId: undefined, clientName: undefined }));
              setLinkProblem("");
              setRegistered(false);
              setError("");
            }}
            onRequestPicked={(request: FinanceLinkableRequest) => {
              if (!income) return;
              // Fill in what is still blank from the chosen request.
              setDraft((current) => ({
                ...current,
                description:
                  current.description.trim() ||
                  normalizeFinanceText(request.title).slice(0, FINANCE_DESCRIPTION_MAX),
                // The client is the one who accepted, as the app knows it.
                clientId: null,
                clientName: normalizeFinanceText(request.clientName).slice(0, FINANCE_CLIENT_NAME_MAX),
              }));
              setProblems((current) => ({ ...current, description: undefined, clientName: undefined }));
            }}
            error={linkProblem || undefined}
          />
          {income && service.type === "REQUEST" && <RequestClient name={draft.clientName} />}
          {income && service.type === "JOB" && clientField}
        </FormSection>
      )}
      {error ? <Feedback message={error} /> : null}
      {registered && (
        <PrimaryButton
          title="Ver valor registrado"
          secondary
          disabled={busy}
          onPress={() => void openRegistered()}
        />
      )}
      {stale && onStale && (
        <PrimaryButton title="Ver versão mais recente" secondary onPress={onStale} />
      )}
      {!deleted && (
        <PrimaryButton
          title={entry ? "Salvar alterações" : "Salvar"}
          loading={busy && !confirmDelete}
          disabled={busy}
          onPress={save}
        />
      )}
      {entry && !deleted && (
        confirmDelete ? (
          <View style={[ui.card, { gap: theme.space.sm }]}>
            <Text style={[ui.text, { color: theme.colors.ink }]}>
              Excluir este lançamento? Ele fica em Excluídos recentemente por {FINANCE_TRASH_DAYS} dias.
            </Text>
            <PrimaryButton title="Excluir" variant="danger" icon="trash-outline" loading={busy} onPress={remove} />
            <PrimaryButton title="Cancelar" variant="ghost" disabled={busy} onPress={() => setConfirmDelete(false)} />
          </View>
        ) : (
          <PrimaryButton
            title="Excluir"
            variant="danger"
            icon="trash-outline"
            disabled={busy}
            onPress={() => setConfirmDelete(true)}
          />
        )
      )}
      {entry && <History entry={entry} />}
    </ScreenContainer>
  );
}

/** A numbered block of the form, so it reads as a few short steps. */
function FormSection({
  step,
  title,
  children,
}: {
  step: number;
  title: string;
  children: ReactNode;
}) {
  return (
    <View style={[ui.card, { gap: theme.space.md }]}>
      <View style={[ui.row, { gap: theme.space.xs }]}>
        <View
          accessible={false}
          style={{
            width: 30,
            height: 30,
            borderRadius: theme.radii.pill,
            alignItems: "center",
            justifyContent: "center",
            backgroundColor: theme.colors.accent,
          }}
        >
          <Text style={{ fontFamily: theme.fonts.bold, fontSize: theme.type.small, color: theme.colors.ink }}>
            {step}
          </Text>
        </View>
        <Text accessibilityRole="header" style={[ui.section, { flex: 1 }]}>
          {title}
        </Text>
      </View>
      {children}
    </View>
  );
}

/** One question of a form block; a thin line separates it from the one above. */
function Question({ first = false, children }: { first?: boolean; children: ReactNode }) {
  return (
    <View
      style={[
        { gap: theme.space.sm },
        !first && { paddingTop: theme.space.md, borderTopWidth: 1, borderTopColor: theme.colors.border },
      ]}
    >
      {children}
    </View>
  );
}

function FieldText({ message }: { message: string }) {
  return (
    <Text accessibilityLiveRegion="polite" style={[ui.small, { color: theme.colors.danger }]}>
      {message}
    </Text>
  );
}

function History({ entry }: { entry: FinanceEntryDetail }) {
  return (
    <View style={ui.card}>
      <Text accessibilityRole="header" style={ui.section}>
        Histórico
      </Text>
      {[...entry.revisions].reverse().map((item) => (
        <View key={item.version} style={{ gap: 2 }}>
          <Text style={[ui.small, { color: theme.colors.ink, fontFamily: theme.fonts.semibold }]}>
            {FINANCE_ACTION_LABELS[item.action]} em {formatFinanceDate(dateOf(item.createdAt))}
          </Text>
          <View style={ui.row}>
            <Money cents={item.amountCents} style={ui.small} />
            <Text style={ui.small}>· {financeStatusLabel(entry.kind, item.status)}</Text>
          </View>
        </View>
      ))}
    </View>
  );
}

// ---------------------------------------------------------------- comparison

/** "Comparação": this month next to the previous one, then the year so far. */
export function FinanceCompareScreen() {
  const params = useLocalSearchParams<{ month?: string }>();
  const current = monthOf(deviceToday());
  const month =
    params.month && isFinanceMonth(params.month) && params.month <= current ? params.month : current;
  const api = useFinanceApi();
  const result = useRemote(useCallback(() => api.summary(month), [api, month]), true);
  const summary = result.data;
  const now = capitalize(formatFinanceMonth(month));
  const before = formatFinanceMonth(addMonths(month, -1));
  const year = month.slice(0, 4);
  return (
    <ScreenContainer>
      <FinanceHeader
        title="Comparação"
        subtitle={`${now} perto de ${before}.`}
        onBack={leave}
      />
      {result.error && <Feedback message={result.error} />}
      {result.error && !summary && (
        <PrimaryButton title="Tentar novamente" secondary onPress={result.reload} />
      )}
      {!summary && result.loading && <Text style={ui.small}>Carregando…</Text>}
      {summary && (
        <>
          <CompareCard
            icon="arrow-down-circle-outline"
            title="Recebido"
            now={summary.receivedCents}
            before={summary.previous.receivedCents}
            nowLabel={now}
            beforeLabel={before}
          />
          <CompareCard
            icon="arrow-up-circle-outline"
            title="Gastos"
            now={summary.expenseCents}
            before={summary.previous.expenseCents}
            nowLabel={now}
            beforeLabel={before}
          />
          <CompareCard
            icon="wallet-outline"
            title="Saldo"
            now={summary.balanceCents}
            before={summary.previous.balanceCents}
            nowLabel={now}
            beforeLabel={before}
          />
          <View style={ui.card}>
            <Text accessibilityRole="header" style={ui.section}>
              No ano de {year}
            </Text>
            <Text style={ui.small}>Somando de janeiro até {formatFinanceMonth(month).split(" de ")[0]}.</Text>
            <Line label="Recebido" cents={summary.yearToDate.receivedCents} />
            <Line label="Gastos" cents={summary.yearToDate.expenseCents} />
            <View style={{ height: 1, backgroundColor: theme.colors.border }} />
            <Line label="Saldo" cents={summary.yearToDate.balanceCents} />
          </View>
        </>
      )}
    </ScreenContainer>
  );
}

/** One value of this month and of the previous one, with bars and the difference in words. */
function CompareCard({
  icon,
  title,
  now,
  before,
  nowLabel,
  beforeLabel,
}: {
  icon: "arrow-down-circle-outline" | "arrow-up-circle-outline" | "wallet-outline";
  title: string;
  now: number;
  before: number;
  nowLabel: string;
  beforeLabel: string;
}) {
  const hidden = useValuesHidden();
  const max = Math.max(Math.abs(now), Math.abs(before), 1);
  const diff = now - before;
  const percent = percentChange(now, before);
  return (
    <View style={ui.card}>
      <View style={ui.row}>
        <Ionicons name={icon} size={24} color={theme.colors.ink} accessible={false} />
        <Text accessibilityRole="header" style={[ui.section, { flex: 1 }]}>
          {title}
        </Text>
      </View>
      <CompareBar label={nowLabel} cents={now} max={max} strong />
      <CompareBar label={capitalize(beforeLabel)} cents={before} max={max} />
      <View
        style={[
          ui.row,
          {
            gap: theme.space.xs,
            padding: theme.space.sm,
            borderRadius: theme.radii.medium,
            backgroundColor: theme.colors.background,
          },
        ]}
      >
        <Ionicons
          name={diff > 0 ? "trending-up" : diff < 0 ? "trending-down" : "remove"}
          size={20}
          color={theme.colors.ink}
          accessible={false}
        />
        <Text style={[ui.small, { flex: 1, color: theme.colors.ink }]}>
          {diff === 0 ? (
            `Igual a ${beforeLabel}.`
          ) : (
            <>
              <Money cents={Math.abs(diff)} style={{ fontFamily: theme.fonts.semibold }} />
              {` ${diff > 0 ? "a mais" : "a menos"} que em ${beforeLabel}`}
              {percent !== null && !hidden ? ` (${percent > 0 ? "+" : ""}${percent}%)` : ""}.
            </>
          )}
        </Text>
      </View>
    </View>
  );
}

function CompareBar({
  label,
  cents,
  max,
  strong = false,
}: {
  label: string;
  cents: number;
  max: number;
  strong?: boolean;
}) {
  return (
    <View style={{ gap: theme.space.xxs }}>
      <View style={[ui.row, { justifyContent: "space-between" }]}>
        <Text style={[ui.small, { flex: 1, color: theme.colors.ink }, strong && { fontFamily: theme.fonts.semibold }]}>
          {label}
        </Text>
        <Money
          cents={cents}
          style={[ui.text, { color: theme.colors.ink }, strong && { fontFamily: theme.fonts.semibold }]}
        />
      </View>
      <View accessible={false} style={{ height: 10, borderRadius: 5, backgroundColor: theme.colors.background }}>
        <View
          style={{
            height: 10,
            borderRadius: 5,
            width: `${cents === 0 ? 0 : Math.max(3, Math.round((Math.abs(cents) * 100) / max))}%`,
            backgroundColor: strong ? theme.colors.ink : theme.colors.inputBorder,
          }}
        />
      </View>
    </View>
  );
}

// ---------------------------------------------------------------- lists

/** Remembers one idempotency key per entry and version while a tap is retried. */
function useActionKeys() {
  const keys = useRef(new Map<string, string>());
  return (entry: FinanceEntry) => {
    const id = `${entry.id}:${entry.version}`;
    let key = keys.current.get(id);
    if (!key) {
      key = randomUUID();
      keys.current.set(id, key);
    }
    return key;
  };
}

/** "Contas": what clients still owe (a receber) and bills to pay (a pagar). */
export function FinanceReceivablesScreen() {
  const params = useLocalSearchParams<{ tab?: string }>();
  const [tab, setTab] = useState<"receive" | "pay">(params.tab === "pay" ? "pay" : "receive");
  const api = useFinanceApi();
  const result = useRemote(
    useCallback(() => (tab === "pay" ? api.payables() : api.receivables()), [api, tab]),
    true,
  );
  const keyOf = useActionKeys();
  const [busy, setBusy] = useState<string | null>(null),
    [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);
  const today = deviceToday();
  const paying = tab === "pay";
  const items = result.data ?? [];
  const total = items.reduce((sum, entry) => sum + entry.amountCents, 0);
  async function settle(entry: FinanceEntry) {
    setBusy(entry.id);
    setMessage(null);
    try {
      if (paying) await api.pay(entry.id, keyOf(entry), entry.version);
      else await api.receive(entry.id, keyOf(entry), entry.version);
      setMessage({
        text: `${formatBrl(entry.amountCents)} marcado como ${paying ? "pago" : "recebido"} hoje.`,
        error: false,
      });
      result.reload();
    } catch (cause) {
      setMessage({ text: failure(cause), error: true });
      if (
        cause instanceof AuthFailure &&
        ["VERSION_CONFLICT", "NOT_PENDING", "NOT_PAYABLE", "FINANCE_NOT_FOUND"].includes(cause.code)
      )
        result.reload();
    } finally {
      setBusy(null);
    }
  }
  const groups = billGroups(items, today, paying);
  const late = groups.find((group) => group.late)?.items.length ?? 0;
  return (
    <ScreenContainer>
      <FinanceHeader title="Contas" subtitle="O que ainda falta pagar e receber." onBack={back} />
      <Choices
        label="Mostrar"
        value={tab}
        options={[
          { value: "receive" as const, label: "A receber", icon: "arrow-down-circle-outline" as const },
          { value: "pay" as const, label: "A pagar", icon: "arrow-up-circle-outline" as const },
        ]}
        onChange={(value) => {
          setMessage(null);
          setTab(value);
        }}
      />
      {message && <Feedback message={message.text} error={message.error} />}
      {result.error && <Feedback message={result.error} />}
      {result.error && !result.data && (
        <PrimaryButton title="Tentar novamente" secondary onPress={result.reload} />
      )}
      {!result.data && result.loading && <Text style={ui.small}>Carregando…</Text>}
      {result.data && items.length === 0 && (
        <EmptyState
          icon="checkmark-done-outline"
          title={paying ? "Nada a pagar" : "Nada a receber"}
          description={
            paying
              ? "Ao anotar um gasto, escolha Vou pagar para lembrar aqui das contas que vencem depois, como material comprado para pagar no mês seguinte."
              : "Ao anotar um ganho, escolha Vou receber para acompanhar aqui o que os clientes ainda devem."
          }
        />
      )}
      {items.length > 0 && (
        <View style={ui.darkCard}>
          <Text style={[ui.label, ui.onDarkMuted]}>{paying ? "TOTAL A PAGAR" : "TOTAL A RECEBER"}</Text>
          <Money cents={total} style={[ui.title, ui.onDark, { letterSpacing: -1 }]} />
          <Text style={[ui.small, ui.onDark]}>
            {items.length} {items.length === 1 ? "conta" : "contas"}
            {late > 0
              ? ` · ${late} ${paying ? (late === 1 ? "vencida" : "vencidas") : late === 1 ? "atrasada" : "atrasadas"}`
              : ""}
          </Text>
          <Text style={[ui.small, ui.onDarkMuted]}>
            {paying
              ? "Quando pagar, toque em “Marcar como pago”. O valor entra nos gastos de hoje."
              : "Quando o cliente pagar, toque em “Marcar como recebido”. O valor entra no mês de hoje."}
          </Text>
        </View>
      )}
      {!paying && late > 0 && (
        <PrimaryButton
          title="Ver atrasados por cliente"
          icon="people-outline"
          secondary
          onPress={openOverdue}
        />
      )}
      {groups.map((group) => (
        <View key={group.title} style={{ gap: theme.space.sm }}>
          <View style={[ui.row, { justifyContent: "space-between", marginTop: theme.space.xs }]}>
            <View style={[ui.row, { flex: 1, gap: theme.space.xs }]}>
              {group.late && (
                <Ionicons name="alert-circle-outline" size={20} color={theme.colors.danger} accessible={false} />
              )}
              <Text
                accessibilityRole="header"
                style={[
                  ui.text,
                  { flex: 1, fontFamily: theme.fonts.semibold, color: group.late ? theme.colors.danger : theme.colors.ink },
                ]}
              >
                {group.title} ({group.items.length})
              </Text>
            </View>
            <Money
              cents={group.items.reduce((sum, entry) => sum + entry.amountCents, 0)}
              style={[ui.small, { color: theme.colors.ink, fontFamily: theme.fonts.semibold }]}
            />
          </View>
          {group.items.map((entry) => (
            <BillCard
              key={entry.id}
              entry={entry}
              today={today}
              onPress={() => openEntry({ id: entry.id })}
              action={{
                label: paying ? "Marcar como pago" : "Marcar como recebido",
                busy: busy === entry.id,
                onPress: () => void settle(entry),
              }}
            />
          ))}
        </View>
      ))}
    </ScreenContainer>
  );
}

/** Late first, then the next 7 days, then later; each by due date. */
function billGroups(items: FinanceEntry[], today: string, paying: boolean) {
  const sorted = [...items].sort((a, b) => (a.dueOn ?? "").localeCompare(b.dueOn ?? ""));
  const groups = [
    { title: paying ? "Vencidas" : "Atrasadas", late: true, items: [] as FinanceEntry[] },
    { title: "Nos próximos 7 dias", late: false, items: [] as FinanceEntry[] },
    { title: "Mais para frente", late: false, items: [] as FinanceEntry[] },
  ];
  for (const entry of sorted) {
    const days = entry.dueOn ? daysFrom(today, entry.dueOn) : 0;
    groups[days < 0 ? 0 : days <= 7 ? 1 : 2].items.push(entry);
  }
  return groups.filter((group) => group.items.length > 0);
}

export function FinanceTrashScreen() {
  const api = useFinanceApi();
  const result = useRemote(useCallback(() => api.trash(), [api]), true);
  const keyOf = useActionKeys();
  const [busy, setBusy] = useState<string | null>(null),
    [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);
  const today = deviceToday();
  async function restore(entry: FinanceEntry) {
    setBusy(entry.id);
    setMessage(null);
    try {
      await api.restore(entry.id, keyOf(entry), entry.version);
      setMessage({ text: `“${entry.description}” foi restaurado.`, error: false });
      result.reload();
    } catch (cause) {
      setMessage({ text: failure(cause), error: true });
      if (cause instanceof AuthFailure && ["VERSION_CONFLICT", "ENTRY_NOT_DELETED", "FINANCE_NOT_FOUND"].includes(cause.code))
        result.reload();
    } finally {
      setBusy(null);
    }
  }
  return (
    <ScreenContainer>
      <FinanceHeader
        title="Excluídos recentemente"
        subtitle={`Ficam aqui por ${FINANCE_TRASH_DAYS} dias. Depois, são apagados de vez.`}
        onBack={back}
      />
      {message && <Feedback message={message.text} error={message.error} />}
      {result.error && <Feedback message={result.error} />}
      {result.error && !result.data && (
        <PrimaryButton title="Tentar novamente" secondary onPress={result.reload} />
      )}
      {!result.data && result.loading && <Text style={ui.small}>Carregando…</Text>}
      {result.data?.length === 0 && (
        <EmptyState
          icon="trash-outline"
          title="Nenhum lançamento excluído"
          description="O que você excluir aparece aqui e pode ser restaurado por alguns dias."
        />
      )}
      {result.data?.map((entry) => (
        <View key={entry.id} style={{ gap: theme.space.xxs }}>
          <EntryRow
            entry={entry}
            today={today}
            action={{
              label: "Restaurar",
              busy: busy === entry.id,
              onPress: () => void restore(entry),
            }}
          />
          {entry.deletedAt && (
            <Text style={[ui.small, { paddingHorizontal: theme.space.xs }]}>
              Apagado de vez a partir de{" "}
              {formatFinanceDate(addDays(dateOf(entry.deletedAt), FINANCE_TRASH_DAYS))}
            </Text>
          )}
        </View>
      ))}
    </ScreenContainer>
  );
}

// ---------------------------------------------------------------- services

/** Recebido − Gastos = Sobrou, as on a completed request. */
function Leftover({
  incomeCents,
  expenseCents,
  pending,
}: {
  incomeCents: number;
  expenseCents: number;
  pending: boolean;
}) {
  const strong = [ui.text, { color: theme.colors.ink, fontFamily: theme.fonts.semibold }];
  return (
    <View style={{ gap: theme.space.xxs }}>
      <View style={[ui.row, { justifyContent: "space-between" }]}>
        <Text style={[ui.text, { color: theme.colors.ink, flex: 1 }]}>Recebido</Text>
        <Money cents={incomeCents} style={strong} />
      </View>
      <View style={[ui.row, { justifyContent: "space-between" }]}>
        <Text style={[ui.text, { color: theme.colors.ink, flex: 1 }]}>Gastos</Text>
        <Money cents={-expenseCents} sign style={strong} />
      </View>
      <View
        style={[
          ui.row,
          {
            justifyContent: "space-between",
            borderTopWidth: 1,
            borderTopColor: theme.colors.border,
            paddingTop: theme.space.xs,
          },
        ]}
      >
        <Text style={[ui.text, { color: theme.colors.ink, flex: 1, fontFamily: theme.fonts.semibold }]}>
          Sobrou
        </Text>
        <Money cents={incomeCents - expenseCents} style={strong} />
      </View>
      {pending && (
        <Text style={ui.small}>Inclui valores que você ainda vai receber ou pagar.</Text>
      )}
    </View>
  );
}

/** Serviços: the last registered first, with a search by the client's name. */
export function FinanceServicesScreen() {
  const api = useFinanceApi();
  const result = useRemote(useCallback(() => api.services(), [api]), true);
  const [query, setQuery] = useState("");
  const services = result.data;
  // The client's name first; what was done also matches, for services with no client yet.
  const shown = query.trim()
    ? services?.filter((service) =>
        [service.clientName ?? "", service.title].some((name) => folded(name).includes(folded(query))),
      )
    : services;
  return (
    <ScreenContainer>
      <FinanceHeader
        title="Serviços"
        subtitle="Quanto sobrou em cada serviço: o que recebeu menos o que gastou nele."
        onBack={leave}
      />
      {result.error && !services && (
        <>
          <Feedback message={result.error} />
          <PrimaryButton title="Tentar novamente" secondary onPress={result.reload} />
        </>
      )}
      {!services && result.loading && <Text style={ui.small}>Carregando…</Text>}
      {services && result.error && <Feedback message={result.error} />}
      {services && services.length === 0 && (
        <EmptyState
          icon="briefcase-outline"
          title="Nenhum serviço ainda"
          description="Ao anotar um ganho ou gasto, responda “É de qual serviço?”. O serviço aparece aqui com quanto sobrou nele."
        />
      )}
      {services && services.length > 0 && (
        <>
          <OminiInput
            label="Procurar pelo nome do cliente"
            icon="search"
            placeholder="Digite parte do nome"
            value={query}
            onChangeText={setQuery}
            autoCorrect={false}
          />
          {!query.trim() && <Text style={ui.small}>Os últimos cadastrados aparecem primeiro.</Text>}
        </>
      )}
      {query.trim() && shown?.length === 0 && <Text style={ui.small}>Nenhum serviço encontrado com esse nome.</Text>}
      {shown?.map((service) => (
        <ServiceCard key={`${service.type}:${service.id}`} service={service} />
      ))}
    </ScreenContainer>
  );
}

/**
 * One line of Serviços: who it was for in bold and, below, what was done.
 * Until an income names the client, what was done is the title.
 */
function ServiceCard({ service }: { service: FinanceServiceSummary }) {
  const origin = service.type === "REQUEST" ? "Atendimento do app" : "Serviço de fora do app";
  const done = `Serviço: ${service.title}`;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={
        service.clientName
          ? `${service.clientName}. ${done}. ${origin}.`
          : `${service.title}. ${origin}.`
      }
      accessibilityHint="Abre o serviço com tudo o que foi anotado nele"
      onPress={() => openService(service)}
      style={({ pressed }) => [ui.card, { gap: theme.space.xs, opacity: pressed ? 0.7 : 1 }]}
    >
      <View style={ui.row}>
        <Ionicons
          name={service.type === "REQUEST" ? "phone-portrait-outline" : "briefcase-outline"}
          size={22}
          color={theme.colors.ink}
          accessible={false}
        />
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={[ui.text, { color: theme.colors.ink, fontFamily: theme.fonts.semibold }]}>
            {service.clientName ?? service.title}
          </Text>
          {service.clientName && (
            <Text style={[ui.small, { color: theme.colors.ink }]}>{done}</Text>
          )}
          <Text style={ui.small}>
            {origin} · {formatFinanceDate(service.lastOn)}
          </Text>
        </View>
        <Ionicons name="chevron-forward" size={20} color={theme.colors.ink} accessible={false} />
      </View>
      {service.entries === 0 ? (
        <Text style={ui.small}>Nada anotado ainda.</Text>
      ) : (
        <Leftover
          incomeCents={service.incomeCents}
          expenseCents={service.expenseCents}
          pending={service.pending}
        />
      )}
    </Pressable>
  );
}

/** What the service screen shows, for a request of the app or an outside service. */
type ServiceLedger = {
  /** Who it was for (when known); else what was done. */
  title: string;
  subtitle: string;
  incomes: FinanceEntry[];
  expenses: FinanceEntry[];
  /** Number of the active receipt of each income that has one. */
  receipts: Map<string, number>;
};

const receiptNumbers = (refs: { entryId: string; number: number }[] | undefined) =>
  new Map((refs ?? []).map((ref) => [ref.entryId, ref.number]));

/**
 * One service, of the app or done outside it: its incomes, expenses and what
 * was left, each value opening its own form. A request of the app takes one
 * income; an outside service takes several (entrada e restante).
 */
export function FinanceServiceScreen() {
  const params = useLocalSearchParams<{ jobId?: string; requestId?: string }>();
  const jobId = typeof params.jobId === "string" && isRequestId(params.jobId) ? params.jobId : null;
  const requestId =
    !jobId && typeof params.requestId === "string" && isRequestId(params.requestId)
      ? params.requestId
      : null;
  const api = useFinanceApi();
  const requests = useRequestsApi();
  const result = useRemote(
    useCallback(async (): Promise<ServiceLedger> => {
      if (jobId) {
        const { job, incomes, expenses, receipts } = await api.jobLedger(jobId);
        return {
          title: job.clientName ?? job.name,
          subtitle: job.clientName ? `Serviço de fora do app: ${job.name}` : "Serviço de fora do app",
          incomes,
          expenses,
          receipts: receiptNumbers(receipts),
        };
      }
      if (requestId) {
        const [request, ledger] = await Promise.all([
          requests.detail(requestId),
          api.requestLedger(requestId),
        ]);
        return {
          title: request.clientNameSnapshot,
          subtitle: `Atendimento do app: ${request.serviceTitleSnapshot}`,
          incomes: ledger.income ? [ledger.income] : [],
          expenses: ledger.expenses,
          receipts: receiptNumbers(ledger.receipts),
        };
      }
      throw new Error("Serviço não encontrado.");
    }, [api, requests, jobId, requestId]),
    true,
  );
  const ledger = result.data;
  const today = deviceToday();
  const add = (kind: FinanceKind) =>
    router.push({
      pathname: "/provider/finance/edit",
      params: requestId ? { kind, requestId } : { kind, jobId: jobId ?? "" },
    });
  const sum = (rows: FinanceEntry[]) => rows.reduce((total, row) => total + row.amountCents, 0);
  /** A request takes one income: once noted, it is changed by tapping it. */
  const canAddIncome = !requestId || (ledger?.incomes.length ?? 0) === 0;
  return (
    <ScreenContainer>
      <FinanceHeader
        title={ledger ? ledger.title : "Serviço"}
        subtitle={ledger ? ledger.subtitle : requestId ? "Atendimento do app" : "Serviço de fora do app"}
        onBack={leave}
      />
      {!ledger && result.error && (
        <>
          <Feedback message={result.error} />
          {(jobId || requestId) && (
            <PrimaryButton title="Tentar novamente" secondary onPress={result.reload} />
          )}
        </>
      )}
      {!ledger && !result.error && <Text style={ui.small}>Carregando…</Text>}
      {ledger && (
        <>
          {result.error && <Feedback message={result.error} />}
          <View style={ui.card}>
            <Leftover
              incomeCents={sum(ledger.incomes)}
              expenseCents={sum(ledger.expenses)}
              pending={[...ledger.incomes, ...ledger.expenses].some((row) => row.status === "PENDING")}
            />
          </View>
          <View style={ui.row}>
            {canAddIncome && (
              <View style={{ flex: 1 }}>
                <PrimaryButton title="Ganho" icon="add" onPress={() => add("INCOME")} />
              </View>
            )}
            <View style={{ flex: 1 }}>
              <PrimaryButton title="Gasto" icon="remove" variant="dark" onPress={() => add("EXPENSE")} />
            </View>
          </View>
          {!canAddIncome && (
            <Text style={ui.small}>
              O valor recebido deste atendimento já está anotado. Para mudar, toque nele abaixo.
            </Text>
          )}
          <SectionHeading title={`Ganhos (${ledger.incomes.length})`} />
          {ledger.incomes.length === 0 ? (
            <Text style={ui.small}>
              {requestId
                ? "Toque em Ganho para anotar quanto recebeu por este atendimento."
                : "Toque em Ganho para anotar o que recebeu, como a entrada e o restante."}
            </Text>
          ) : (
            ledger.incomes.map((entry) => (
              <View key={entry.id} style={{ gap: theme.space.xs }}>
                <EntryRow entry={entry} today={today} onPress={() => openEntry({ id: entry.id })} />
                <ReceiptLink entry={entry} number={ledger.receipts.get(entry.id) ?? null} />
              </View>
            ))
          )}
          <SectionHeading title={`Gastos (${ledger.expenses.length})`} />
          {ledger.expenses.length === 0 ? (
            <Text style={ui.small}>Toque em Gasto para anotar material, combustível ou outra despesa deste serviço.</Text>
          ) : (
            ledger.expenses.map((entry) => (
              <EntryRow key={entry.id} entry={entry} today={today} onPress={() => openEntry({ id: entry.id })} />
            ))
          )}
          {requestId && (
            <TextButton
              title="Ver a solicitação"
              icon="document-text-outline"
              onPress={() => router.push({ pathname: "/provider/requests/[id]", params: { id: requestId } })}
            />
          )}
        </>
      )}
    </ScreenContainer>
  );
}

// ---------------------------------------------------------------- clients

const folded = (value: string) =>
  value.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();

/** What one client still owes: late values and values not due yet. */
type Debt = {
  key: string;
  clientId: string | null;
  name: string;
  document: string | null;
  late: FinanceEntry[];
  open: FinanceEntry[];
};

const sum = (items: FinanceEntry[]) => items.reduce((total, entry) => total + entry.amountCents, 0);

/**
 * Incomes to receive grouped by client: a registered client by its id (with
 * its current name), an older typed name by the name, and the rest together.
 */
function debtsOf(items: FinanceEntry[], clients: FinanceClient[], today: string): Debt[] {
  const known = new Map(clients.map((client) => [client.id, client]));
  const groups = new Map<string, Debt>();
  for (const entry of items) {
    if (entry.kind !== "INCOME" || entry.status !== "PENDING") continue;
    const typed = entry.clientName?.trim() ?? "";
    const client = entry.clientId ? known.get(entry.clientId) : undefined;
    const key = entry.clientId ? `id:${entry.clientId}` : typed ? `name:${folded(typed)}` : "none";
    const debt = groups.get(key) ?? {
      key,
      clientId: entry.clientId ?? null,
      name: client?.name ?? (typed || "Sem cliente informado"),
      document: client?.document ?? null,
      late: [],
      open: [],
    };
    (entry.dueOn && entry.dueOn < today ? debt.late : debt.open).push(entry);
    groups.set(key, debt);
  }
  const oldest = (debt: Debt) => debt.late.map((e) => e.dueOn ?? "").sort()[0] ?? "";
  return [...groups.values()].sort(
    (a, b) =>
      Number(a.key === "none") - Number(b.key === "none") ||
      oldest(a).localeCompare(oldest(b)) ||
      a.name.localeCompare(b.name, "pt-BR"),
  );
}

const valuesText = (n: number) => `${n} ${n === 1 ? "valor" : "valores"}`;

/** "Clientes em atraso": who is late paying, with "Cliente pagou" for each one. */
export function FinanceOverdueScreen() {
  const api = useFinanceApi();
  const result = useRemote(
    useCallback(async () => {
      const [items, clients] = await Promise.all([api.receivables(), api.clients()]);
      return { items, clients };
    }, [api]),
    true,
  );
  const keyOf = useActionKeys();
  const hidden = useValuesHidden();
  const today = deviceToday();
  const [paying, setPaying] = useState<Debt | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);
  const debts = result.data ? debtsOf(result.data.items, result.data.clients, today).filter((d) => d.late.length > 0) : [];
  const lateTotal = debts.reduce((total, debt) => total + sum(debt.late), 0);
  const lateCount = debts.reduce((total, debt) => total + debt.late.length, 0);
  const people = debts.filter((debt) => debt.key !== "none").length;
  const money = (cents: number) => (hidden ? "o valor" : formatBrl(cents));
  async function settleOne(entry: FinanceEntry) {
    setBusy(entry.id);
    setMessage(null);
    try {
      await api.receive(entry.id, keyOf(entry), entry.version);
      setMessage({ text: `${hidden ? "Valor" : formatBrl(entry.amountCents)} marcado como recebido hoje.`, error: false });
      result.reload();
    } catch (cause) {
      setMessage({ text: failure(cause), error: true });
      result.reload();
    } finally {
      setBusy(null);
    }
  }
  return (
    <ScreenContainer>
      <FinanceHeader
        title="Clientes em atraso"
        subtitle="Quem passou da data combinada para pagar."
        onBack={leave}
      />
      {message && <Feedback message={message.text} error={message.error} />}
      {result.error && <Feedback message={result.error} />}
      {result.error && !result.data && (
        <PrimaryButton title="Tentar novamente" secondary onPress={result.reload} />
      )}
      {!result.data && result.loading && <Text style={ui.small}>Carregando…</Text>}
      {result.data && debts.length === 0 && (
        <EmptyState
          icon="checkmark-done-outline"
          title="Nenhum cliente em atraso"
          description="Quando um valor a receber passar da data combinada, o cliente aparece aqui. Quando ele pagar, é só tocar em “Cliente pagou”."
        />
      )}
      {debts.length > 0 && (
        <View style={ui.darkCard}>
          <Text style={[ui.label, ui.onDarkMuted]}>TOTAL EM ATRASO</Text>
          <Money cents={lateTotal} style={[ui.title, ui.onDark, { letterSpacing: -1 }]} />
          <Text style={[ui.small, ui.onDark]}>
            {people > 0 ? `${people} ${people === 1 ? "cliente" : "clientes"} · ` : ""}
            {valuesText(lateCount)} {lateCount === 1 ? "atrasado" : "atrasados"}
          </Text>
          <Text style={[ui.small, ui.onDarkMuted]}>
            Quando o cliente pagar, toque em “Cliente pagou”. O valor entra em Recebido no dia que você escolher.
          </Text>
        </View>
      )}
      {debts.map((debt) => (
        <DebtCard
          key={debt.key}
          debt={debt}
          today={today}
          busy={busy}
          onPaid={() => {
            setMessage(null);
            setPaying(debt);
          }}
          onSettle={(entry) => void settleOne(entry)}
        />
      ))}
      <TextButton title="Ver todos os clientes" icon="people-outline" onPress={openClients} />
      {paying && (
        <ClientPaidSheet
          debt={paying}
          today={today}
          onClose={() => setPaying(null)}
          onDone={(count, cents, on) => {
            setPaying(null);
            setMessage({
              text: `${valuesText(count)} de ${paying.name} ${count === 1 ? "marcado" : "marcados"} como ${count === 1 ? "recebido" : "recebidos"} em ${formatFinanceDate(on)}${hidden ? "" : `, ${money(cents)}`}.`,
              error: false,
            });
            result.reload();
          }}
        />
      )}
    </ScreenContainer>
  );
}

function DebtCard({
  debt,
  today,
  busy,
  onPaid,
  onSettle,
}: {
  debt: Debt;
  today: string;
  busy: string | null;
  onPaid: () => void;
  onSettle: (entry: FinanceEntry) => void;
}) {
  const [open, setOpen] = useState(false);
  const someone = debt.key !== "none";
  const since = debt.late.map((e) => e.dueOn ?? "").sort()[0];
  const days = since ? -daysFrom(today, since) : 0;
  const document = documentText(debt.document);
  return (
    <View style={[ui.card, { borderColor: theme.colors.danger, gap: theme.space.sm }]}>
      <View style={[ui.row, { alignItems: "flex-start" }]}>
        <Ionicons
          name={someone ? "person-circle-outline" : "help-circle-outline"}
          size={28}
          color={theme.colors.ink}
          accessible={false}
        />
        <View style={{ flex: 1, gap: 2 }}>
          <Text accessibilityRole="header" style={[ui.text, { color: theme.colors.ink, fontFamily: theme.fonts.semibold }]}>
            {debt.name}
          </Text>
          {document ? <Text style={ui.small}>{document}</Text> : null}
          <Text style={[ui.small, { color: theme.colors.danger }]}>
            {valuesText(debt.late.length)} {debt.late.length === 1 ? "atrasado" : "atrasados"}
            {since ? ` · desde ${formatFinanceDate(since)} (há ${days} ${days === 1 ? "dia" : "dias"})` : ""}
          </Text>
          {debt.open.length > 0 && (
            <Text style={ui.small}>
              Mais {valuesText(debt.open.length)} para receber depois.
            </Text>
          )}
        </View>
        <View style={{ alignItems: "flex-end", gap: 2 }}>
          <Text style={ui.small}>Deve</Text>
          <Money cents={sum(debt.late)} style={[ui.text, { color: theme.colors.danger, fontFamily: theme.fonts.semibold }]} />
        </View>
      </View>
      {someone ? (
        <PrimaryButton title="Cliente pagou" icon="checkmark-done" onPress={onPaid} />
      ) : (
        <Text style={ui.small}>
          Estes ganhos não têm cliente. Abra cada um e escolha o cliente para juntar aqui.
        </Text>
      )}
      <ToggleHeader
        title={open ? "Esconder os valores" : "Ver os valores"}
        detail={valuesText(debt.late.length + debt.open.length)}
        open={open}
        onToggle={() => setOpen((value) => !value)}
      />
      {open &&
        [...debt.late, ...debt.open].map((entry) => (
          <BillCard
            key={entry.id}
            entry={entry}
            today={today}
            onPress={() => openEntry({ id: entry.id })}
            action={{ label: "Marcar como recebido", busy: busy === entry.id, onPress: () => onSettle(entry) }}
          />
        ))}
    </View>
  );
}

/** Confirms "Cliente pagou": what was paid and on which day, then all at once. */
function ClientPaidSheet({
  debt,
  today,
  onClose,
  onDone,
}: {
  debt: Debt;
  today: string;
  onClose: () => void;
  onDone: (count: number, cents: number, on: string) => void;
}) {
  const api = useFinanceApi();
  const hidden = useValuesHidden();
  const [scope, setScope] = useState<"LATE" | "ALL">("LATE");
  const [on, setOn] = useState<string | null>(today);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const pending = useRef<{ body: string; key: string } | null>(null);
  const items = scope === "ALL" ? [...debt.late, ...debt.open] : debt.late;
  const cents = sum(items);
  const money = (value: number) => (hidden ? "R$ ••••" : formatBrl(value));
  async function confirm() {
    if (!on) {
      setError("Escolha quando recebeu.");
      return;
    }
    const list = items.map((entry) => ({ id: entry.id, version: entry.version }));
    const body = JSON.stringify({ list, on });
    if (pending.current?.body !== body) pending.current = { body, key: randomUUID() };
    setBusy(true);
    setError("");
    try {
      await api.receiveMany(pending.current.key, list, on === today ? undefined : on);
      pending.current = null;
      onDone(list.length, cents, on);
    } catch (cause) {
      setError(failure(cause));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Sheet
      visible
      title={`${debt.name} pagou`}
      onClose={onClose}
      footer={
        <View style={{ gap: theme.space.xs }}>
          {error ? <Feedback message={error} /> : null}
          <PrimaryButton
            title={`Confirmar: recebi ${money(cents)}`}
            icon="checkmark-done"
            loading={busy}
            disabled={busy}
            onPress={confirm}
          />
        </View>
      }
    >
      <View style={{ gap: theme.space.sm }}>
        {debt.open.length > 0 && (
          <Choices
            label="O que o cliente pagou?"
            value={scope}
            options={[
              { value: "LATE" as const, label: `Só os atrasados (${money(sum(debt.late))})` },
              { value: "ALL" as const, label: `Tudo o que ele deve (${money(sum(debt.late) + sum(debt.open))})` },
            ]}
            onChange={setScope}
          />
        )}
        <DateField
          label="Quando recebeu?"
          value={on}
          today={today}
          latest={today}
          shortcuts={[
            { days: 0, label: "Hoje" },
            { days: -1, label: "Ontem" },
          ]}
          onChange={(value) => {
            setOn(value);
            setError("");
          }}
        />
        <View style={[ui.card, { backgroundColor: theme.colors.pale, borderWidth: 0, gap: theme.space.xxs }]}>
          {items.map((entry) => (
            <View key={entry.id} style={ui.row}>
              <Text style={[ui.small, { flex: 1, color: theme.colors.ink }]}>
                {entry.description} · {entry.dueOn ? `era para ${formatFinanceDate(entry.dueOn)}` : ""}
              </Text>
              <Money cents={entry.amountCents} style={[ui.small, { color: theme.colors.ink, fontFamily: theme.fonts.semibold }]} />
            </View>
          ))}
        </View>
        <Text style={ui.small}>
          {items.length === 1
            ? "Este valor sai de “A receber” e entra em Recebido."
            : `Os ${items.length} valores saem de “A receber” e entram em Recebido, todos no mesmo dia.`}
        </Text>
      </View>
    </Sheet>
  );
}

/** "Clientes": register and fix names and CPF/CNPJ; shows who still owes. */
export function FinanceClientsScreen() {
  const api = useFinanceApi();
  const result = useRemote(
    useCallback(async () => {
      const [clients, items] = await Promise.all([api.clients(), api.receivables()]);
      return { clients, items };
    }, [api]),
    true,
  );
  const today = deviceToday();
  const [editing, setEditing] = useState<FinanceClient | null>(null);
  const [creating, setCreating] = useState(false);
  const [query, setQuery] = useState("");
  const [message, setMessage] = useState("");
  const clients = result.data?.clients ?? [];
  const debts = new Map(
    result.data ? debtsOf(result.data.items, clients, today).map((debt) => [debt.key, debt]) : [],
  );
  const shown = query.trim()
    ? clients.filter((client) => folded(client.name).includes(folded(query)))
    : clients;
  return (
    <ScreenContainer>
      <FinanceHeader
        title="Clientes"
        subtitle="Cadastre uma vez e escolha na lista ao anotar um ganho."
        onBack={leave}
      />
      {message ? <Feedback message={message} error={false} /> : null}
      {result.error && <Feedback message={result.error} />}
      {result.error && !result.data && (
        <PrimaryButton title="Tentar novamente" secondary onPress={result.reload} />
      )}
      <PrimaryButton
        title="Cadastrar cliente"
        icon="person-add-outline"
        onPress={() => {
          setMessage("");
          setCreating(true);
        }}
      />
      {!result.data && result.loading && <Text style={ui.small}>Carregando…</Text>}
      {result.data && clients.length === 0 && (
        <EmptyState
          icon="people-outline"
          title="Nenhum cliente cadastrado"
          description="Cadastre o nome e, se quiser, o CPF ou o CNPJ. Depois, ao anotar um ganho, é só escolher o cliente na lista."
        />
      )}
      {clients.length > 0 && (
        <OminiInput
          label="Procurar cliente"
          icon="search"
          placeholder="Digite parte do nome"
          value={query}
          onChangeText={setQuery}
          autoCorrect={false}
        />
      )}
      {query.trim() && shown.length === 0 && <Text style={ui.small}>Nenhum nome encontrado.</Text>}
      {shown.map((client) => {
        const debt = debts.get(`id:${client.id}`);
        const owed = debt ? sum(debt.late) + sum(debt.open) : 0;
        const document = documentText(client.document);
        return (
          <Pressable
            key={client.id}
            accessibilityRole="button"
            accessibilityLabel={`${client.name}. ${document || "Sem CPF ou CNPJ"}.${owed ? ` Tem ${valuesText((debt?.late.length ?? 0) + (debt?.open.length ?? 0))} a receber${debt?.late.length ? `, ${debt.late.length} atrasado` : ""}.` : ""}`}
            accessibilityHint="Abre para corrigir o nome ou o CPF/CNPJ"
            onPress={() => {
              setMessage("");
              setEditing(client);
            }}
            style={({ pressed }) => [
              ui.card,
              debt?.late.length ? { borderColor: theme.colors.danger } : null,
              { opacity: pressed ? 0.7 : 1 },
            ]}
          >
            <View style={ui.row}>
              <Ionicons name="person-circle-outline" size={28} color={theme.colors.ink} accessible={false} />
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={[ui.text, { color: theme.colors.ink, fontFamily: theme.fonts.semibold }]}>
                  {client.name}
                </Text>
                <Text style={ui.small}>{document || "Sem CPF ou CNPJ"}</Text>
                {owed > 0 && (
                  <Text style={[ui.small, debt?.late.length ? { color: theme.colors.danger } : { color: theme.colors.ink }]}>
                    {debt?.late.length ? "Em atraso · " : "A receber · "}
                    <Money cents={owed} style={[ui.small, { fontFamily: theme.fonts.semibold }]} />
                  </Text>
                )}
              </View>
              <Ionicons name="create-outline" size={20} color={theme.colors.ink} accessible={false} />
            </View>
          </Pressable>
        );
      })}
      <ClientSheet
        visible={creating || !!editing}
        client={editing ?? undefined}
        onClose={() => {
          setCreating(false);
          setEditing(null);
        }}
        onSaved={(client) => {
          setMessage(editing ? `${client.name}: dados atualizados.` : `${client.name} cadastrado.`);
          setCreating(false);
          setEditing(null);
          result.reload();
        }}
      />
    </ScreenContainer>
  );
}
