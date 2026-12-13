import { useState, type FormEvent } from "react";
import type { AdminProfile } from "@omini/shared";
import type { AdminApi } from "../api";
import { ErrorBanner, errorMessage } from "../ui";

export function Login(props: {
  api: AdminApi;
  expired: boolean;
  onSignedIn: (admin: AdminProfile) => void;
}) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const admin = await props.api.login(email.trim(), password);
      setPassword("");
      props.onSignedIn(admin);
    } catch (e) {
      setPassword("");
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="login">
      <form className="card login-card" onSubmit={submit}>
        <h1>Painel administrativo</h1>
        <p className="muted">
          Acesso só para contas com papel de administrador.
        </p>
        {props.expired && !error && (
          <p className="banner warn">Sua sessão terminou. Entre de novo.</p>
        )}
        <ErrorBanner message={error} />
        <label className="field">
          <span>E-mail</span>
          <input
            type="email"
            autoComplete="username"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
          />
        </label>
        <label className="field">
          <span>Senha</span>
          <input
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
          />
        </label>
        <button type="submit" className="primary" disabled={busy}>
          {busy ? "Entrando…" : "Entrar"}
        </button>
        <p className="muted small">
          A sessão fica só nesta aba: recarregar ou fechar a página encerra o
          acesso.
        </p>
      </form>
    </main>
  );
}
