import { cityAreas } from "@omini/shared";
import type {
  CatalogCategory,
  CatalogQuery,
  CreateAreaInput,
  CreateServiceInput,
  CreateServicesBatchInput,
  ServicesBatchResult,
  ProviderAreaRecord,
  ProviderPage,
  ProviderServiceRecord,
  ProviderWorkspace,
  PublicProvider,
  UpdateAreaInput,
  UpdateProviderInput,
  UpdateServiceInput,
} from "@omini/shared";
import { AuthFailure } from "../auth/api";
import type { SessionManager } from "../auth/session-manager";
const messages: Record<string, string> = {
  REQUESTS_UNAVAILABLE:
    "As solicitações estão temporariamente indisponíveis. Tente novamente.",
  CONTACT_REQUIRED:
    "Atualize o celular e autorize o compartilhamento após o aceite em Minha conta antes de enviar uma nova solicitação.",
  CONTACT_UNAVAILABLE: "Contato indisponível para esta solicitação.",
  REVIEWS_UNAVAILABLE:
    "Avaliações temporariamente indisponíveis. Tente novamente.",
  REVIEW_IMMUTABLE: "Esta avaliação já foi publicada e não pode ser alterada.",
  REVIEW_CLIENT_UPDATE_REQUIRED:
    "Atualize o aplicativo para enviar avaliações com a política protegida.",
  REVIEW_WINDOW_CLOSED:
    "O prazo de 14 dias para avaliar este serviço terminou.",
  REVIEW_NOT_ALLOWED:
    "Só é possível avaliar seu próprio atendimento concluído.",
  CLIENT_REQUIRED: "Ative seu perfil cliente para solicitar um serviço.",
  INVALID_TARGET:
    "O serviço ou a área não está disponível. Confira o catálogo e a localização.",
  SELF_REQUEST: "Você não pode solicitar seu próprio serviço.",
  ACTION_FORBIDDEN: "Esta ação não está disponível para sua conta.",
  INVALID_TRANSITION:
    "Esta ação não está disponível no estado atual. Atualize a solicitação.",
  IDEMPOTENCY_CONFLICT:
    "Esse envio já foi utilizado. Confira suas solicitações antes de tentar novamente.",
  VALIDATION_ERROR: "Confira os campos e os limites indicados no formulário.",
  PROVIDER_REQUIRED:
    "Ative seu perfil de prestador na área da conta para continuar.",
  CATEGORY_UNAVAILABLE:
    "Essa categoria está indisponível. Escolha uma categoria ativa.",
  DUPLICATE_RECORD: "Já existe um cadastro com esses dados. Edite o existente.",
  LIMIT_REACHED:
    "Limite de 50 registros atingido. Edite um cadastro existente.",
  CONCURRENT_UPDATE: "Os dados mudaram. Atualize a tela e tente novamente.",
  NOT_FOUND: "Esse cadastro não está disponível.",
  TOO_MANY_ATTEMPTS: "Muitas consultas. Aguarde e tente novamente.",
  SESSION_EXPIRED: "Sua sessão expirou. Entre novamente.",
  PROVIDER_UNAVAILABLE:
    "Não é possível enviar uma solicitação para este profissional.",
  TARGET_UNAVAILABLE: "Não encontramos este conteúdo.",
  REPORT_ALREADY_OPEN: "Você já tem uma denúncia em análise sobre isto.",
  REPORT_LIMIT:
    "Você atingiu o limite de denúncias por dia. Tente novamente amanhã.",
  SELF_REPORT: "Você não pode denunciar o próprio perfil.",
  SELF_BLOCK: "Você não pode bloquear a si mesmo.",
  BLOCK_LIMIT: "Você atingiu o limite de contas bloqueadas.",
  MODERATION_UNAVAILABLE: "Não foi possível concluir agora. Tente novamente.",
};
const record = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === "object";
const text = (v: unknown): v is string => typeof v === "string";
const nullableText = (v: unknown) => v === null || text(v);
function category(v: unknown): v is CatalogCategory {
  return (
    record(v) &&
    text(v.id) &&
    text(v.slug) &&
    text(v.name) &&
    typeof v.isActive === "boolean"
  );
}
function service(v: unknown): v is ProviderServiceRecord {
  return (
    record(v) &&
    text(v.id) &&
    text(v.categoryId) &&
    text(v.title) &&
    nullableText(v.description) &&
    typeof v.isActive === "boolean" &&
    category(v.category)
  );
}
function area(v: unknown): v is ProviderAreaRecord {
  return (
    record(v) &&
    text(v.id) &&
    text(v.city) &&
    text(v.state) &&
    typeof v.isActive === "boolean"
  );
}
function provider(v: unknown): v is PublicProvider {
  return (
    record(v) &&
    text(v.id) &&
    text(v.professionalName) &&
    nullableText(v.bio) &&
    Array.isArray(v.services) &&
    v.services.every(service) &&
    Array.isArray(v.areas) &&
    v.areas.every(area)
  );
}
function workspace(v: unknown): v is ProviderWorkspace {
  return provider(v) && "isActive" in v && typeof v.isActive === "boolean";
}
function page(v: unknown): v is ProviderPage {
  return (
    record(v) &&
    Array.isArray(v.items) &&
    v.items.every(provider) &&
    Number.isInteger(v.total) &&
    Number(v.total) >= 0 &&
    Number.isInteger(v.page) &&
    Number(v.page) >= 1 &&
    Number.isInteger(v.pageSize) &&
    Number(v.pageSize) >= 1 &&
    Number(v.pageSize) <= 20
  );
}
function parse<T>(value: unknown, valid: (v: unknown) => v is T): T {
  if (!valid(value))
    throw new AuthFailure(
      502,
      "INVALID_RESPONSE",
      "Resposta inesperada do catálogo.",
    );
  return value;
}
export class MarketplaceHttp {
  constructor(
    private readonly baseUrl: () => string | undefined = () =>
      process.env.EXPO_PUBLIC_API_URL,
    private readonly feature: "catalog" | "requests" | "finance" = "catalog",
  ) {}
  async request(
    path: string,
    method = "GET",
    body?: unknown,
    access?: string,
    signal?: AbortSignal,
    extraHeaders?: Readonly<Record<string, string>>,
  ): Promise<unknown> {
    const base = this.baseUrl();
    let address: URL;
    try {
      address = new URL(base ?? "");
    } catch {
      throw new AuthFailure(
        0,
        "CONFIGURATION",
        "Configure o endereço da API na rede local.",
      );
    }
    if (
      !/^https?:$/.test(address.protocol) ||
      address.username ||
      address.password ||
      (!__DEV__ && address.protocol !== "https:")
    )
      throw new AuthFailure(
        0,
        "CONFIGURATION",
        "Use HTTPS fora do desenvolvimento e não inclua credenciais no endereço.",
      );
    let response: Response;
    const deadline = AbortSignal.timeout(12000),
      linked = new AbortController();
    const abort = () => linked.abort();
    deadline.addEventListener("abort", abort);
    signal?.addEventListener("abort", abort);
    if (signal?.aborted) abort();
    try {
      try {
        response = await fetch(`${base!.replace(/\/$/, "")}/${path}`, {
          method,
          headers: {
            ...extraHeaders,
            "Content-Type": "application/json",
            ...(access ? { Authorization: `Bearer ${access}` } : {}),
          },
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
          signal: linked.signal,
        });
      } catch {
        if (signal?.aborted)
          throw new AuthFailure(0, "ABORTED", "Consulta cancelada.");
        throw new AuthFailure(
          0,
          "NETWORK",
          this.feature === "requests"
            ? "Não foi possível conectar às solicitações. Verifique a rede e tente novamente."
            : this.feature === "finance"
              ? "Não foi possível conectar às suas finanças. Verifique a rede e tente novamente."
              : "Não foi possível conectar ao catálogo. Verifique a rede e tente novamente.",
        );
      }
      if (!response.ok) {
        let code = "REQUEST_FAILED";
        try {
          const data: unknown = await response.json();
          if (record(data) && text(data.code)) code = data.code;
        } catch {
          /* Never display arbitrary server text. */
        }
        if (signal?.aborted)
          throw new AuthFailure(0, "ABORTED", "Consulta cancelada.");
        throw new AuthFailure(
          response.status,
          code,
          messages[code] ??
            (this.feature === "requests"
              ? "As solicitações estão temporariamente indisponíveis. Tente novamente."
              : this.feature === "finance"
                ? "As finanças estão temporariamente indisponíveis. Tente novamente."
                : "O catálogo está temporariamente indisponível. Tente novamente."),
        );
      }
      // 204: the action succeeded and there is nothing to read.
      if (response.status === 204) return null;
      try {
        return await response.json();
      } catch {
        if (signal?.aborted)
          throw new AuthFailure(0, "ABORTED", "Consulta cancelada.");
        throw new AuthFailure(
          502,
          "INVALID_RESPONSE",
          "Resposta inesperada do catálogo.",
        );
      }
    } finally {
      deadline.removeEventListener("abort", abort);
      signal?.removeEventListener("abort", abort);
    }
  }
}
const http = new MarketplaceHttp();
/**
 * Public catalog. With a signed-in session the request carries the token so
 * the API can hide blocked accounts; an expired session falls back to the
 * anonymous catalog, exactly as the API treats an expired token.
 */
export class CatalogApi {
  constructor(private readonly session?: SessionManager) {}
  private async get(path: string) {
    if (!this.session?.state.user) return http.request(path);
    try {
      return await this.session.request((access) =>
        http.request(path, "GET", undefined, access),
      );
    } catch (error) {
      if (error instanceof AuthFailure && error.status === 401)
        return http.request(path);
      throw error;
    }
  }
  async categories() {
    return parse(
      await http.request("catalog/categories"),
      (v): v is CatalogCategory[] => Array.isArray(v) && v.every(category),
    );
  }
  async providers(query: CatalogQuery = {}) {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(query))
      if (key !== "neighborhood" && value !== undefined && value !== "")
        params.set(key, String(value));
    const result = parse(
      await this.get(`catalog/providers?${params.toString()}`),
      page,
    );
    return {
      ...result,
      items: result.items.map((p) => ({
        ...p,
        areas: cityAreas(p.areas).filter((a) => a.isActive),
      })),
    };
  }
  async provider(id: string) {
    const result = parse(
      await this.get(`catalog/providers/${encodeURIComponent(id)}`),
      provider,
    );
    return {
      ...result,
      areas: cityAreas(result.areas).filter((a) => a.isActive),
    };
  }
}
export class ProviderApi {
  constructor(
    private readonly session: SessionManager,
    private readonly owner = session.state.user?.id,
    private readonly generation = session.state.entryRevision ?? 0,
  ) {}
  private call<T>(
    path: string,
    valid: (v: unknown) => v is T,
    method = "GET",
    body?: unknown,
  ) {
    return this.session.request(async (access) => {
      const check = () => {
        if (
          this.session.state.user?.id !== this.owner ||
          (this.session.state.entryRevision ?? 0) !== this.generation
        )
          throw new AuthFailure(
            403,
            "ACCOUNT_CHANGED",
            "A conta mudou. Abra o cadastro novamente.",
          );
      };
      check();
      const value = await http.request(
        `provider/me${path}`,
        method,
        body,
        access,
      );
      check();
      return parse(value, valid);
    });
  }
  async me() {
    const result = await this.call("", workspace);
    return { ...result, areas: cityAreas(result.areas) };
  }
  async update(input: UpdateProviderInput) {
    const result = await this.call("", workspace, "PATCH", input);
    return { ...result, areas: cityAreas(result.areas) };
  }
  createService(input: CreateServiceInput) {
    return this.call("/services", service, "POST", input);
  }
  createServicesBatch(input: CreateServicesBatchInput) {
    return this.call(
      "/services/batch",
      (v): v is ServicesBatchResult => {
        if (
          !record(v) ||
          !Array.isArray(v.items) ||
          v.items.length > 50 ||
          !v.items.every(service)
        )
          return false;
        return (
          Number.isSafeInteger(v.created) &&
          Number(v.created) >= 0 &&
          Number.isSafeInteger(v.existing) &&
          Number(v.existing) >= 0 &&
          Number(v.created) + Number(v.existing) === v.items.length
        );
      },
      "POST",
      input,
    );
  }
  updateService(id: string, input: UpdateServiceInput) {
    return this.call(
      `/services/${encodeURIComponent(id)}`,
      service,
      "PATCH",
      input,
    );
  }
  createArea(input: CreateAreaInput) {
    return this.call("/areas", area, "POST", input);
  }
  updateArea(id: string, input: UpdateAreaInput) {
    return this.call(`/areas/${encodeURIComponent(id)}`, area, "PATCH", input);
  }
}
