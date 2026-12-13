import { useState } from "react";
import {
  REPORT_DECISIONS,
  REPORT_REASON_LABELS,
  REPORT_STATUS_LABELS,
  REQUEST_STATUS_LABELS,
  SANCTION_REASON_LABELS,
  SANCTION_REASONS,
  SUSPENSION_DURATION_LABELS,
  SUSPENSION_DURATIONS,
  type AdminReportCase,
  type ReportDecision,
  type RequestStatus,
} from "@omini/shared";
import type { AdminApi } from "../api";
import { formatDateTime } from "../format";
import {
  buildDecision,
  EMPTY_DECISION,
  type DecisionForm,
  type SanctionChoice,
} from "../forms";
import {
  Choice,
  ErrorBanner,
  Notice,
  NoteField,
  Section,
  errorMessage,
  useLoad,
} from "../ui";
import { TARGET_LABELS } from "./Reports";
import { UserSummary } from "./Users";

const EVENT_LABELS: Record<string, string> = {
  CREATED: "Denúncia recebida",
  CLAIMED: "Assumida para análise",
  DECIDED: "Decidida",
};
const DECISION_LABELS: Record<ReportDecision, string> = {
  UPHELD: "Procedente",
  DISMISSED: "Improcedente",
};
const SANCTION_CHOICES = ["NONE", "WARNING", "SUSPENSION"] as const;
const SANCTION_CHOICE_LABELS: Record<SanctionChoice, string> = {
  NONE: "Sem sanção",
  WARNING: "Advertência",
  SUSPENSION: "Suspensão",
};

function requestStatus(status: string) {
  return REQUEST_STATUS_LABELS[status as RequestStatus] ?? status;
}

export function ReportCase(props: {
  api: AdminApi;
  id: string;
  onBack: () => void;
  onUser: (userId: string) => void;
}) {
  const { data, error, loading, reload } = useLoad(
    () => props.api.reportCase(props.id),
    props.id,
  );
  const [notice, setNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const act = async (run: () => Promise<unknown>, done: string) => {
    setBusy(true);
    setActionError(null);
    setNotice(null);
    try {
      await run();
      setNotice(done);
      reload();
    } catch (e) {
      setActionError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <button type="button" className="back" onClick={props.onBack}>
        ← Voltar
      </button>
      <ErrorBanner message={error} />
      {loading && !data && <p className="muted">Carregando…</p>}
      {data && (
        <>
          <Section title="Denúncia">
            <dl className="facts">
              <dt>Situação</dt>
              <dd>
                <span className={`status status-${data.status.toLowerCase()}`}>
                  {REPORT_STATUS_LABELS[data.status]}
                </span>
              </dd>
              <dt>Sobre</dt>
              <dd>{TARGET_LABELS[data.targetType]}</dd>
              <dt>Motivo</dt>
              <dd>{REPORT_REASON_LABELS[data.reason]}</dd>
              <dt>Detalhes</dt>
              <dd className="prose">{data.details || "—"}</dd>
              <dt>Quem denunciou</dt>
              <dd>{data.reporterName} (nunca é revelado à conta denunciada)</dd>
              <dt>Recebida em</dt>
              <dd>{formatDateTime(data.createdAt)}</dd>
              {data.resolvedAt && (
                <>
                  <dt>Decidida em</dt>
                  <dd>{formatDateTime(data.resolvedAt)}</dd>
                </>
              )}
            </dl>
            {data.status === "OPEN" && (
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  act(
                    () => props.api.claim(data.id),
                    "Denúncia assumida para análise.",
                  )
                }
              >
                Assumir análise
              </button>
            )}
          </Section>
          {data.request && (
            <Section title="Atendimento">
              <dl className="facts">
                <dt>Serviço</dt>
                <dd>{data.request.serviceTitle}</dd>
                <dt>Situação</dt>
                <dd>{requestStatus(data.request.status)}</dd>
                <dt>Criado em</dt>
                <dd>{formatDateTime(data.request.createdAt)}</dd>
                <dt>Concluído em</dt>
                <dd>{formatDateTime(data.request.completedAt)}</dd>
                <dt>Avaliação que a conta denunciada deu</dt>
                <dd>
                  {data.request.subjectRating
                    ? `${data.request.subjectRating.rating} de 5${data.request.subjectRating.comment ? ` — “${data.request.subjectRating.comment}”` : ""}`
                    : "Nenhuma até agora"}
                  {data.request.excluded && " · já retirada da reputação"}
                </dd>
              </dl>
              <p className="muted small">
                Se a denúncia for procedente, essa avaliação (feita agora ou
                depois) deixa de contar na reputação de quem denunciou. A nota
                nunca é mostrada a quem foi avaliado.
              </p>
            </Section>
          )}
          <Section title="Conta denunciada">
            {data.subjectBio && (
              <div className="quote">
                <strong>“Sobre” publicado</strong>
                <p className="prose">{data.subjectBio}</p>
              </div>
            )}
            <UserSummary
              user={data.subject}
              onOpen={() => props.onUser(data.subject.id)}
            />
          </Section>
          <Section title="Histórico">
            <ol className="timeline">
              {data.events.map((event, index) => (
                <li key={index}>
                  <strong>{EVENT_LABELS[event.action] ?? event.action}</strong>{" "}
                  · {formatDateTime(event.createdAt)} · {event.actorName}
                  {event.note && <p className="prose muted">{event.note}</p>}
                </li>
              ))}
            </ol>
          </Section>
          <Notice message={notice} />
          <ErrorBanner message={actionError} />
          {(data.status === "OPEN" || data.status === "IN_REVIEW") && (
            <Decision
              report={data}
              busy={busy}
              onSubmit={(input) =>
                act(
                  () => props.api.decide(data.id, input),
                  "Decisão registrada.",
                )
              }
            />
          )}
        </>
      )}
    </>
  );
}

function Decision(props: {
  report: AdminReportCase;
  busy: boolean;
  onSubmit: (input: Parameters<AdminApi["decide"]>[1]) => void;
}) {
  const [form, setForm] = useState<DecisionForm>(EMPTY_DECISION);
  const [error, setError] = useState<string | null>(null);
  const set = (patch: Partial<DecisionForm>) =>
    setForm((f) => ({ ...f, ...patch }));
  const upheld = form.outcome === "UPHELD";
  const suspended = !props.report.subject.isActive;

  const submit = () => {
    const checked = buildDecision(form);
    if (!checked.ok) return setError(checked.error);
    const summary =
      checked.value.outcome === "DISMISSED"
        ? "Registrar a denúncia como IMPROCEDENTE?"
        : [
            "Registrar a denúncia como PROCEDENTE?",
            checked.value.sanction &&
              `Sanção: ${SANCTION_CHOICE_LABELS[checked.value.sanction.kind]}${checked.value.sanction.duration ? ` (${SUSPENSION_DURATION_LABELS[checked.value.sanction.duration]})` : ""}.`,
            checked.value.removeBio && "O texto “Sobre” será removido.",
            props.report.targetType === "REQUEST_USER" &&
              "A avaliação da conta denunciada neste atendimento deixará de contar.",
          ]
            .filter(Boolean)
            .join("\n");
    if (!window.confirm(`${summary}\n\nA decisão não pode ser desfeita.`))
      return;
    setError(null);
    props.onSubmit(checked.value);
  };

  return (
    <Section title="Decisão">
      <Choice
        name="outcome"
        value={form.outcome}
        options={REPORT_DECISIONS}
        labels={DECISION_LABELS}
        onChange={(outcome) =>
          set(
            outcome === "DISMISSED"
              ? { ...EMPTY_DECISION, outcome, note: form.note }
              : { outcome },
          )
        }
      />
      {upheld && (
        <>
          <h3>Sanção à conta denunciada</h3>
          {suspended && (
            <p className="muted small">
              A conta já está suspensa; só cabe advertência.
            </p>
          )}
          <Choice
            name="sanction"
            value={form.sanction}
            options={SANCTION_CHOICES}
            labels={SANCTION_CHOICE_LABELS}
            onChange={(sanction) => set({ sanction, duration: null })}
          />
          {form.sanction !== "NONE" && (
            <>
              <h3>Motivo mostrado à conta</h3>
              <Choice
                name="reason"
                value={form.reason}
                options={SANCTION_REASONS}
                labels={SANCTION_REASON_LABELS}
                onChange={(reason) => set({ reason })}
              />
            </>
          )}
          {form.sanction === "SUSPENSION" && (
            <>
              <h3>Duração</h3>
              <Choice
                name="duration"
                value={form.duration}
                options={SUSPENSION_DURATIONS}
                labels={SUSPENSION_DURATION_LABELS}
                onChange={(duration) => set({ duration })}
              />
            </>
          )}
          {props.report.subjectBio && (
            <label className="check">
              <input
                type="checkbox"
                checked={form.removeBio}
                onChange={(e) => set({ removeBio: e.target.checked })}
              />
              Remover o texto “Sobre” do prestador (o valor anterior fica
              guardado)
            </label>
          )}
        </>
      )}
      <NoteField
        label="Motivo da decisão (registro interno)"
        value={form.note}
        onChange={(note) => set({ note })}
      />
      <ErrorBanner message={error} />
      <button
        type="button"
        className="primary"
        disabled={props.busy}
        onClick={submit}
      >
        Registrar decisão
      </button>
    </Section>
  );
}
