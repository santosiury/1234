import { useCallback, useRef, useState } from "react";
import { Text, View } from "react-native";
import { router, useLocalSearchParams } from "expo-router";
import { randomUUID } from "expo-crypto";
import * as Print from "expo-print";
import * as Sharing from "expo-sharing";
import {
  FINANCE_CANCEL_REASON_MAX,
  FINANCE_CLIENT_NAME_MAX,
  FINANCE_ISSUER_NAME_MAX,
  FINANCE_PAYMENT_METHOD_LABELS,
  FINANCE_TIME_ZONE,
  brlInWords,
  cleanFinanceDocument,
  financeClientProblems,
  financeDocumentKind,
  financeDocumentProblem,
  financeIssuerProblems,
  financeToday,
  formatBrl,
  formatFinanceDate,
  formatFinanceDocument,
  formatReceiptCode,
  formatReceiptNumber,
  normalizeFinanceText,
  type FinanceClient,
  type FinanceDocumentKind,
  type FinanceEntry,
  type FinanceEntryDetail,
  type FinanceIssuer,
  type FinanceIssuerInput,
  type FinanceIssuerView,
  type FinanceReceipt,
} from "@omini/shared";
import { AuthFailure } from "../auth/api";
import { useRemote } from "../marketplace/hooks";
import { CityPicker } from "../location/CityPicker";
import { findMunicipality, type Municipality } from "../location/municipalities";
import {
  Feedback,
  OminiInput,
  PrimaryButton,
  ScreenContainer,
  SectionHeading,
  TextButton,
  ui,
} from "../components/ui";
import { theme } from "../theme";
import { Choices, FieldError, FinanceHeader, useFinanceApi } from "./components";
import { documentText } from "./clients";

const failure = (error: unknown) =>
  error instanceof AuthFailure ? error.message : "Não foi possível concluir. Tente novamente.";
const leave = () => (router.canGoBack() ? router.back() : router.dismissTo("/provider/finance"));

// ---------------------------------------------------------------- text

const MONTHS = [
  "janeiro", "fevereiro", "março", "abril", "maio", "junho",
  "julho", "agosto", "setembro", "outubro", "novembro", "dezembro",
];

/** "2026-12-10" → "10 de dezembro de 2026". */
export function longDate(date: string): string {
  const [year, month, day] = date.split("-").map(Number);
  return `${day} de ${MONTHS[month - 1]} de ${year}`;
}

/** "14:32" in the finance time zone. */
export function timeOf(instant: string): string {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: FINANCE_TIME_ZONE,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(instant));
  const get = (type: string) => parts.find((part) => part.type === type)!.value;
  return `${get("hour")}:${get("minute")}`;
}

/** What a receipt says, line by line: the same on the screen and in the PDF. */
export type ReceiptText = {
  title: string;
  amount: string;
  body: string;
  method: string | null;
  place: string;
  /** In place of a signature line: who issued it, when, and its code. */
  signedBy: string;
  signedDetail: string;
  code: string;
  footer: string;
  canceled: string | null;
};

/**
 * The receipt as the Código Civil (art. 320) asks: the value and what it was
 * for, who paid, when and where, and who received it.
 */
export function receiptText(receipt: FinanceReceipt): ReceiptText {
  const amount = formatBrl(receipt.amountCents);
  const payerDocument = documentText(receipt.payerDocument);
  const issuedOn = financeToday(new Date(receipt.issuedAt));
  return {
    title: `RECIBO Nº ${formatReceiptNumber(receipt.number)}`,
    amount,
    body:
      `Recebi de ${receipt.payerName}${payerDocument ? `, ${payerDocument},` : ""} ` +
      `a quantia de ${amount} (${brlInWords(receipt.amountCents)}), referente a ${receipt.description}.`,
    method: receipt.paymentMethod
      ? `Forma de pagamento: ${FINANCE_PAYMENT_METHOD_LABELS[receipt.paymentMethod]}.`
      : null,
    place: `${receipt.city} (${receipt.state}), ${longDate(receipt.paidOn)}.`,
    signedBy: `Assinado eletronicamente por ${receipt.issuerName}`,
    signedDetail: [
      documentText(receipt.issuerDocument),
      `em ${formatFinanceDate(issuedOn)} às ${timeOf(receipt.issuedAt)}`,
    ]
      .filter(Boolean)
      .join(" · ")
      .replace(/^em /, "Em "),
    code: `Código do recibo: ${formatReceiptCode(receipt.code)}`,
    footer: "Recibo emitido pelo aplicativo Omini.",
    canceled: receipt.canceledAt
      ? `CANCELADO em ${formatFinanceDate(financeToday(new Date(receipt.canceledAt)))}` +
        (receipt.cancelReason ? `. Motivo: ${receipt.cancelReason}` : "")
      : null,
  };
}

const escape = (value: string) =>
  value.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);

/** The PDF page: plain HTML, every typed text escaped. */
export function receiptHtml(receipt: FinanceReceipt): string {
  const t = receiptText(receipt);
  const line = (text: string | null, style = "") => (text ? `<p style="${style}">${escape(text)}</p>` : "");
  return `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<style>
body { font-family: -apple-system, Helvetica, Arial, sans-serif; color: #101010; margin: 48px; font-size: 15px; line-height: 1.5; }
.box { border: 1px solid #101010; border-radius: 8px; padding: 32px; }
.head { display: flex; justify-content: space-between; align-items: baseline; border-bottom: 1px solid #101010; padding-bottom: 12px; margin-bottom: 20px; }
.title { font-size: 22px; font-weight: 700; letter-spacing: 1px; margin: 0; }
.amount { font-size: 22px; font-weight: 700; margin: 0; }
.sign { margin-top: 32px; border: 1px solid #101010; border-radius: 6px; padding: 12px 16px; text-align: center; }
.sign p { margin: 2px 0; }
.sign .small { font-size: 13px; color: #444440; }
.foot { margin-top: 32px; font-size: 11px; color: #666660; text-align: center; }
.canceled { border: 2px solid #AB2929; color: #AB2929; font-weight: 700; text-align: center; padding: 8px; margin-bottom: 20px; }
</style></head><body><div class="box">
${t.canceled ? `<div class="canceled">${escape(t.canceled)}</div>` : ""}
<div class="head"><p class="title">${escape(t.title)}</p><p class="amount">${escape(t.amount)}</p></div>
${line(t.body)}
${line(t.method)}
${line(t.place, "text-align: right; margin-top: 24px;")}
<div class="sign"><p><strong>${escape(t.signedBy)}</strong></p><p class="small">${escape(t.signedDetail)}</p><p class="small">${escape(t.code)}</p></div>
<p class="foot">${escape(t.footer)}</p>
</div></body></html>`;
}

/** Makes the PDF and opens the phone's share menu (WhatsApp, e-mail…). */
async function shareReceipt(receipt: FinanceReceipt) {
  if (!(await Sharing.isAvailableAsync()))
    throw new Error("Este aparelho não permite enviar arquivos. Mostre o recibo na tela ao cliente.");
  const { uri } = await Print.printToFileAsync({ html: receiptHtml(receipt) });
  await Sharing.shareAsync(uri, {
    UTI: "com.adobe.pdf",
    mimeType: "application/pdf",
    dialogTitle: `Recibo Nº ${formatReceiptNumber(receipt.number)}`,
  });
}

// ---------------------------------------------------------------- receipt card

/** The receipt as it is shown on the screen. */
function ReceiptCard({ receipt }: { receipt: FinanceReceipt }) {
  const t = receiptText(receipt);
  return (
    <View
      accessibilityLabel={`${t.title}. ${t.amount}. ${t.body} ${t.method ?? ""} ${t.place} ${t.signedBy}. ${t.signedDetail}. ${t.code}. ${t.canceled ?? ""}`}
      style={[ui.card, { gap: theme.space.sm, borderColor: theme.colors.ink }]}
    >
      {t.canceled && (
        <View
          style={{
            borderWidth: 2,
            borderColor: theme.colors.danger,
            borderRadius: theme.radii.medium,
            padding: theme.space.xs,
          }}
        >
          <Text style={[ui.text, { color: theme.colors.danger, fontFamily: theme.fonts.bold, textAlign: "center" }]}>
            {t.canceled}
          </Text>
        </View>
      )}
      <View
        style={[
          ui.row,
          {
            justifyContent: "space-between",
            borderBottomWidth: 1,
            borderBottomColor: theme.colors.ink,
            paddingBottom: theme.space.xs,
          },
        ]}
      >
        <Text style={[ui.text, { color: theme.colors.ink, fontFamily: theme.fonts.bold, flex: 1 }]}>{t.title}</Text>
        <Text style={[ui.text, { color: theme.colors.ink, fontFamily: theme.fonts.bold }]}>{t.amount}</Text>
      </View>
      <Text style={[ui.text, { color: theme.colors.ink }]}>{t.body}</Text>
      {t.method && <Text style={[ui.text, { color: theme.colors.ink }]}>{t.method}</Text>}
      <Text style={[ui.text, { color: theme.colors.ink, textAlign: "right" }]}>{t.place}</Text>
      <View
        style={{
          alignItems: "center",
          gap: 2,
          marginTop: theme.space.xs,
          borderWidth: 1,
          borderColor: theme.colors.ink,
          borderRadius: theme.radii.medium,
          padding: theme.space.sm,
        }}
      >
        <Text style={[ui.text, { color: theme.colors.ink, fontFamily: theme.fonts.semibold, textAlign: "center" }]}>
          {t.signedBy}
        </Text>
        <Text style={[ui.small, { textAlign: "center" }]}>{t.signedDetail}</Text>
        <Text style={[ui.small, { textAlign: "center" }]}>{t.code}</Text>
      </View>
      <Text style={[ui.small, { textAlign: "center" }]}>{t.footer}</Text>
    </View>
  );
}

// ---------------------------------------------------------------- receipt data

type DocumentChoice = FinanceDocumentKind | "NONE";

/**
 * "Dados do recibo": the name, optional CPF/CNPJ and city printed on every
 * receipt. Never a phone or an address.
 */
function IssuerForm({
  view,
  intro,
  submitLabel,
  onSaved,
}: {
  view: FinanceIssuerView;
  intro?: string;
  submitLabel: string;
  onSaved: (issuer: FinanceIssuer) => void;
}) {
  const api = useFinanceApi();
  const saved = view.issuer;
  const [name, setName] = useState(saved?.name ?? view.suggestion.name ?? "");
  const [choice, setChoice] = useState<DocumentChoice>(
    (saved?.document && financeDocumentKind(saved.document)) || "NONE",
  );
  const [document, setDocument] = useState(saved?.document ?? "");
  const start = saved ?? (view.suggestion.city && view.suggestion.state ? view.suggestion : null);
  const [city, setCity] = useState<Municipality | null>(
    () => (start?.city && start.state ? (findMunicipality(start.city, start.state) ?? null) : null),
  );
  const [problems, setProblems] = useState<Partial<Record<keyof FinanceIssuerInput, string>>>({});
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const cpf = choice === "CPF";
  async function save() {
    const input: FinanceIssuerInput = {
      name: normalizeFinanceText(name),
      document: choice === "NONE" ? null : cleanFinanceDocument(document) || null,
      city: city?.city ?? "",
      state: city?.state ?? "",
    };
    const found = financeIssuerProblems(input);
    if (choice !== "NONE") {
      const problem = input.document
        ? financeDocumentProblem(input.document, choice)
        : cpf
          ? "Digite o CPF ou marque “Não informar”."
          : "Digite o CNPJ ou marque “Não informar”.";
      if (problem) found.document = problem;
      else delete found.document;
    }
    if (found.city || found.state) found.city = "Busque e escolha a sua cidade na lista.";
    setProblems(found);
    if (Object.values(found).some(Boolean)) {
      setError("Confira os campos destacados.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      onSaved(await api.saveIssuer(saved?.version ?? null, input));
    } catch (cause) {
      if (cause instanceof AuthFailure && cause.code === "VALIDATION_ERROR" && cause.details) {
        const details = cause.details as { problems?: typeof problems };
        if (details.problems) setProblems(details.problems);
      }
      setError(failure(cause));
    } finally {
      setBusy(false);
    }
  }
  return (
    <View style={{ gap: theme.space.sm }}>
      {intro && <Text style={[ui.text, { color: theme.colors.ink }]}>{intro}</Text>}
      <View style={{ gap: theme.space.xs }}>
        <OminiInput
          wrap
          label="Seu nome ou o nome da sua empresa"
          placeholder="Ex.: Ana Souza Eletricista"
          value={name}
          maxLength={FINANCE_ISSUER_NAME_MAX}
          onChangeText={(value) => {
            setName(value);
            setProblems((current) => ({ ...current, name: undefined }));
            setError("");
          }}
          error={!!problems.name}
          hint="É quem assina o recibo, como quem recebeu o dinheiro."
        />
        {problems.name && <FieldError message={problems.name} />}
      </View>
      <Choices
        label="Seu CPF ou CNPJ (opcional)"
        value={choice}
        options={[
          { value: "CPF" as const, label: "CPF (pessoa)", icon: "person-outline" as const },
          { value: "CNPJ" as const, label: "CNPJ (empresa ou MEI)", icon: "business-outline" as const },
          { value: "NONE" as const, label: "Não informar" },
        ]}
        onChange={(next) => {
          if (next === choice) return;
          setChoice(next);
          setDocument("");
          setProblems((current) => ({ ...current, document: undefined }));
          setError("");
        }}
      />
      {choice !== "NONE" && (
        <View style={{ gap: theme.space.xs }}>
          <OminiInput
            label={cpf ? "CPF" : "CNPJ"}
            placeholder={cpf ? "000.000.000-00" : "00.000.000/0000-00"}
            value={formatFinanceDocument(document, choice)}
            maxLength={cpf ? 14 : 18}
            keyboardType={cpf ? "number-pad" : "default"}
            autoCapitalize="characters"
            autoCorrect={false}
            onChangeText={(value) => {
              setDocument(cleanFinanceDocument(value).slice(0, cpf ? 11 : 14));
              setProblems((current) => ({ ...current, document: undefined }));
              setError("");
            }}
            error={!!problems.document}
            hint="Aparece no recibo, embaixo do seu nome."
          />
          {problems.document && <FieldError message={problems.document} />}
        </View>
      )}
      <View style={{ gap: theme.space.xs }}>
        <CityPicker
          label="Cidade que aparece no recibo"
          value={city}
          onChange={(next) => {
            setCity(next);
            setProblems((current) => ({ ...current, city: undefined, state: undefined }));
            setError("");
          }}
        />
        {problems.city && <FieldError message={problems.city} />}
      </View>
      <Text style={ui.small}>
        Não coloque telefone nem endereço. Mudar estes dados vale só para os próximos recibos.
      </Text>
      {error ? <Feedback message={error} /> : null}
      <PrimaryButton title={submitLabel} icon="checkmark" loading={busy} disabled={busy} onPress={save} />
    </View>
  );
}

/** Finanças › Dados do recibo. */
export function FinanceIssuerScreen() {
  const api = useFinanceApi();
  const result = useRemote(useCallback(() => api.issuer(), [api]), true);
  const [done, setDone] = useState<FinanceIssuer | null>(null);
  const view = result.data;
  return (
    <ScreenContainer>
      <FinanceHeader
        title="Dados do recibo"
        subtitle="O seu nome e a cidade que aparecem nos recibos que você entrega aos clientes."
        onBack={leave}
      />
      {!view && result.error && (
        <>
          <Feedback message={result.error} />
          <PrimaryButton title="Tentar novamente" secondary onPress={result.reload} />
        </>
      )}
      {!view && !result.error && <Text style={ui.small}>Carregando…</Text>}
      {done && <Feedback error={false} message="Dados salvos. Eles valem para os próximos recibos." />}
      {view && (
        <IssuerForm
          key={done ? `saved:${done.version}` : "form"}
          view={done ? { ...view, issuer: done } : view}
          submitLabel="Salvar dados do recibo"
          onSaved={setDone}
        />
      )}
    </ScreenContainer>
  );
}

// ---------------------------------------------------------------- receipt screen

type Loaded = {
  entry: FinanceEntryDetail | null;
  receipt: FinanceReceipt | null;
  issuer: FinanceIssuerView | null;
  /** The registered client of the income: the receipt copies its name and document. */
  client: FinanceClient | null;
};

/** The active receipt of an income, if any. */
export const activeReceipt = (entry: Pick<FinanceEntryDetail, "receipts">) =>
  entry.receipts?.find((receipt) => !receipt.canceledAt) ?? null;

export const openReceipt = (params: { entryId: string } | { id: string }) =>
  router.push({ pathname: "/provider/finance/receipt", params });

/**
 * One receipt: opened from an income (emit it, or see the active one) or by
 * its id (also the canceled ones). Before the first receipt it asks for the
 * receipt data; when the income names nobody it asks who paid.
 */
export function FinanceReceiptScreen() {
  const params = useLocalSearchParams<{ entryId?: string; id?: string }>();
  const entryId = typeof params.entryId === "string" ? params.entryId : null;
  const id = !entryId && typeof params.id === "string" ? params.id : null;
  const api = useFinanceApi();
  const result = useRemote(
    useCallback(async (): Promise<Loaded> => {
      if (id) {
        const receipt = await api.receipt(id);
        // The income tells whether a new receipt can be issued; the receipt shows without it.
        const entry = await api.get(receipt.entryId).catch(() => null);
        return { entry, receipt, issuer: null, client: null };
      }
      if (!entryId) throw new Error("Recibo não encontrado.");
      const entry = await api.get(entryId);
      const active = activeReceipt(entry);
      if (active) return { entry, receipt: active, issuer: null, client: null };
      const [issuer, client] = await Promise.all([
        api.issuer(),
        entry.clientId
          ? api.clients().then((list) => list.find((item) => item.id === entry.clientId) ?? null)
          : Promise.resolve(null),
      ]);
      return { entry, receipt: null, issuer, client };
    }, [api, entryId, id]),
    true,
  );
  const data = result.data;
  return (
    <ScreenContainer>
      <FinanceHeader
        title={data?.receipt ? `Recibo Nº ${formatReceiptNumber(data.receipt.number)}` : "Recibo"}
        subtitle={data?.receipt ? undefined : "Recibo para entregar ao cliente que pagou."}
        onBack={leave}
      />
      {!data && result.error && (
        <>
          <Feedback message={result.error} />
          <PrimaryButton title="Tentar novamente" secondary onPress={result.reload} />
        </>
      )}
      {!data && !result.error && <Text style={ui.small}>Carregando…</Text>}
      {data?.receipt && (
        <ReceiptActions
          key={`${data.receipt.id}:${data.receipt.canceledAt ?? ""}`}
          receipt={data.receipt}
          entry={data.entry}
          fromEntry={!!entryId}
          onChanged={result.reload}
        />
      )}
      {data && !data.receipt && data.entry && data.issuer && (
        <IssueReceipt entry={data.entry} issuer={data.issuer} client={data.client} onIssued={result.reload} />
      )}
    </ScreenContainer>
  );
}

/** Send, cancel, or go to the income of an issued receipt. */
function ReceiptActions({
  receipt,
  entry,
  fromEntry,
  onChanged,
}: {
  receipt: FinanceReceipt;
  entry: FinanceEntryDetail | null;
  /** Opened from its income: once canceled, the income would show the form to issue. */
  fromEntry: boolean;
  onChanged: () => void;
}) {
  const api = useFinanceApi();
  const [sharing, setSharing] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const canceled = !!receipt.canceledAt;
  const others = entry?.receipts?.filter((other) => other.id !== receipt.id) ?? [];
  async function send() {
    setSharing(true);
    setError("");
    try {
      await shareReceipt(receipt);
    } catch (cause) {
      setError(cause instanceof Error && cause.message ? cause.message : "Não foi possível criar o PDF. Tente novamente.");
    } finally {
      setSharing(false);
    }
  }
  async function cancel() {
    const text = normalizeFinanceText(reason);
    setBusy(true);
    setError("");
    try {
      await api.cancelReceipt(receipt.id, text || null);
      setConfirm(false);
      // Show this receipt, now marked as canceled, with the way to issue a new one.
      if (fromEntry)
        router.replace({ pathname: "/provider/finance/receipt", params: { id: receipt.id } });
      else onChanged();
    } catch (cause) {
      setError(failure(cause));
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <ReceiptCard receipt={receipt} />
      {error ? <Feedback message={error} /> : null}
      {!canceled && (
        <>
          <PrimaryButton
            title="Enviar ao cliente"
            icon="share-outline"
            loading={sharing}
            disabled={sharing || busy}
            onPress={send}
          />
          <Text style={ui.small}>
            Cria um PDF do recibo e abre as opções do celular, como WhatsApp ou e-mail.
          </Text>
        </>
      )}
      {canceled && entry && !activeReceipt(entry) && (
        <>
          <Text style={[ui.text, { color: theme.colors.ink }]}>
            Este recibo foi cancelado. Agora você pode corrigir o ganho e emitir um recibo novo.
          </Text>
          <PrimaryButton
            title="Emitir recibo novo"
            icon="receipt-outline"
            onPress={() => router.replace({ pathname: "/provider/finance/receipt", params: { entryId: receipt.entryId } })}
          />
        </>
      )}
      <TextButton
        title="Ver o ganho deste recibo"
        icon="wallet-outline"
        onPress={() => router.push({ pathname: "/provider/finance/edit", params: { id: receipt.entryId } })}
      />
      {!canceled &&
        (confirm ? (
          <View style={[ui.card, { gap: theme.space.sm }]}>
            <Text style={[ui.text, { color: theme.colors.ink }]}>
              Cancelar o recibo Nº {formatReceiptNumber(receipt.number)}? Ele continua guardado, marcado como
              cancelado, e não pode voltar. Use quando o recibo saiu com algum dado errado.
            </Text>
            <OminiInput
              label="Motivo (opcional)"
              placeholder="Ex.: valor errado"
              value={reason}
              maxLength={FINANCE_CANCEL_REASON_MAX}
              onChangeText={setReason}
            />
            <PrimaryButton title="Cancelar recibo" variant="danger" icon="close-circle-outline" loading={busy} onPress={cancel} />
            <PrimaryButton title="Voltar" variant="ghost" disabled={busy} onPress={() => setConfirm(false)} />
          </View>
        ) : (
          <PrimaryButton
            title="Cancelar recibo"
            variant="danger"
            icon="close-circle-outline"
            disabled={sharing}
            onPress={() => setConfirm(true)}
          />
        ))}
      {others.length > 0 && (
        <>
          <SectionHeading title="Outros recibos deste ganho" />
          {others.map((other) => (
            <TextButton
              key={other.id}
              title={`Recibo Nº ${formatReceiptNumber(other.number)}${other.canceledAt ? " (cancelado)" : ""}`}
              icon="document-text-outline"
              onPress={() => openReceipt({ id: other.id })}
            />
          ))}
        </>
      )}
    </>
  );
}

/**
 * Before the first receipt: the receipt data. Then a preview of what the
 * receipt will say, who paid (asked only when the income names nobody) and
 * "Emitir recibo".
 */
function IssueReceipt({
  entry,
  issuer,
  client,
  onIssued,
}: {
  entry: FinanceEntryDetail;
  issuer: FinanceIssuerView;
  client: FinanceClient | null;
  onIssued: () => void;
}) {
  const api = useFinanceApi();
  const [saved, setSaved] = useState<FinanceIssuer | null>(issuer.issuer);
  const [editing, setEditing] = useState(!issuer.issuer);
  const named = !!(entry.clientId || entry.clientName);
  const [payerName, setPayerName] = useState("");
  const [choice, setChoice] = useState<DocumentChoice>("NONE");
  const [payerDocument, setPayerDocument] = useState("");
  const [problems, setProblems] = useState<{ payerName?: string; payerDocument?: string }>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  /** One key per distinct payload: a retry never issues two receipts. */
  const pending = useRef<{ body: string; key: string } | null>(null);
  if (entry.kind !== "INCOME" || entry.status !== "RECEIVED" || entry.deletedAt)
    return (
      <Feedback
        message={
          entry.deletedAt
            ? "Este ganho está em Excluídos recentemente. Restaure-o para emitir o recibo."
            : "Só dá para emitir recibo de um valor já recebido. Marque o ganho como recebido primeiro."
        }
      />
    );
  if (editing || !saved)
    return (
      <IssuerForm
        view={{ ...issuer, issuer: saved }}
        intro={
          saved
            ? "Confira os seus dados. Eles aparecem nos próximos recibos."
            : "Antes do primeiro recibo, confira os seus dados. Eles aparecem em todos os recibos e ficam guardados para os próximos."
        }
        submitLabel={saved ? "Salvar e voltar ao recibo" : "Salvar e continuar"}
        onSaved={(next) => {
          setSaved(next);
          setEditing(false);
        }}
      />
    );
  const cpf = choice === "CPF";
  async function issue() {
    let payer: { name: string; document: string | null } | undefined;
    if (!named) {
      const input = {
        name: normalizeFinanceText(payerName),
        document: choice === "NONE" ? null : cleanFinanceDocument(payerDocument) || null,
      };
      const found = financeClientProblems(input);
      const next: typeof problems = {};
      if (found.name) next.payerName = input.name ? found.name : "Escreva o nome de quem pagou.";
      if (choice !== "NONE") {
        const problem = input.document
          ? financeDocumentProblem(input.document, choice)
          : "Digite o documento ou marque “Não informar”.";
        if (problem) next.payerDocument = problem;
      }
      setProblems(next);
      if (next.payerName || next.payerDocument) {
        setError("Confira os campos destacados.");
        return;
      }
      payer = input;
    }
    const body = JSON.stringify(payer ?? null);
    if (pending.current?.body !== body) pending.current = { body, key: randomUUID() };
    setBusy(true);
    setError("");
    try {
      await api.issueReceipt(entry.id, pending.current.key, payer);
      pending.current = null;
      onIssued();
    } catch (cause) {
      if (cause instanceof AuthFailure && cause.code === "RECEIPT_ALREADY_ISSUED") return onIssued();
      if (cause instanceof AuthFailure && cause.code === "ISSUER_REQUIRED") setEditing(true);
      if (cause instanceof AuthFailure && cause.code === "PAYER_REQUIRED")
        setProblems({ payerName: "Escreva o nome de quem pagou." });
      if (cause instanceof AuthFailure && cause.code === "VALIDATION_ERROR" && cause.details) {
        const details = cause.details as { problems?: typeof problems };
        if (details.problems) setProblems(details.problems);
      }
      setError(failure(cause));
    } finally {
      setBusy(false);
    }
  }
  const who = named ? (client?.name ?? entry.clientName ?? "o cliente") : normalizeFinanceText(payerName) || "…";
  /** The registered client's CPF/CNPJ goes on the receipt: shown before issuing. */
  const clientDocument = client?.document ? documentText(client.document) : "";
  return (
    <>
      <View style={[ui.card, { backgroundColor: theme.colors.pale, borderWidth: 0, gap: theme.space.xs }]}>
        <Text style={ui.label}>CONFIRA ANTES DE EMITIR</Text>
        <Text style={[ui.text, { color: theme.colors.ink }]}>
          Recebi de <Text style={{ fontFamily: theme.fonts.semibold }}>{who}</Text>
          {clientDocument ? <Text style={{ fontFamily: theme.fonts.semibold }}>, {clientDocument},</Text> : null} a
          quantia de{" "}
          <Text style={{ fontFamily: theme.fonts.semibold }}>{formatBrl(entry.amountCents)}</Text> (
          {brlInWords(entry.amountCents)}), referente a {entry.description}.
        </Text>
        <Text style={ui.small}>
          Recebido em {formatFinanceDate(entry.receivedOn ?? entry.occurredOn)}
          {entry.paymentMethod ? ` · ${FINANCE_PAYMENT_METHOD_LABELS[entry.paymentMethod]}` : ""}.
        </Text>
        {clientDocument ? (
          <Text style={ui.small}>
            O {financeDocumentKind(client!.document!) ?? "documento"} vem do cadastro do cliente em Finanças › Clientes. Se
            não quiser que ele saia no recibo, tire o documento de lá antes de emitir.
          </Text>
        ) : null}
        <Text style={ui.small}>
          Quem recebeu: {saved.name}
          {saved.document ? ` (${documentText(saved.document)})` : ""} · {saved.city} ({saved.state}).
        </Text>
        <TextButton title="Mudar meus dados do recibo" icon="create-outline" onPress={() => setEditing(true)} />
      </View>
      {!named && (
        <View style={{ gap: theme.space.sm }}>
          <SectionHeading title="Quem pagou?" />
          <View style={{ gap: theme.space.xs }}>
            <OminiInput
              wrap
              label="Nome de quem pagou"
              placeholder="Ex.: Maria Souza"
              value={payerName}
              maxLength={FINANCE_CLIENT_NAME_MAX}
              onChangeText={(value) => {
                setPayerName(value);
                setProblems((current) => ({ ...current, payerName: undefined }));
                setError("");
              }}
              error={!!problems.payerName}
              hint="Este ganho não tem cliente. O nome sai só no recibo."
            />
            {problems.payerName && <FieldError message={problems.payerName} />}
          </View>
          <Choices
            label="CPF ou CNPJ de quem pagou (opcional)"
            value={choice}
            options={[
              { value: "CPF" as const, label: "CPF (pessoa)", icon: "person-outline" as const },
              { value: "CNPJ" as const, label: "CNPJ (empresa)", icon: "business-outline" as const },
              { value: "NONE" as const, label: "Não informar" },
            ]}
            onChange={(next) => {
              if (next === choice) return;
              setChoice(next);
              setPayerDocument("");
              setProblems((current) => ({ ...current, payerDocument: undefined }));
            }}
          />
          {choice !== "NONE" && (
            <View style={{ gap: theme.space.xs }}>
              <OminiInput
                label={cpf ? "CPF" : "CNPJ"}
                placeholder={cpf ? "000.000.000-00" : "00.000.000/0000-00"}
                value={formatFinanceDocument(payerDocument, choice)}
                maxLength={cpf ? 14 : 18}
                keyboardType={cpf ? "number-pad" : "default"}
                autoCapitalize="characters"
                autoCorrect={false}
                onChangeText={(value) => {
                  setPayerDocument(cleanFinanceDocument(value).slice(0, cpf ? 11 : 14));
                  setProblems((current) => ({ ...current, payerDocument: undefined }));
                  setError("");
                }}
                error={!!problems.payerDocument}
              />
              {problems.payerDocument && <FieldError message={problems.payerDocument} />}
            </View>
          )}
        </View>
      )}
      <Text style={ui.small}>
        Depois de emitido, o valor, a data, o cliente e o que foi feito deste ganho ficam travados. Para mudar,
        cancele o recibo.
      </Text>
      {error ? <Feedback message={error} /> : null}
      <PrimaryButton title="Emitir recibo" icon="receipt-outline" loading={busy} disabled={busy} onPress={issue} />
    </>
  );
}

// ---------------------------------------------------------------- links

/**
 * Under an income of a service: "Emitir recibo" or "Ver recibo Nº 0001" once
 * received; while still to receive, why there is no receipt yet.
 */
export function ReceiptLink({ entry, number }: { entry: FinanceEntry; number: number | null }) {
  if (entry.kind !== "INCOME") return null;
  if (entry.status !== "RECEIVED")
    return <Text style={ui.small}>O recibo fica disponível quando você marcar este valor como recebido.</Text>;
  // A real button, not a line of text: issuing is an action; seeing it, a quieter one.
  return (
    <PrimaryButton
      title={number ? `Ver recibo Nº ${formatReceiptNumber(number)}` : "Emitir recibo"}
      variant={number ? "outline" : "dark"}
      icon={number ? "document-text-outline" : "receipt-outline"}
      onPress={() => openReceipt({ entryId: entry.id })}
    />
  );
}

/**
 * In the form of an income: with an active receipt, what stays as the
 * receipt says; once received without one, a way to issue it.
 */
export function ReceiptNotice({ entry }: { entry: FinanceEntryDetail }) {
  if (entry.kind !== "INCOME" || entry.deletedAt) return null;
  const active = activeReceipt(entry);
  if (active)
    return (
      <View style={[ui.card, { backgroundColor: theme.colors.pale, borderWidth: 0, gap: theme.space.xs }]}>
        <Text style={ui.label}>RECIBO Nº {formatReceiptNumber(active.number)} EMITIDO</Text>
        <Text style={[ui.text, { color: theme.colors.ink }]}>
          O valor, a data do recebimento, a forma de pagamento, o cliente e o que foi feito ficam como estão no
          recibo. Para mudar, cancele o recibo antes.
        </Text>
        <TextButton title="Ver recibo" icon="receipt-outline" onPress={() => openReceipt({ id: active.id })} />
      </View>
    );
  if (entry.status !== "RECEIVED") return null;
  return (
    <PrimaryButton
      title="Emitir recibo deste ganho"
      variant="dark"
      icon="receipt-outline"
      onPress={() => openReceipt({ entryId: entry.id })}
    />
  );
}
