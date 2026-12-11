import { useEffect, useRef, useState } from "react";
import { AppState, Text, View } from "react-native";
import {
  APPEAL_MESSAGE_MAX,
  APPEAL_MESSAGE_MIN,
  APPEAL_STATUSES,
  APPEAL_STATUS_LABELS,
  SANCTION_REASONS,
  SANCTION_REASON_LABELS,
  type AccountNotice,
  type SuspensionNotice,
} from "@omini/shared";
import { AuthApi, AuthFailure } from "../auth/api";
import {
  Feedback,
  OminiInput,
  PrimaryButton,
  TextButton,
  ui,
} from "../components/ui";
import { useSession } from "../auth/session";
import { FlowDialog } from "../marketplace/provider/FlowUI";
import { theme } from "../theme";
import { useModerationApi } from "./components";
const record = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === "object";
const date = (v: unknown) =>
  typeof v === "string" && Number.isFinite(Date.parse(v));
/** The suspension sent with 403 ACCOUNT_SUSPENDED, or null if absent/invalid. */
export function suspensionOf(error: unknown): SuspensionNotice | null {
  if (!(error instanceof AuthFailure) || error.code !== "ACCOUNT_SUSPENDED")
    return null;
  const d = error.details;
  if (
    !record(d) ||
    !(SANCTION_REASONS as readonly unknown[]).includes(d.reason) ||
    !date(d.createdAt) ||
    !(d.endsAt === null || date(d.endsAt)) ||
    !(d.appealToken === null || typeof d.appealToken === "string") ||
    !(
      d.appeal === null ||
      (record(d.appeal) &&
        (APPEAL_STATUSES as readonly unknown[]).includes(d.appeal.status) &&
        date(d.appeal.createdAt))
    )
  )
    return null;
  return d as unknown as SuspensionNotice;
}
const longDate = (iso: string) =>
  new Date(iso).toLocaleString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
/** Shown in place of the login form when the account is suspended. */
export function SuspendedNotice({
  notice,
  onBack,
  api = new AuthApi(),
}: {
  notice: SuspensionNotice;
  onBack: () => void;
  api?: Pick<AuthApi, "appeal">;
}) {
  const [message, setMessage] = useState(""),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [sent, setSent] = useState(false);
  const flight = useRef(false);
  async function submit() {
    if (flight.current || !notice.appealToken) return;
    const text = message.trim();
    if (text.length < APPEAL_MESSAGE_MIN) {
      setError(
        `Explique o pedido com pelo menos ${APPEAL_MESSAGE_MIN} caracteres.`,
      );
      return;
    }
    flight.current = true;
    setBusy(true);
    setError("");
    try {
      await api.appeal(notice.appealToken, text);
      setSent(true);
    } catch (e) {
      setError(
        e instanceof AuthFailure
          ? e.message
          : "Não foi possível enviar agora. Tente novamente.",
      );
    } finally {
      flight.current = false;
      setBusy(false);
    }
  }
  const appealStatus = sent ? "OPEN" : notice.appeal?.status;
  return (
    <View style={{ gap: theme.space.md }}>
      <View style={[ui.card, { gap: theme.space.xs }]}>
        <Text accessibilityRole="header" style={ui.section}>
          Sua conta está suspensa
        </Text>
        <Text style={ui.text}>
          {notice.endsAt
            ? `A suspensão termina em ${longDate(notice.endsAt)}. Depois disso, é só entrar de novo.`
            : "A suspensão não tem data para terminar."}
        </Text>
        <Text style={ui.label}>MOTIVO</Text>
        <Text style={[ui.text, { color: theme.colors.ink }]}>
          {SANCTION_REASON_LABELS[notice.reason]}
        </Text>
        <Text style={ui.small}>
          Enquanto isso, seu perfil não aparece na busca e você não consegue
          entrar. Solicitações já abertas continuam com a outra parte.
        </Text>
      </View>
      {appealStatus ? (
        <View style={[ui.card, { gap: theme.space.xs }]}>
          <Text style={ui.label}>PEDIDO DE REVISÃO</Text>
          <Text style={[ui.text, { color: theme.colors.ink }]}>
            {APPEAL_STATUS_LABELS[appealStatus]}
          </Text>
          <Text style={ui.small}>
            {appealStatus === "OPEN"
              ? "A equipe do Omini vai analisar. Se o pedido for aceito, você volta a entrar normalmente."
              : appealStatus === "REJECTED"
                ? "A equipe manteve a suspensão. Cada suspensão aceita um único pedido de revisão."
                : "O pedido foi aceito."}
          </Text>
        </View>
      ) : notice.appealToken ? (
        <View style={{ gap: theme.space.sm }}>
          <Text style={ui.text}>
            Se acha que houve um engano, explique abaixo. A equipe do Omini
            analisa cada pedido uma vez.
          </Text>
          <OminiInput
            label="Pedido de revisão"
            accessibilityLabel="Pedido de revisão"
            hint={`Mínimo de ${APPEAL_MESSAGE_MIN} caracteres. Não informe senhas nem documentos.`}
            multiline
            maxLength={APPEAL_MESSAGE_MAX}
            editable={!busy}
            value={message}
            onChangeText={setMessage}
          />
          {!!error && <Feedback message={error} />}
          <PrimaryButton
            title="Pedir revisão"
            loading={busy}
            onPress={() => void submit()}
          />
        </View>
      ) : null}
      <TextButton title="Voltar" disabled={busy} onPress={onBack} />
    </View>
  );
}
/** Shows pending warnings once, when the app opens or comes back. */
export function WarningNoticeHost() {
  const { state } = useSession();
  const api = useModerationApi();
  const [queue, setQueue] = useState<AccountNotice[]>([]),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const userId = state.user?.id;
  useEffect(() => {
    if (!userId) {
      setQueue([]);
      return;
    }
    let live = true;
    const load = () =>
      api.notices().then(
        (items) => live && setQueue(items),
        () => undefined, // Not critical: tried again on the next opening.
      );
    void load();
    const sub = AppState.addEventListener("change", (value) => {
      if (value === "active") void load();
    });
    return () => {
      live = false;
      sub.remove();
    };
  }, [api, userId]);
  const current = queue[0];
  async function acknowledge() {
    if (!current || busy) return;
    setBusy(true);
    setError("");
    try {
      await api.acknowledge(current.id);
      setQueue((items) => items.filter((n) => n.id !== current.id));
    } catch (e) {
      if (e instanceof AuthFailure && e.status === 404)
        setQueue((items) => items.filter((n) => n.id !== current.id));
      else
        setError(
          e instanceof AuthFailure
            ? e.message
            : "Não foi possível confirmar agora. Tente novamente.",
        );
    } finally {
      setBusy(false);
    }
  }
  if (!current) return null;
  return (
    <FlowDialog
      visible
      title="Advertência da equipe Omini"
      onClose={() => undefined}
    >
      <View style={{ gap: theme.space.md }}>
        <Text style={ui.text}>
          Sua conta recebeu uma advertência em{" "}
          {new Date(current.createdAt).toLocaleDateString("pt-BR")}.
        </Text>
        <View style={[ui.card, { gap: theme.space.xs }]}>
          <Text style={ui.label}>MOTIVO</Text>
          <Text style={[ui.text, { color: theme.colors.ink }]}>
            {SANCTION_REASON_LABELS[current.reason]}
          </Text>
        </View>
        <Text style={ui.small}>
          Sua conta continua funcionando normalmente. Se a conduta se repetir, a
          conta pode ser suspensa.
        </Text>
        {!!error && <Feedback message={error} />}
        <PrimaryButton
          title="Entendi"
          loading={busy}
          onPress={() => void acknowledge()}
        />
      </View>
    </FlowDialog>
  );
}
