import { useState } from "react";
import type { AdminCategory } from "@omini/shared";
import type { AdminApi } from "../api";
import { checkNote } from "../forms";
import {
  ErrorBanner,
  Notice,
  NoteField,
  Section,
  errorMessage,
  useLoad,
} from "../ui";

export function Categories(props: { api: AdminApi }) {
  const { data, error, loading, reload } = useLoad(
    () => props.api.categories(),
    "categories",
  );
  const [notice, setNotice] = useState<string | null>(null);

  return (
    <Section
      title="Categorias"
      actions={
        <button type="button" onClick={reload} disabled={loading}>
          Atualizar
        </button>
      }
    >
      <p className="muted small">
        Categoria desativada some da busca, do cadastro de serviços e de novas
        solicitações. Nada é apagado: reativar devolve tudo como estava.
      </p>
      <Notice message={notice} />
      <ErrorBanner message={error} />
      {loading && !data && <p className="muted">Carregando…</p>}
      {data?.map((category) => (
        <CategoryRow
          key={category.id}
          category={category}
          api={props.api}
          onChanged={(active) => {
            setNotice(
              active
                ? `Categoria “${category.name}” reativada.`
                : `Categoria “${category.name}” desativada.`,
            );
            reload();
          }}
        />
      ))}
    </Section>
  );
}

function CategoryRow(props: {
  category: AdminCategory;
  api: AdminApi;
  onChanged: (active: boolean) => void;
}) {
  const c = props.category;
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const next = !c.isActive;

  const submit = async () => {
    const checked = checkNote(note);
    if (!checked.ok) return setError(checked.error);
    const question = next
      ? `Reativar a categoria “${c.name}”?`
      : `Desativar a categoria “${c.name}”? ${c.activeServices} serviço(s) ativo(s) deixam de aparecer na busca.`;
    if (!window.confirm(question)) return;
    setBusy(true);
    setError(null);
    try {
      await props.api.setCategory(c.id, next, checked.value);
      setOpen(false);
      setNote("");
      props.onChanged(next);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <article className="sanction">
      <header>
        <strong>{c.name}</strong> <code>{c.slug}</code> · {c.activeServices}{" "}
        serviço(s) ativo(s)
        <span className={c.isActive ? "status status-ok" : "status status-bad"}>
          {c.isActive ? "Ativa" : "Desativada"}
        </span>
      </header>
      {!open && (
        <button
          type="button"
          className={next ? "" : "danger"}
          onClick={() => setOpen(true)}
        >
          {next ? "Reativar" : "Desativar"}
        </button>
      )}
      {open && (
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
            disabled={busy}
            onClick={submit}
          >
            Confirmar
          </button>{" "}
          <button type="button" className="link" onClick={() => setOpen(false)}>
            Cancelar
          </button>
        </div>
      )}
    </article>
  );
}
