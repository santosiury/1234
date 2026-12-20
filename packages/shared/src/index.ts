import {
  canCancelRequest,
  type CancellationEventMetadata,
} from "./request-cancellation";
export * from "./location";
export * from "./contact";
export * from "./identity";
export * from "./request-cancellation";
export type ExperienceMode = "client" | "provider";
export interface HealthResponse {
  status: "ok";
  timestamp: string;
}
export interface ServiceCategory {
  id: string;
  name: string;
  icon: string;
}
export interface DemoProfessional {
  id: string;
  name: string;
  categoryId: string;
  specialty: string;
  neighborhood: string;
  description: string;
  initials: string;
}

export interface AuthUser {
  id: string;
  displayName: string;
  email: string;
  profiles: { client: boolean; provider: boolean };
  contactReady?: boolean;
  /** Authenticated projection; includes temporarily inactive registered services. */
  hasProviderServices?: boolean;
  identityAvailable?: boolean;
  /** City where the client lives; default city for searches and requests. */
  homeCity?: { city: string; state: string };
}
export interface AuthTokens {
  user: AuthUser;
  accessToken: string;
  refreshToken: string;
  accessExpiresAt: string;
  refreshExpiresAt: string;
}
export interface RegisterInput {
  displayName: string;
  email: string;
  password: string;
  profiles: ExperienceMode[];
  contact?: import("./contact").ContactInput;
  registrationVersion?: 2;
  /** IBGE code of the city where the client lives (client profile only). */
  homeCity?: HomeCityInput;
}
export interface HomeCityInput {
  municipalityCode: string;
}

// Real catalog contracts. DemoProfessional remains exclusive to the explicit demo.
export interface CatalogCategory {
  id: string;
  slug: string;
  name: string;
  isActive: boolean;
}
export interface ProviderServiceRecord {
  id: string;
  categoryId: string;
  title: string;
  description: string | null;
  isActive: boolean;
  category: CatalogCategory;
}
export interface ProviderAreaRecord {
  id: string;
  city: string;
  state: string;
  /** @deprecated Read compatibility only. Never use for coverage or display. */
  neighborhood?: string;
  isActive: boolean;
}
/**
 * The provider's own view of a service. `hiddenByModerationAt` is set while
 * the Omini team keeps the service out of the catalog; the reason stays
 * internal to the team.
 */
export interface ProviderOwnServiceRecord extends ProviderServiceRecord {
  hiddenByModerationAt?: string | null;
}
export interface ProviderWorkspace {
  id: string;
  professionalName: string;
  bio: string | null;
  isActive: boolean;
  /** Set while the Omini team keeps the whole profile out of the catalog. */
  hiddenByModerationAt?: string | null;
  services: ProviderOwnServiceRecord[];
  areas: ProviderAreaRecord[];
}
export interface PublicProvider {
  id: string;
  professionalName: string;
  bio: string | null;
  services: ProviderServiceRecord[];
  areas: ProviderAreaRecord[];
}
export interface CatalogQuery {
  q?: string;
  categoryId?: string;
  city?: string;
  state?: string;
  /** @deprecated Accepted only for older clients; ignored by coverage. */
  neighborhood?: string;
  page?: number;
  pageSize?: number;
}
export interface ProviderPage {
  items: PublicProvider[];
  total: number;
  page: number;
  pageSize: number;
}
export interface UpdateProviderInput {
  professionalName?: string;
  bio?: string | null;
}
export interface CreateServiceInput {
  categoryId: string;
  title: string;
  description?: string | null;
  isActive?: boolean;
}
export type UpdateServiceInput = Partial<CreateServiceInput>;
export interface CreateServicesBatchInput {
  services: CreateServiceInput[];
}
export interface ServicesBatchResult {
  items: ProviderServiceRecord[];
  created: number;
  existing: number;
}
export function serviceIdentity(categoryId: string, title: string) {
  return `${categoryId.toLowerCase()}:${title.trim().normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase("pt-BR")}`;
}
export interface CreateAreaInput {
  /** Validated selection hint; not persisted. Legacy clients may omit it. */
  municipalityCode?: string;
  city: string;
  state: string;
  /** @deprecated Accepted only for older clients; ignored by coverage. */
  neighborhood?: string;
  isActive?: boolean;
}
export type UpdateAreaInput = Partial<CreateAreaInput>;

export const REQUEST_STATUSES = [
  "REQUESTED",
  "ACCEPTED",
  "REJECTED",
  "IN_PROGRESS",
  "AWAITING_CONFIRMATION",
  "COMPLETED",
  "CANCELLED",
] as const;
export type RequestStatus = (typeof REQUEST_STATUSES)[number];
export const REQUEST_ACTIONS = [
  "accept",
  "reject",
  "start",
  "propose-completion",
  "confirm-completion",
  "reopen",
  "cancel",
] as const;
export type RequestAction = (typeof REQUEST_ACTIONS)[number];
export type RequestParticipant = "client" | "provider";
export const FINAL_REQUEST_STATUSES: readonly RequestStatus[] = [
  "COMPLETED",
  "REJECTED",
  "CANCELLED",
];
export const REQUEST_STATUS_LABELS: Record<RequestStatus, string> = {
  REQUESTED: "Solicitação enviada",
  ACCEPTED: "Aceita",
  REJECTED: "Recusada",
  IN_PROGRESS: "Em andamento",
  AWAITING_CONFIRMATION: "Aguardando confirmação",
  COMPLETED: "Concluída",
  CANCELLED: "Cancelada",
};
export const REQUEST_TRANSITIONS: Record<
  RequestAction,
  {
    from: readonly RequestStatus[];
    to: RequestStatus;
    actor: RequestParticipant | "either";
  }
> = {
  accept: { from: ["REQUESTED"], to: "ACCEPTED", actor: "provider" },
  reject: { from: ["REQUESTED"], to: "REJECTED", actor: "provider" },
  start: { from: ["ACCEPTED"], to: "IN_PROGRESS", actor: "provider" },
  "propose-completion": {
    from: ["IN_PROGRESS"],
    to: "AWAITING_CONFIRMATION",
    actor: "provider",
  },
  "confirm-completion": {
    from: ["AWAITING_CONFIRMATION"],
    to: "COMPLETED",
    actor: "client",
  },
  reopen: {
    from: ["AWAITING_CONFIRMATION"],
    to: "IN_PROGRESS",
    actor: "client",
  },
  cancel: {
    from: ["REQUESTED", "ACCEPTED", "IN_PROGRESS", "AWAITING_CONFIRMATION"],
    to: "CANCELLED",
    actor: "either",
  },
};
export function allowedRequestActions(
  status: RequestStatus,
  viewer: RequestParticipant,
): RequestAction[] {
  return REQUEST_ACTIONS.filter(
    (action) =>
      (action === "cancel"
        ? canCancelRequest(status, viewer)
        : REQUEST_TRANSITIONS[action].actor === viewer) &&
      REQUEST_TRANSITIONS[action].from.includes(status),
  );
}
export interface CreateRequestInput {
  providerId: string;
  providerServiceId: string;
  description: string;
  city: string;
  state: string;
  /** @deprecated Preserve verbatim only when recovering old idempotent payloads. */
  neighborhood?: string;
  idempotencyKey: string;
}
export interface RequestActionInput {
  version: number;
  idempotencyKey: string;
  reason?: string;
}
export interface RequestQuery {
  status?: RequestStatus;
  page?: number;
  pageSize?: number;
}
export interface ServiceRequestSummary {
  id: string;
  providerId: string;
  providerServiceId: string;
  clientNameSnapshot: string;
  providerNameSnapshot: string;
  serviceTitleSnapshot: string;
  status: RequestStatus;
  description: string;
  city: string;
  state: string;
  neighborhood: string;
  createdAt: string;
  updatedAt: string;
  acceptedAt: string | null;
  startedAt: string | null;
  completionProposedAt: string | null;
  completedAt: string | null;
  cancelledAt: string | null;
  version: number;
  viewer: RequestParticipant;
  allowedActions: RequestAction[];
  canReview?: boolean;
  reviewSubmitted?: boolean;
}
export interface RequestEventView extends CancellationEventMetadata {
  id: string;
  actor: RequestParticipant;
  previousStatus: RequestStatus | null;
  newStatus: RequestStatus;
  occurredAt: string;
  reason: string | null;
  version: number;
}
export interface RequestHistoryPage {
  items: RequestEventView[];
  total: number;
  nextVersion: number | null;
}
export interface ServiceRequestDetail extends ServiceRequestSummary {
  eventTotal: number;
  events: RequestEventView[];
}
export interface RequestPage {
  items: ServiceRequestSummary[];
  total: number;
  page: number;
  pageSize: number;
}

/** Conservative input guard for coarse request fields; not a general-purpose PII detector. */
export function hasPrivateRequestData(value: string): boolean {
  return /[\w.+-]+@[\w.-]+\.[a-z]{2,}|(?:\d[\s()./-]*){8,}|https?:\/\/|\b(?:rua|avenida|av\.?|travessa|rodovia|estrada)\s+[^\n]{0,80}\b\d+/iu.test(
    value,
  );
}

export interface CreateReviewInput {
  rating: number;
  comment?: string | null;
}
export interface PublishedReview {
  id: string;
  rating: 1 | 2 | 3 | 4 | 5;
  comment: string | null;
  createdAt: string;
  authorLabel: string;
  /** True for an own protected receipt, never a public individual review. */
  protected?: boolean;
}
export interface RequestReview {
  canReview: boolean;
  review: PublishedReview | null;
  viewer?: RequestParticipant;
  target?: RequestParticipant;
  closesAt?: string | null;
  protected?: boolean;
}
export interface ReviewsPage {
  average: number | null;
  total: number;
  page: number;
  pageSize: number;
  items: PublishedReview[];
  /** Optional for rolling compatibility; new API responses supply all five levels. */
  distribution?: import("./reputation").ReviewDistribution;
  privacyProtected?: boolean;
  /** Only aggregate reputation is disclosed; individual metadata/comments are withheld. */
  anonymous?: boolean;
}

export * from "./reputation";
export * from "./password-policy";
export * from "./municipality-catalog";
export * from "./admin";
export * from "./moderation";
export * from "./sanctions";
export * from "./finance";
