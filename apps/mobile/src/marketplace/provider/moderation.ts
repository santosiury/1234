import type {
  ProviderOwnServiceRecord,
  ProviderWorkspace,
} from "@omini/shared";

const shortDate = (iso: string) =>
  new Date(iso).toLocaleDateString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  });

/** Services a client can find: active, in an open category, not hidden by the team. */
export const listedServices = (services: ProviderOwnServiceRecord[]) =>
  services.filter(
    (s) => s.isActive && s.category.isActive && !s.hiddenByModerationAt,
  );

/**
 * What the provider is told about a moderation hide. The team's reason is
 * internal, so only the date is shown.
 */
export function profileHiddenMessage(profile: ProviderWorkspace) {
  return profile.hiddenByModerationAt
    ? `Desde ${shortDate(profile.hiddenByModerationAt)}, a equipe Omini mantém seu perfil fora da busca. Clientes não encontram você nem podem pedir novos serviços. As solicitações em andamento continuam normalmente.`
    : null;
}

export function serviceHiddenMessage(service: ProviderOwnServiceRecord) {
  return service.hiddenByModerationAt
    ? `Oculto pela equipe Omini desde ${shortDate(service.hiddenByModerationAt)}: não aparece para clientes.`
    : null;
}

/**
 * Setup is complete, but every active service is hidden by the team, so the
 * profile cannot be found even though it is not hidden itself.
 */
export function servicesHiddenMessage(profile: ProviderWorkspace) {
  const hidden = profile.services.some(
    (s) => s.isActive && s.category.isActive && s.hiddenByModerationAt,
  );
  return !profile.hiddenByModerationAt &&
    hidden &&
    !listedServices(profile.services).length &&
    profile.areas.some((a) => a.isActive)
    ? "A equipe Omini ocultou seus serviços ativos, então seu perfil não aparece na busca. As solicitações em andamento continuam normalmente."
    : null;
}
