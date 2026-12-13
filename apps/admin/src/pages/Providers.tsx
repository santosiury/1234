import { useState, type FormEvent } from "react";
import type { AdminCatalogHide, AdminProviderItem } from "@omini/shared";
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

function HiddenBadge(props: { hidden: AdminCatalogHide | null }) {
  return props.hidden ? (
    <span className="status status-bad">Oculto pela moderação</span>
  ) : (
    <span className="status status-ok">No catálogo</span>
  );
}

export function Providers(props: {
  api: AdminApi;
  providerId?: string;
  onOpen: (id: string) => void;
  onBack: () => void;
}) {
  if (props.providerId)
    return (
      <>
        <button type="button" className="back" onClick={props.onBack}>
          ← Voltar
        </button>
        <ProviderDetail
          key={props.providerId}
          api={props.api}
          id={props.providerId}
        />
      </>
    );
  return <ProviderList api={props.api} onOpen={props.onOpen} />;
}

function ProviderList(props: { api: AdminApi; onOpen: (id: string) => void }) {
  const [text, setText] = useState("");
  const [q, setQ] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const [inputError, setInputError] = useState<string | null>(null);
  const { data, error, loading } = useLoad(
    () => props.api.providers(q, page),
    `${q}:${page}`,
  );

  const search = (event: FormEvent) => {
    event.preventDefault();
    const value = text.trim();
    if (value && value.length < 2)
      return setInputError("Digite pelo menos 2 letras.");
    setInputError(null);
    setPage(1);
    setQ(value || null);
  };

  return (
    <Section title="Prestadores">
      <form className="inline" onSubmit={search}>
        <input
          placeholder="Nome profissional ou nome da conta"
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        <button type="submit" className="primary">
          Buscar
        </button>
      </form>
      <p className="muted small">
        Sem busca, aparecem os prestadores mais novos primeiro.
      </p>
      <ErrorBanner message={inputError ?? error} />
      {loading && !data && <p className="muted">Carregando…</p>}
      {data && data.items.length === 0 && (
        <p className="muted">Nenhum prestador encontrado.</p>
      )}
      {data && data.items.length > 0 && (
        <table className="table">
          <thead>
            <tr>
              <th>Prestador</th>
              <th>Conta</th>
              <th>Serviços ativos</th>
              <th>Catálogo</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {data.items.map((p: AdminProviderItem) => (
              <tr key={p.id}>
                <td>{p.professionalName}</td>
                <td>
                  {p.accountName}
                  {!p.accountActive && (
                    <span className="status status-bad">Conta inativa</span>
                  )}
                </td>
                <td>{p.activeServices}</td>
                <td>
                  <HiddenBadge hidden={p.hidden} />
                </td>
                <td>
                  <button type="button" onClick={() => props.onOpen(p.id)}>
                    Abrir
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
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

/** Inline "reason + confirm" form shared by hide and lift actions. */
function ReasonAction(props: {
  label: string;
  danger?: boolean;
  question: string;
  busy: boolean;
  onConfirm: (note: string) => Promise<boolean>;
}) {
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const submit = async () => {
    const checked = checkNote(note);
    if (!checked.ok) return setError(checked.error);
    if (!window.confirm(props.question)) return;
    setError(null);
    if (await props.onConfirm(checked.value)) {
      setOpen(false);
      setNote("");
    }
  };
  if (!open)
    return (
      <button
        type="button"
        className={props.danger ? "danger" : ""}
        onClick={() => setOpen(true)}
      >
        {props.label}
      </button>
    );
  return (
    <div className="subform">
      <NoteField
        label="Motivo (registro interno)"
        value={note}
        onChange={setNote}
      />
      <ErrorBanner message={error} />
      <button
        type="button"
        className="primary"
        disabled={props.busy}
        onClick={submit}
      >
        Confirmar
      </button>{" "}
      <button type="button" className="link" onClick={() => setOpen(false)}>
        Cancelar
      </button>
    </div>
  );
}

function ProviderDetail(props: { api: AdminApi; id: string }) {
  const { data, error, loading, reload } = useLoad(
    () => props.api.provider(props.id),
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
          <Section title={data.professionalName}>
            <dl className="facts">
              <dt>Catálogo</dt>
              <dd>
                <HiddenBadge hidden={data.hidden} />
              </dd>
              <dt>Conta</dt>
              <dd>
                {data.accountName} · {data.email}
                {!data.accountActive && (
                  <span className="status status-bad">Conta inativa</span>
                )}
              </dd>
              <dt>Perfil de prestador</dt>
              <dd>
                {data.profileActive
                  ? "Ativo"
                  : "Desligado pelo próprio prestador"}
              </dd>
              <dt>“Sobre”</dt>
              <dd className="prose">{data.bio || "—"}</dd>
              <dt>Cidades atendidas</dt>
              <dd>
                {data.areas.length === 0
                  ? "—"
                  : data.areas
                      .map(
                        (a) =>
                          `${a.city}/${a.state}${a.isActive ? "" : " (desligada)"}`,
                      )
                      .join(", ")}
              </dd>
            </dl>
            <Notice message={notice} />
            <ErrorBanner message={actionError} />
            {data.hidden ? (
              <>
                <p className="prose muted">
                  Oculto em {formatDateTime(data.hidden.createdAt)} por{" "}
                  {data.hidden.actorName}: {data.hidden.note}
                </p>
                <ReasonAction
                  label="Devolver ao catálogo"
                  question="Devolver o prestador ao catálogo?"
                  busy={busy}
                  onConfirm={(note) =>
                    act(
                      () => props.api.liftHide(data.hidden!.id, note),
                      "Prestador de volta ao catálogo.",
                    )
                  }
                />
              </>
            ) : (
              <ReasonAction
                label="Ocultar do catálogo"
                danger
                question="Ocultar o prestador? Ele some da busca, do perfil público e de novas solicitações. As solicitações em andamento continuam."
                busy={busy}
                onConfirm={(note) =>
                  act(
                    () => props.api.hideProvider(data.id, note),
                    "Prestador ocultado do catálogo.",
                  )
                }
              />
            )}
          </Section>
          <Section title="Serviços">
            {data.services.length === 0 && (
              <p className="muted">Nenhum serviço cadastrado.</p>
            )}
            {data.services.map((s) => (
              <article key={s.id} className="sanction">
                <header>
                  <strong>{s.title}</strong> · {s.categoryName}
                  {!s.isActive && (
                    <span className="status">Desligado pelo prestador</span>
                  )}
                  {!s.categoryActive && (
                    <span className="status">Categoria desativada</span>
                  )}
                  <HiddenBadge hidden={s.hidden} />
                </header>
                {s.hidden ? (
                  <>
                    <p className="prose muted">
                      Oculto em {formatDateTime(s.hidden.createdAt)} por{" "}
                      {s.hidden.actorName}: {s.hidden.note}
                    </p>
                    <ReasonAction
                      label="Devolver ao catálogo"
                      question={`Devolver o serviço “${s.title}” ao catálogo?`}
                      busy={busy}
                      onConfirm={(note) =>
                        act(
                          () => props.api.liftHide(s.hidden!.id, note),
                          "Serviço de volta ao catálogo.",
                        )
                      }
                    />
                  </>
                ) : (
                  <ReasonAction
                    label="Ocultar serviço"
                    danger
                    question={`Ocultar o serviço “${s.title}”? Ele some da busca e não recebe novas solicitações.`}
                    busy={busy}
                    onConfirm={(note) =>
                      act(
                        () => props.api.hideService(s.id, note),
                        "Serviço ocultado do catálogo.",
                      )
                    }
                  />
                )}
              </article>
            ))}
          </Section>
          <Section title="Histórico de ocultações">
            {data.history.length === 0 && (
              <p className="muted">Nenhuma ocultação até agora.</p>
            )}
            <ol className="timeline">
              {data.history.map((h) => (
                <li key={h.id}>
                  <strong>
                    {h.serviceTitle
                      ? `Serviço “${h.serviceTitle}”`
                      : "Prestador"}
                  </strong>{" "}
                  · oculto em {formatDateTime(h.createdAt)} por {h.actorName}
                  <p className="prose muted">{h.note}</p>
                  {h.liftedAt && (
                    <p className="prose muted">
                      Devolvido em {formatDateTime(h.liftedAt)} por{" "}
                      {h.liftedByName}: {h.liftNote}
                    </p>
                  )}
                </li>
              ))}
            </ol>
          </Section>
        </>
      )}
    </>
  );
}
