import type {
  AdminFraudSignals,
  AdminCategory,
  AdminMetrics,
  AdminProviderDetail,
  AdminProvidersPage,
  AdminAppealsPage,
  AdminAuditPage,
  AdminProfile,
  AdminReportCase,
  AdminReportsPage,
  AdminUserSummary,
  AppealStatus,
  AuthTokens,
  DirectSanctionInput,
  ReportDecisionInput,
  ReportStatus,
} from "@omini/shared";

/** Error answered by the API (or a network failure, status 0). */
export class AdminApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly fields: string[] = [],
  ) {
    super(message);
    this.name = "AdminApiError";
  }
}

type Fetch = (input: string, init?: RequestInit) => Promise<Response>;
interface Session {
  accessToken: string;
  refreshToken: string;
}

const FALLBACK: Record<number, string> = {
  0: "Não foi possível falar com a API. Confira se ela está no ar.",
  401: "Sua sessão terminou. Entre de novo.",
  403: "Acesso restrito a administradores.",
  429: "Muitas tentativas. Aguarde e tente novamente.",
};

async function failure(response: Response): Promise<AdminApiError> {
  let data: { code?: unknown; message?: unknown; fields?: unknown } = {};
  try {
    data = (await response.json()) as typeof data;
  } catch {
    // Non-JSON body: keep the generic message below.
  }
  const code =
    typeof data.code === "string" ? data.code : `HTTP_${response.status}`;
  const message =
    typeof data.message === "string" && data.message
      ? data.message
      : (FALLBACK[response.status] ??
        "Não foi possível concluir. Tente novamente.");
  const fields = Array.isArray(data.fields)
    ? data.fields.filter((f): f is string => typeof f === "string")
    : [];
  return new AdminApiError(response.status, code, message, fields);
}

function query(params: Record<string, string | number | null | undefined>) {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params))
    if (value !== null && value !== undefined && value !== "")
      search.set(key, String(value));
  const text = search.toString();
  return text ? `?${text}` : "";
}

/**
 * Talks to /api through the dev proxy. Tokens live only in this object (never
 * in storage): reloading the page or closing the tab ends the panel session.
 */
export class AdminApi {
  private session: Session | null = null;
  private refreshing: Promise<boolean> | null = null;
  /** Called once when the session can no longer be renewed. */
  onExpired: (() => void) | null = null;

  constructor(
    private readonly fetcher: Fetch = (input, init) => fetch(input, init),
    private readonly base = "/api",
  ) {}

  get signedIn() {
    return this.session !== null;
  }

  private async send(path: string, init: RequestInit, token?: string) {
    try {
      return await this.fetcher(`${this.base}/${path}`, {
        ...init,
        cache: "no-store",
        credentials: "omit",
        headers: {
          accept: "application/json",
          ...(init.body !== undefined
            ? { "content-type": "application/json" }
            : {}),
          ...(token ? { authorization: `Bearer ${token}` } : {}),
        },
      });
    } catch {
      throw new AdminApiError(0, "NETWORK", FALLBACK[0]);
    }
  }

  private async renew(): Promise<boolean> {
    const current = this.session;
    if (!current) return false;
    this.refreshing ??= (async () => {
      const response = await this.send("auth/refresh", {
        method: "POST",
        body: JSON.stringify({ refreshToken: current.refreshToken }),
      });
      if (response.status !== 200) return false;
      const tokens = (await response.json()) as AuthTokens;
      this.session = {
        accessToken: tokens.accessToken,
        refreshToken: tokens.refreshToken,
      };
      return true;
    })().finally(() => {
      this.refreshing = null;
    });
    return this.refreshing;
  }

  private expire() {
    if (!this.session) return;
    this.session = null;
    this.onExpired?.();
  }

  async request<T>(method: string, path: string, body?: unknown): Promise<T> {
    if (!this.session)
      throw new AdminApiError(401, "SIGNED_OUT", FALLBACK[401]);
    const init: RequestInit = {
      method,
      body: body === undefined ? undefined : JSON.stringify(body),
    };
    let response = await this.send(path, init, this.session.accessToken);
    if (response.status === 401) {
      const renewed = await this.renew().catch(() => false);
      if (!renewed || !this.session) {
        this.expire();
        throw new AdminApiError(401, "SESSION_EXPIRED", FALLBACK[401]);
      }
      response = await this.send(path, init, this.session.accessToken);
      if (response.status === 401) {
        this.expire();
        throw new AdminApiError(401, "SESSION_EXPIRED", FALLBACK[401]);
      }
    }
    if (!response.ok) throw await failure(response);
    if (response.status === 204) return undefined as T;
    const text = await response.text();
    return (text ? JSON.parse(text) : undefined) as T;
  }

  /** Signs in and opens the panel; an account without an active grant is signed out again. */
  async login(email: string, password: string): Promise<AdminProfile> {
    const response = await this.send("auth/login", {
      method: "POST",
      body: JSON.stringify({ email, password }),
    });
    if (response.status === 403) {
      // A suspended account: the panel does not show the suspension details.
      throw new AdminApiError(403, "ADMIN_REQUIRED", FALLBACK[403]);
    }
    if (!response.ok) throw await failure(response);
    const tokens = (await response.json()) as AuthTokens;
    this.session = {
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
    };
    try {
      return await this.request<AdminProfile>("POST", "admin/session");
    } catch (error) {
      await this.logout();
      throw error;
    }
  }

  async logout(): Promise<void> {
    const current = this.session;
    this.session = null;
    if (!current) return;
    await this.send(
      "auth/logout",
      {
        method: "POST",
        // keepalive lets the request finish when the tab is closing (pagehide).
        keepalive: true,
        body: JSON.stringify({ refreshToken: current.refreshToken }),
      },
      current.accessToken,
    ).catch(() => undefined);
  }

  reports(status: ReportStatus | null, page = 1) {
    return this.request<AdminReportsPage>(
      "GET",
      `admin/reports${query({ status, page })}`,
    );
  }
  reportCase(id: string) {
    return this.request<AdminReportCase>(
      "GET",
      `admin/reports/${encodeURIComponent(id)}`,
    );
  }
  claim(id: string) {
    return this.request<unknown>(
      "POST",
      `admin/reports/${encodeURIComponent(id)}/claim`,
    );
  }
  decide(id: string, input: ReportDecisionInput) {
    return this.request<unknown>(
      "POST",
      `admin/reports/${encodeURIComponent(id)}/decision`,
      input,
    );
  }
  userByEmail(email: string) {
    return this.request<AdminUserSummary>(
      "GET",
      `admin/users${query({ email })}`,
    );
  }
  user(id: string) {
    return this.request<AdminUserSummary>(
      "GET",
      `admin/users/${encodeURIComponent(id)}`,
    );
  }
  sanction(userId: string, input: DirectSanctionInput) {
    return this.request<unknown>(
      "POST",
      `admin/users/${encodeURIComponent(userId)}/sanctions`,
      input,
    );
  }
  lift(sanctionId: string, note: string) {
    return this.request<unknown>(
      "POST",
      `admin/sanctions/${encodeURIComponent(sanctionId)}/lift`,
      {
        note,
      },
    );
  }
  appeals(status: AppealStatus | null, page = 1) {
    return this.request<AdminAppealsPage>(
      "GET",
      `admin/appeals${query({ status, page })}`,
    );
  }
  decideAppeal(id: string, accept: boolean, note: string) {
    return this.request<unknown>(
      "POST",
      `admin/appeals/${encodeURIComponent(id)}/decision`,
      {
        accept,
        note,
      },
    );
  }
  providers(q: string | null, page = 1) {
    return this.request<AdminProvidersPage>(
      "GET",
      `admin/providers${query({ q, page })}`,
    );
  }
  provider(id: string) {
    return this.request<AdminProviderDetail>(
      "GET",
      `admin/providers/${encodeURIComponent(id)}`,
    );
  }
  hideProvider(id: string, note: string) {
    return this.request<unknown>(
      "POST",
      `admin/providers/${encodeURIComponent(id)}/hide`,
      { note },
    );
  }
  hideService(id: string, note: string) {
    return this.request<unknown>(
      "POST",
      `admin/services/${encodeURIComponent(id)}/hide`,
      { note },
    );
  }
  liftHide(id: string, note: string) {
    return this.request<unknown>(
      "POST",
      `admin/catalog-hides/${encodeURIComponent(id)}/lift`,
      { note },
    );
  }
  categories() {
    return this.request<AdminCategory[]>("GET", "admin/categories");
  }
  setCategory(id: string, active: boolean, note: string) {
    return this.request<unknown>(
      "POST",
      `admin/categories/${encodeURIComponent(id)}/status`,
      { active, note },
    );
  }
  signals() {
    return this.request<AdminFraudSignals>("GET", "admin/signals");
  }
  metrics() {
    return this.request<AdminMetrics>("GET", "admin/metrics");
  }
  audit(page = 1) {
    return this.request<AdminAuditPage>("GET", `admin/audit${query({ page })}`);
  }
}
