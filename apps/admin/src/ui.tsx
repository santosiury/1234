import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { AdminApiError } from "./api";
import { pageCount } from "./format";

export function errorMessage(error: unknown): string {
  if (error instanceof AdminApiError) return error.message;
  return "Algo deu errado. Tente novamente.";
}

/** Loads data on mount and whenever `key` changes; `reload` runs it again. */
export function useLoad<T>(load: () => Promise<T>, key: string) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const loader = useRef(load);
  loader.current = load;
  const run = useCallback(() => {
    let live = true;
    setLoading(true);
    setError(null);
    loader
      .current()
      .then((value) => live && setData(value))
      .catch((e: unknown) => live && setError(errorMessage(e)))
      .finally(() => live && setLoading(false));
    return () => {
      live = false;
    };
  }, []);
  useEffect(() => run(), [run, key]);
  return { data, error, loading, reload: run };
}

export function ErrorBanner({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <p className="banner error" role="alert">
      {message}
    </p>
  );
}

export function Notice({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <p className="banner ok" role="status">
      {message}
    </p>
  );
}

export function Pager(props: {
  page: number;
  total: number;
  pageSize: number;
  onPage: (page: number) => void;
}) {
  const pages = pageCount(props.total, props.pageSize);
  if (pages <= 1) return null;
  return (
    <nav className="pager" aria-label="Páginas">
      <button
        type="button"
        disabled={props.page <= 1}
        onClick={() => props.onPage(props.page - 1)}
      >
        Anterior
      </button>
      <span>
        Página {props.page} de {pages}
      </span>
      <button
        type="button"
        disabled={props.page >= pages}
        onClick={() => props.onPage(props.page + 1)}
      >
        Próxima
      </button>
    </nav>
  );
}

export function Section(props: {
  title: string;
  children: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <section className="card">
      <header className="card-head">
        <h2>{props.title}</h2>
        {props.actions}
      </header>
      {props.children}
    </section>
  );
}

export function Choice<T extends string>(props: {
  name: string;
  value: T | null;
  options: readonly T[];
  labels: Record<T, string>;
  onChange: (value: T) => void;
}) {
  return (
    <div className="choices" role="radiogroup">
      {props.options.map((option) => (
        <label
          key={option}
          className={props.value === option ? "choice selected" : "choice"}
        >
          <input
            type="radio"
            name={props.name}
            checked={props.value === option}
            onChange={() => props.onChange(option)}
          />
          {props.labels[option]}
        </label>
      ))}
    </div>
  );
}

export function NoteField(props: {
  value: string;
  onChange: (value: string) => void;
  label: string;
}) {
  return (
    <label className="field">
      <span>{props.label}</span>
      <textarea
        rows={3}
        maxLength={1000}
        value={props.value}
        onChange={(e) => props.onChange(e.target.value)}
      />
      <small>
        {props.value.trim().length}/1000 · mínimo 20 caracteres · só a equipe vê
      </small>
    </label>
  );
}
