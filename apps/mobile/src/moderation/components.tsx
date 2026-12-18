import { useCallback, useMemo, useRef, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import {
  REPORT_DETAILS_MAX,
  REPORT_DETAILS_MIN,
  REPORT_DETAILS_REQUIRED,
  REPORT_REASONS_BY_TARGET,
  REPORT_REASON_LABELS,
  REPORT_STATUS_LABELS,
  type BlockInput,
  type ReportReason,
  type ReportTarget,
} from "@omini/shared";
import { useSession } from "../auth/session";
import { AuthFailure } from "../auth/api";
import {
  EmptyState,
  Feedback,
  OminiInput,
  PrimaryButton,
  TextButton,
  ui,
} from "../components/ui";
import { FlowDialog } from "../marketplace/provider/FlowUI";
import { useRemote } from "../marketplace/hooks";
import { theme } from "../theme";
import { ModerationApi } from "./api";
const errorMessage = (error: unknown) =>
  error instanceof AuthFailure
    ? error.message
    : "Não foi possível concluir. Tente novamente.";
const shortDate = (iso: string) =>
  new Date(iso).toLocaleDateString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  });
export function useModerationApi() {
  const { manager, state } = useSession();
  return useMemo(
    () => new ModerationApi(manager),
    [manager, state.user?.id, state.entryRevision],
  );
}
export interface ReportTargetRef {
  type: ReportTarget;
  /** Provider profile id for PROVIDER, request id for the others. */
  id: string;
  /** Who is being reported, as the viewer sees it. */
  name: string;
  /** Only the client of a request may say the service was not provided. */
  asClient?: boolean;
}
const reportCopy: Record<ReportTarget, { title: string; intro: string }> = {
  PROVIDER: {
    title: "Denunciar perfil",
    intro:
      "Conte o que há de errado com este perfil. A equipe do Omini analisa cada denúncia.",
  },
  REQUEST_USER: {
    title: "Denunciar participante",
    intro:
      "Conte o que aconteceu neste atendimento. A equipe do Omini analisa cada denúncia. Se ela for confirmada, uma avaliação que essa pessoa tenha feito sobre você neste atendimento deixa de contar na sua reputação.",
  },
};
export function ReportDialog({
  target,
  onClose,
}: {
  target: ReportTargetRef | null;
  onClose: () => void;
}) {
  const api = useModerationApi();
  const [reason, setReason] = useState<ReportReason | null>(null),
    [details, setDetails] = useState(""),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [done, setDone] = useState(false);
  const flight = useRef(false);
  const reasons = target
    ? REPORT_REASONS_BY_TARGET[target.type].filter(
        (r) => r !== "SERVICE_NOT_PROVIDED" || target.asClient,
      )
    : [];
  const chosen = reasons.length === 1 ? reasons[0] : reason;
  const needsDetails = !!chosen && REPORT_DETAILS_REQUIRED.includes(chosen);
  function close() {
    if (busy) return;
    setReason(null);
    setDetails("");
    setError("");
    setDone(false);
    onClose();
  }
  async function submit() {
    if (!target || flight.current) return;
    if (!chosen) {
      setError("Escolha o motivo.");
      return;
    }
    const text = details.trim();
    if (needsDetails && text.length < REPORT_DETAILS_MIN) {
      setError(
        `Explique o motivo com pelo menos ${REPORT_DETAILS_MIN} caracteres.`,
      );
      return;
    }
    flight.current = true;
    setBusy(true);
    setError("");
    try {
      await api.report({
        targetType: target.type,
        targetId: target.id,
        reason: chosen,
        ...(text ? { details: text } : {}),
      });
      setDone(true);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      flight.current = false;
      setBusy(false);
    }
  }
  const copy = target ? reportCopy[target.type] : reportCopy.PROVIDER;
  return (
    <FlowDialog visible={!!target} title={copy.title} onClose={close}>
      {target &&
        (done ? (
          <>
            <Feedback
              error={false}
              message="Denúncia enviada. Vamos analisar e você acompanha o andamento em Minha conta."
            />
            <Text style={ui.text}>
              {target.name} não fica sabendo quem fez a denúncia.
            </Text>
            <PrimaryButton title="Concluir" onPress={close} />
          </>
        ) : (
          <>
            <Text style={ui.text}>{copy.intro}</Text>
            <View style={[ui.card, { gap: theme.space.xxs }]}>
              <Text style={ui.label}>
                {target.type === "PROVIDER" ? "PERFIL" : "ATENDIMENTO COM"}
              </Text>
              <Text style={[ui.text, { color: theme.colors.ink }]}>
                {target.name}
              </Text>
            </View>
            {reasons.length > 1 && (
              <View
                accessibilityRole="radiogroup"
                accessibilityLabel="Motivo da denúncia"
                style={{ gap: theme.space.xs }}
              >
                <Text style={ui.label}>MOTIVO</Text>
                {reasons.map((item) => {
                  const selected = chosen === item;
                  return (
                    <Pressable
                      key={item}
                      accessibilityRole="radio"
                      accessibilityState={{ checked: selected, disabled: busy }}
                      accessibilityLabel={REPORT_REASON_LABELS[item]}
                      disabled={busy}
                      onPress={() => {
                        setReason(item);
                        setError("");
                      }}
                      style={({ pressed }) => [
                        styles.option,
                        selected && styles.optionSelected,
                        { opacity: pressed ? 0.7 : 1 },
                      ]}
                    >
                      <Ionicons
                        name={selected ? "radio-button-on" : "radio-button-off"}
                        size={22}
                        color={
                          selected ? theme.colors.focus : theme.colors.muted
                        }
                        accessible={false}
                      />
                      <Text style={[ui.text, styles.optionText]}>
                        {REPORT_REASON_LABELS[item]}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            )}
            <OminiInput
              label={
                needsDetails
                  ? "Explique o que aconteceu"
                  : "Detalhes (opcional)"
              }
              accessibilityLabel="Detalhes da denúncia"
              hint={`${needsDetails ? `Mínimo de ${REPORT_DETAILS_MIN} caracteres. ` : ""}Não informe documentos, senhas ou dados de terceiros.`}
              multiline
              maxLength={REPORT_DETAILS_MAX}
              editable={!busy}
              value={details}
              onChangeText={setDetails}
            />
            {!!error && <Feedback message={error} />}
            <PrimaryButton
              title="Enviar denúncia"
              loading={busy}
              onPress={() => void submit()}
            />
            <TextButton title="Voltar" disabled={busy} onPress={close} />
          </>
        ))}
    </FlowDialog>
  );
}
export function BlockDialog({
  target,
  onClose,
  onBlocked,
}: {
  target: { input: BlockInput; name: string } | null;
  onClose: () => void;
  onBlocked?: () => void;
}) {
  const api = useModerationApi();
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [done, setDone] = useState(false);
  const flight = useRef(false);
  function close() {
    if (busy) return;
    const blocked = done;
    setError("");
    setDone(false);
    onClose();
    if (blocked) onBlocked?.();
  }
  async function submit() {
    if (!target || flight.current) return;
    flight.current = true;
    setBusy(true);
    setError("");
    try {
      await api.block(target.input);
      setDone(true);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      flight.current = false;
      setBusy(false);
    }
  }
  return (
    <FlowDialog
      visible={!!target}
      title={target ? `Bloquear ${target.name}?` : "Bloquear"}
      onClose={close}
    >
      {target &&
        (done ? (
          <>
            <Feedback error={false} message={`${target.name} foi bloqueado.`} />
            <Text style={ui.text}>
              Para desfazer, abra Minha conta e toque em Contas bloqueadas.
            </Text>
            <PrimaryButton title="Concluir" onPress={close} />
          </>
        ) : (
          <>
            <View style={{ gap: theme.space.xs }}>
              {[
                "Vocês deixam de aparecer um para o outro na busca.",
                "Nenhum dos dois consegue abrir uma nova solicitação para o outro.",
                "Solicitações já em andamento continuam normalmente.",
                "A outra pessoa não é avisada do bloqueio.",
              ].map((line) => (
                <View key={line} style={[ui.row, { alignItems: "flex-start" }]}>
                  <Ionicons
                    name="ellipse"
                    size={6}
                    color={theme.colors.ink}
                    style={{ marginTop: 9 }}
                    accessible={false}
                  />
                  <Text style={[ui.text, { flex: 1 }]}>{line}</Text>
                </View>
              ))}
            </View>
            {!!error && <Feedback message={error} />}
            <PrimaryButton
              variant="danger"
              icon="ban-outline"
              title="Bloquear"
              loading={busy}
              onPress={() => void submit()}
            />
            <TextButton title="Voltar" disabled={busy} onPress={close} />
          </>
        ))}
    </FlowDialog>
  );
}
/** Discreet "something wrong?" block used on profile and request screens. */
export function SafetyActions({
  title,
  report,
  block,
  onBlocked,
}: {
  title: string;
  report: ReportTargetRef;
  block: { input: BlockInput; name: string; label: string };
  onBlocked?: () => void;
}) {
  const [reporting, setReporting] = useState<ReportTargetRef | null>(null);
  const [blocking, setBlocking] = useState(false);
  return (
    <View style={[ui.card, { gap: theme.space.xxs }]}>
      <Text accessibilityRole="header" style={ui.label}>
        {title}
      </Text>
      <TextButton
        title={reportCopy[report.type].title}
        icon="flag-outline"
        onPress={() => setReporting(report)}
      />
      <TextButton
        title={block.label}
        icon="ban-outline"
        onPress={() => setBlocking(true)}
      />
      <ReportDialog target={reporting} onClose={() => setReporting(null)} />
      <BlockDialog
        target={blocking ? block : null}
        onClose={() => setBlocking(false)}
        onBlocked={onBlocked}
      />
    </View>
  );
}
/** "Segurança" card in the account screen: blocked accounts and own reports. */
export function SafetyCard() {
  const [open, setOpen] = useState<"blocks" | "reports" | null>(null);
  return (
    <View style={[ui.card, { gap: theme.space.xxs }]}>
      <Text accessibilityRole="header" style={ui.section}>
        Segurança
      </Text>
      <Text style={ui.small}>
        Gerencie quem você bloqueou e acompanhe suas denúncias.
      </Text>
      <TextButton
        title="Contas bloqueadas"
        icon="ban-outline"
        onPress={() => setOpen("blocks")}
      />
      <TextButton
        title="Minhas denúncias"
        icon="flag-outline"
        onPress={() => setOpen("reports")}
      />
      <FlowDialog
        visible={open === "blocks"}
        title="Contas bloqueadas"
        onClose={() => setOpen(null)}
      >
        {open === "blocks" && <BlockedList onClose={() => setOpen(null)} />}
      </FlowDialog>
      <FlowDialog
        visible={open === "reports"}
        title="Minhas denúncias"
        onClose={() => setOpen(null)}
      >
        {open === "reports" && <ReportList onClose={() => setOpen(null)} />}
      </FlowDialog>
    </View>
  );
}
function BlockedList({ onClose }: { onClose: () => void }) {
  const api = useModerationApi();
  const result = useRemote(useCallback(() => api.blocks(), [api]));
  const [busy, setBusy] = useState(""),
    [error, setError] = useState(""),
    [message, setMessage] = useState("");
  async function unblock(id: string, name: string) {
    if (busy) return;
    setBusy(id);
    setError("");
    setMessage("");
    try {
      await api.unblock(id);
      setMessage(`${name} foi desbloqueado.`);
      result.reload();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy("");
    }
  }
  return (
    <>
      {!!message && <Feedback message={message} error={false} />}
      {!!error && <Feedback message={error} />}
      {result.error && <Feedback message={result.error} />}
      {result.data?.length === 0 && (
        <EmptyState
          title="Nenhuma conta bloqueada"
          description="Você pode bloquear um profissional pelo perfil dele ou a outra parte pela solicitação."
        />
      )}
      {result.data?.map((item) => (
        <View key={item.id} style={[ui.card, styles.listRow]}>
          <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
            <Text style={[ui.text, styles.strong]}>{item.name}</Text>
            <Text style={ui.small}>
              Bloqueado em {shortDate(item.createdAt)}
            </Text>
          </View>
          <PrimaryButton
            secondary
            title={`Desbloquear ${item.name}`}
            loading={busy === item.id}
            disabled={!!busy && busy !== item.id}
            onPress={() => void unblock(item.id, item.name)}
          />
        </View>
      ))}
      <TextButton title="Voltar" onPress={onClose} />
    </>
  );
}
function ReportList({ onClose }: { onClose: () => void }) {
  const api = useModerationApi();
  const result = useRemote(useCallback(() => api.mine(), [api]));
  return (
    <>
      {result.error && <Feedback message={result.error} />}
      {result.data?.total === 0 && (
        <EmptyState
          title="Nenhuma denúncia enviada"
          description="Quando você denunciar um perfil ou um atendimento, o andamento aparece aqui."
        />
      )}
      {result.data?.items.map((item) => (
        <View
          key={item.id}
          accessible
          accessibilityLabel={`${item.targetName}. ${REPORT_REASON_LABELS[item.reason]}. ${REPORT_STATUS_LABELS[item.status]}. Enviada em ${shortDate(item.createdAt)}.`}
          style={[ui.card, { gap: 2 }]}
        >
          <View style={[ui.row, { justifyContent: "space-between" }]}>
            <Text style={[ui.text, styles.strong, { flex: 1 }]}>
              {item.targetName}
            </Text>
            <Text style={styles.status}>
              {REPORT_STATUS_LABELS[item.status]}
            </Text>
          </View>
          <Text style={ui.small}>{REPORT_REASON_LABELS[item.reason]}</Text>
          <Text style={ui.small}>Enviada em {shortDate(item.createdAt)}</Text>
        </View>
      ))}
      <Text style={ui.small}>
        Por privacidade, não informamos as medidas aplicadas à outra conta.
      </Text>
      <TextButton title="Voltar" onPress={onClose} />
    </>
  );
}
const styles = StyleSheet.create({
  option: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.space.sm,
    minHeight: 48,
    paddingHorizontal: theme.space.sm,
    borderRadius: theme.radii.small,
    borderWidth: 1,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surface,
  },
  optionSelected: {
    borderColor: theme.colors.focus,
    backgroundColor: theme.colors.pale,
  },
  optionText: { flex: 1, color: theme.colors.ink },
  listRow: { gap: theme.space.sm },
  strong: { color: theme.colors.ink, fontFamily: theme.fonts.semibold },
  status: {
    fontFamily: theme.fonts.semibold,
    fontSize: theme.type.small,
    color: theme.colors.focus,
  },
});
