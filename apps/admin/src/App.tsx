import { useEffect, useMemo, useState } from "react";
import type { AdminProfile } from "@omini/shared";
import { AdminApi } from "./api";
import { Login } from "./pages/Login";
import { Reports } from "./pages/Reports";
import { ReportCase } from "./pages/ReportCase";
import { Users } from "./pages/Users";
import { Appeals } from "./pages/Appeals";
import { Audit } from "./pages/Audit";
import { Metrics } from "./pages/Metrics";
import { Signals } from "./pages/Signals";
import { Providers } from "./pages/Providers";
import { Categories } from "./pages/Categories";
import { formatRoute, parseRoute, type Tab, type View } from "./route";
const TABS: { tab: Tab; label: string }[] = [
  { tab: "metrics", label: "Indicadores" },
  { tab: "reports", label: "Denúncias" },
  { tab: "appeals", label: "Revisões" },
  { tab: "users", label: "Contas" },
  { tab: "signals", label: "Sinais" },
  { tab: "providers", label: "Prestadores" },
  { tab: "categories", label: "Categorias" },
  { tab: "audit", label: "Auditoria" },
];

export function App() {
  const api = useMemo(() => new AdminApi(), []);
  const [admin, setAdmin] = useState<AdminProfile | null>(null);
  const [expired, setExpired] = useState(false);
  const [view, setView] = useState<View>(() =>
    parseRoute(window.location.hash),
  );

  // The address bar holds the current screen, so the browser's back and
  // forward buttons move between screens inside the panel.
  useEffect(() => {
    const sync = () => {
      setView(parseRoute(window.location.hash));
      window.scrollTo({ top: 0 });
    };
    window.addEventListener("hashchange", sync);
    return () => window.removeEventListener("hashchange", sync);
  }, []);

  useEffect(() => {
    api.onExpired = () => {
      setAdmin(null);
      setExpired(true);
    };
    const leave = () => void api.logout();
    window.addEventListener("pagehide", leave);
    return () => {
      api.onExpired = null;
      window.removeEventListener("pagehide", leave);
    };
  }, [api]);

  if (!admin)
    return (
      <Login
        api={api}
        expired={expired}
        onSignedIn={(profile) => {
          setExpired(false);
          const start: View = { tab: "reports" };
          window.history.replaceState(null, "", formatRoute(start));
          setView(start);
          setAdmin(profile);
        }}
      />
    );

  const open = (next: View) => {
    const hash = formatRoute(next);
    if (window.location.hash === hash) return;
    window.location.hash = hash;
  };
  const back = (fallback: View) => {
    // Inside the panel there is always a previous screen; a fresh tab falls back.
    if (window.history.length > 1) window.history.back();
    else open(fallback);
  };

  return (
    <div className="shell">
      <header className="topbar">
        <strong className="brand">Omini · Administração</strong>
        <nav className="tabs">
          {TABS.map((item) => (
            <button
              key={item.tab}
              type="button"
              className={view.tab === item.tab ? "tab active" : "tab"}
              onClick={() => open({ tab: item.tab })}
            >
              {item.label}
            </button>
          ))}
        </nav>
        <span className="who">{admin.displayName}</span>
        <button
          type="button"
          className="link"
          onClick={() => {
            void api.logout();
            setAdmin(null);
          }}
        >
          Sair
        </button>
      </header>
      <main className="content">
        {view.tab === "reports" && !view.reportId && (
          <Reports
            api={api}
            onOpen={(reportId) => open({ tab: "reports", reportId })}
          />
        )}
        {view.tab === "reports" && view.reportId && (
          <ReportCase
            api={api}
            id={view.reportId}
            onBack={() => back({ tab: "reports" })}
            onUser={(userId) => open({ tab: "users", userId })}
          />
        )}
        {view.tab === "appeals" && (
          <Appeals
            api={api}
            onUser={(userId) => open({ tab: "users", userId })}
          />
        )}
        {view.tab === "users" && (
          <Users
            api={api}
            userId={view.userId}
            onBack={() => back({ tab: "users" })}
            onUser={(userId) => open({ tab: "users", userId })}
          />
        )}
        {view.tab === "metrics" && <Metrics api={api} />}
        {view.tab === "signals" && (
          <Signals
            api={api}
            onUser={(userId) => open({ tab: "users", userId })}
          />
        )}
        {view.tab === "providers" && (
          <Providers
            api={api}
            providerId={view.providerId}
            onOpen={(providerId) => open({ tab: "providers", providerId })}
            onBack={() => back({ tab: "providers" })}
          />
        )}
        {view.tab === "categories" && <Categories api={api} />}
        {view.tab === "audit" && <Audit api={api} />}
      </main>
    </div>
  );
}
