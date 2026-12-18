import { useState, type FormEvent } from "react";
import {
  APPEAL_STATUS_LABELS,
  SANCTION_KINDS,
  SANCTION_REASON_LABELS,
  SANCTION_REASONS,
  SUSPENSION_DURATION_LABELS,
  SUSPENSION_DURATIONS,
  type AdminSanctionView,
  type AdminUserSummary,
  type SanctionKind,
} from "@omini/shared";
import type { AdminApi } from "../api";
import { formatDateTime } from "../format";
import {
  buildSanction,
  checkEmail,
  checkNote,
  EMPTY_SANCTION,
  type SanctionForm,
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

const KIND_LABELS: Record<SanctionKind, string> = {
  WARNING: "Advertência",
  SUSPENSION: "Suspensão",
};

function sanctionState(s: AdminSanctionView): string {
  if (s.liftedAt) return `Encerrada em ${formatDateTime(s.liftedAt)}`;
  if (s.kind === "WARNING")
    return s.acknowledgedAt
      ? `Vista em ${formatDateTime(s.acknowledgedAt)}`
      : "Ainda não vista";
  if (s.endsAt && new Date(s.endsAt).getTime() <= Date.now())
    return "Prazo terminado";
  return s.endsAt
    ? `Em vigor até ${formatDateTime(s.endsAt)}`
    : "Em vigor, sem data para terminar";
}

function inForce(s: AdminSanctionView) {
  if (s.liftedAt) return false;
  if (s.kind === "WARNING") return true;
  return !s.endsAt || new Date(s.endsAt).getTime() > Date.now();
}

/** Compact account card used in the report case and in the account search. */
export function UserSummary(props: {
  user: AdminUserSummary;
  onOpen?: () => void;
}) {
  const u = props.user;
  return (
    <div className="user">
      <dl className="facts">
        <dt>Nome</dt>
        <dd>
          {u.displayName}
          {u.providerName &&
            u.providerName !== u.displayName &&
            ` · prestador “${u.providerName}”`}
        </dd>
        <dt>E-mail</dt>
        <dd>{u.email}</dd>
        <dt>Situação</dt>
        <dd>
          <span
            className={u.isActive ? "status status-ok" : "status status-bad"}
          >
            {u.isActive ? "Ativa" : "Inativa ou suspensa"}
          </span>
        </dd>
        <dt>Criada em</dt>
        <dd>{formatDateTime(u.createdAt)}</dd>
        <dt>Denúncias recebidas</dt>
        <dd>{u.reportsReceived}</dd>
        <dt>Sanções</dt>
        <dd>
          {u.sanctions.length === 0
            ? "Nenhuma"
            : `${u.sanctions.length} no histórico`}
        </dd>
      </dl>
      {props.onOpen && (
        <button type="button" onClick={props.onOpen}>
          Abrir ficha da conta
        </button>
      )}
    </div>
  );
}

export function Users(props: {
  api: AdminApi;
  userId?: string;
  onUser: (id: string) => void;
  onBack: () => void;
}) {
  const [email, setEmail] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const search = async (event: FormEvent) => {
    event.preventDefault();
    const checked = checkEmail(email);
    if (!checked.ok) return setError(checked.error);
    setBusy(true);
    setError(null);
    try {
      const user = await props.api.userByEmail(checked.value);
      props.onUser(user.id);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      {props.userId && (
        <button type="button" className="back" onClick={props.onBack}>
          ← Voltar
        </button>
      )}
      <Section title="Buscar conta">
        <form className="inline" onSubmit={search}>
          <input
            type="email"
            placeholder="E-mail completo da conta"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
          <button type="submit" className="primary" disabled={busy}>
            Buscar
          </button>
        </form>
        <p className="muted small">
          A busca é por e-mail exato e fica registrada na auditoria.
        </p>
        <ErrorBanner message={error} />
      </Section>
      {props.userId && (
        <UserDetail key={props.userId} api={props.api} id={props.userId} />
      )}
    </>
  );
}

function UserDetail(props: { api: AdminApi; id: string }) {
  const { data, error, loading, reload } = useLoad(
    () => props.api.user(props.id),
    props.id,
  );
  const [notice, setNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const act = async (run: () => Promise<unknown>, done: string) => {
    setBusy(true);
    setNotice(null);
    setActionError(null);
    try {
      await run();
      setNotice(done);
      reload();
      return true;
    } catch (e) {
      setActionError(errorMessage(e));
      return false;
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <ErrorBanner message={error} />
      {loading && !data && <p className="muted">Carregando…</p>}
      {data && (
        <>
          <Section title="Ficha da conta">
            <UserSummary user={data} />
          </Section>
          <Notice message={notice} />
          <ErrorBanner message={actionError} />
          <Section title="Sanções">
            {data.sanctions.length === 0 && (
              <p className="muted">Nenhuma sanção.</p>
            )}
            {data.sanctions.map((s) => (
              <SanctionRow
                key={s.id}
                sanction={s}
                busy={busy}
                onLift={(note) =>
                  act(() => props.api.lift(s.id, note), "Sanção encerrada.")
                }
              />
            ))}
          </Section>
          <NewSanction
            busy={busy}
            suspended={data.sanctions.some(
              (s) => s.kind === "SUSPENSION" && inForce(s),
            )}
            onSubmit={(input) =>
              act(() => props.api.sanction(data.id, input), "Sanção aplicada.")
            }
          />
        </>
      )}
    </>
  );
}

function SanctionRow(props: {
  sanction: AdminSanctionView;
  busy: boolean;
  onLift: (note: string) => Promise<boolean>;
}) {
  const s = props.sanction;
  const [lifting, setLifting] = useState(false);
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);

  const lift = async () => {
    const checked = checkNote(note);
    if (!checked.ok) return setError(checked.error);
    if (!window.confirm(`Encerrar esta ${KIND_LABELS[s.kind].toLowerCase()}?`))
      return;
    setError(null);
    if (await props.onLift(checked.value)) setLifting(false);
  };

  return (
    <article className="sanction">
      <header>
        <strong>{KIND_LABELS[s.kind]}</strong> ·{" "}
        {SANCTION_REASON_LABELS[s.reason]} · {formatDateTime(s.createdAt)}
        <span className={inForce(s) ? "status status-bad" : "status"}>
          {sanctionState(s)}
        </span>
      </header>
      <p className="prose muted">Nota interna: {s.note}</p>
      {s.liftNote && <p className="prose muted">Encerramento: {s.liftNote}</p>}
      {s.reportId && (
        <p className="muted small">Aplicada pela decisão de uma denúncia.</p>
      )}
      {s.appeal && (
        <p className="prose">
          Pedido de revisão ({APPEAL_STATUS_LABELS[s.appeal.status]},{" "}
          {formatDateTime(s.appeal.createdAt)}): “{s.appeal.message}”
        </p>
      )}
      {!s.liftedAt && !lifting && (
        <button type="button" onClick={() => setLifting(true)}>
          Encerrar sanção
        </button>
      )}
      {lifting && (
        <div className="subform">
          <NoteField
            label="Motivo do encerramento"
            value={note}
            onChange={setNote}
          />
          <ErrorBanner message={error} />
          <button
            type="button"
            className="primary"
            disabled={props.busy}
            onClick={lift}
          >
            Confirmar encerramento
          </button>{" "}
          <button
            type="button"
            className="link"
            onClick={() => setLifting(false)}
          >
            Cancelar
          </button>
        </div>
      )}
    </article>
  );
}

function NewSanction(props: {
  busy: boolean;
  suspended: boolean;
  onSubmit: (input: Parameters<AdminApi["sanction"]>[1]) => Promise<boolean>;
}) {
  const [form, setForm] = useState<SanctionForm>(EMPTY_SANCTION);
  const [error, setError] = useState<string | null>(null);
  const set = (patch: Partial<SanctionForm>) =>
    setForm((f) => ({ ...f, ...patch }));

  const submit = async () => {
    const checked = buildSanction(form);
    if (!checked.ok) return setError(checked.error);
    const what =
      checked.value.kind === "SUSPENSION"
        ? `SUSPENDER a conta (${SUSPENSION_DURATION_LABELS[checked.value.duration!]})? As sessões dela serão encerradas na hora.`
        : "Aplicar uma ADVERTÊNCIA? A conta verá o aviso ao abrir o app.";
    if (!window.confirm(what)) return;
    setError(null);
    if (await props.onSubmit(checked.value)) setForm(EMPTY_SANCTION);
  };

  return (
    <Section title="Nova sanção">
      {props.suspended && (
        <p className="muted small">
          A conta já está suspensa; encerre a suspensão antes de aplicar outra.
        </p>
      )}
      <Choice
        name="kind"
        value={form.kind}
        options={SANCTION_KINDS}
        labels={KIND_LABELS}
        onChange={(kind) => set({ kind, duration: null })}
      />
      <h3>Motivo mostrado à conta</h3>
      <Choice
        name="direct-reason"
        value={form.reason}
        options={SANCTION_REASONS}
        labels={SANCTION_REASON_LABELS}
        onChange={(reason) => set({ reason })}
      />
      {form.kind === "SUSPENSION" && (
        <>
          <h3>Duração</h3>
          <Choice
            name="direct-duration"
            value={form.duration}
            options={SUSPENSION_DURATIONS}
            labels={SUSPENSION_DURATION_LABELS}
            onChange={(duration) => set({ duration })}
          />
        </>
      )}
      <NoteField
        label="Motivo (registro interno)"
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
        Aplicar sanção
      </button>
    </Section>
  );
}
