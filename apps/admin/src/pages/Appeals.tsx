import { useState } from "react";
import {
  APPEAL_STATUS_LABELS,
  APPEAL_STATUSES,
  SANCTION_REASON_LABELS,
  type AdminAppealItem,
  type AppealStatus,
} from "@omini/shared";
import type { AdminApi } from "../api";
import { formatDateTime } from "../format";
import { checkNote } from "../forms";
import {
  ErrorBanner,
  Notice,
  NoteField,
  Pager,
  Section,
  errorMessage,
  useLoad,
} from "../ui";

export function Appeals(props: {
  api: AdminApi;
  onUser: (userId: string) => void;
}) {
  const [status, setStatus] = useState<AppealStatus | null>("OPEN");
  const [page, setPage] = useState(1);
  const [notice, setNotice] = useState<string | null>(null);
  const { data, error, loading, reload } = useLoad(
    () => props.api.appeals(status, page),
    `${status}:${page}`,
  );

  return (
    <Section
      title="Pedidos de revisão"
      actions={
        <button type="button" onClick={reload} disabled={loading}>
          Atualizar
        </button>
      }
    >
      <div className="filters">
        {APPEAL_STATUSES.map((s) => (
          <button
            key={s}
            type="button"
            className={status === s ? "chip active" : "chip"}
            onClick={() => {
              setStatus(s);
              setPage(1);
            }}
          >
            {APPEAL_STATUS_LABELS[s]}
          </button>
        ))}
        <button
          type="button"
          className={status === null ? "chip active" : "chip"}
          onClick={() => {
            setStatus(null);
            setPage(1);
          }}
        >
          Todos
        </button>
      </div>
      <Notice message={notice} />
      <ErrorBanner message={error} />
      {loading && !data && <p className="muted">Carregando…</p>}
      {data && data.items.length === 0 && (
        <p className="muted">Nenhum pedido aqui.</p>
      )}
      {data?.items.map((item) => (
        <AppealCard
          key={item.id}
          item={item}
          api={props.api}
          onUser={() => props.onUser(item.userId)}
          onDecided={(accepted) => {
            setNotice(
              accepted
                ? "Pedido aceito: a suspensão foi encerrada e a conta voltou a ficar ativa."
                : "Pedido recusado: a suspensão continua.",
            );
            reload();
          }}
        />
      ))}
      {data && (
        <Pager
          page={page}
          total={data.total}
          pageSize={data.pageSize}
          onPage={setPage}
        />
      )}
    </Section>
  );
}

function AppealCard(props: {
  item: AdminAppealItem;
  api: AdminApi;
  onUser: () => void;
  onDecided: (accepted: boolean) => void;
}) {
  const { item } = props;
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const decide = async (accept: boolean) => {
    const checked = checkNote(note);
    if (!checked.ok) return setError(checked.error);
    const question = accept
      ? "ACEITAR o pedido? A suspensão será encerrada e a conta volta a entrar."
      : "RECUSAR o pedido? A suspensão continua e não há novo pedido para esta sanção.";
    if (!window.confirm(question)) return;
    setBusy(true);
    setError(null);
    try {
      await props.api.decideAppeal(item.id, accept, checked.value);
      props.onDecided(accept);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <article className="sanction">
      <header>
        <strong>{item.userName}</strong> · enviado em{" "}
        {formatDateTime(item.createdAt)}
        <span className="status">{APPEAL_STATUS_LABELS[item.status]}</span>
      </header>
      <p className="prose">“{item.message}”</p>
      <p className="muted small">
        Suspensão de {formatDateTime(item.sanction.createdAt)}{" "}
        {item.sanction.endsAt
          ? `até ${formatDateTime(item.sanction.endsAt)}`
          : "sem data para terminar"}{" "}
        · {SANCTION_REASON_LABELS[item.sanction.reason]} · nota interna:{" "}
        {item.sanction.note}
      </p>
      <button type="button" className="link" onClick={props.onUser}>
        Abrir ficha da conta
      </button>
      {item.status === "OPEN" && (
        <div className="subform">
          <NoteField
            label="Motivo da decisão (registro interno)"
            value={note}
            onChange={setNote}
          />
          <ErrorBanner message={error} />
          <button
            type="button"
            className="primary"
            disabled={busy}
            onClick={() => decide(true)}
          >
            Aceitar e encerrar a suspensão
          </button>{" "}
          <button
            type="button"
            className="danger"
            disabled={busy}
            onClick={() => decide(false)}
          >
            Recusar
          </button>
        </div>
      )}
    </article>
  );
}
