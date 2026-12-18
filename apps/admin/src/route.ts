export type Tab =
  | "metrics"
  | "reports"
  | "appeals"
  | "users"
  | "signals"
  | "providers"
  | "categories"
  | "audit";
export interface View {
  tab: Tab;
  reportId?: string;
  userId?: string;
  providerId?: string;
}

/** Path segment of each tab in the address bar (#/denuncias, #/contas/<id>…). */
const SEGMENTS: Record<Tab, string> = {
  metrics: "indicadores",
  reports: "denuncias",
  appeals: "revisoes",
  users: "contas",
  signals: "sinais",
  providers: "prestadores",
  categories: "categorias",
  audit: "auditoria",
};
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Only tabs and record ids go in the address: never e-mails or names, so the
 * browser history does not keep personal data.
 */
export function formatRoute(view: View): string {
  const id =
    view.tab === "reports"
      ? view.reportId
      : view.tab === "users"
        ? view.userId
        : view.tab === "providers"
          ? view.providerId
          : undefined;
  return `#/${SEGMENTS[view.tab]}${id ? `/${id}` : ""}`;
}

export function parseRoute(hash: string): View {
  const [segment = "", id = ""] = hash.replace(/^#\/?/, "").split("/");
  const tab =
    (Object.keys(SEGMENTS) as Tab[]).find((t) => SEGMENTS[t] === segment) ??
    "reports";
  const valid = UUID.test(id) ? id.toLowerCase() : undefined;
  if (tab === "reports" && valid) return { tab, reportId: valid };
  if (tab === "users" && valid) return { tab, userId: valid };
  if (tab === "providers" && valid) return { tab, providerId: valid };
  return { tab };
}
