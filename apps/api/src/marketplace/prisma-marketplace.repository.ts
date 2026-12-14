import { cityAreas, cityKey, serviceIdentity } from "@omini/shared";
import { Inject, Injectable } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import type {
  CreateAreaInput,
  CreateServiceInput,
  CreateServicesBatchInput,
  UpdateAreaInput,
  UpdateProviderInput,
  UpdateServiceInput,
} from "@omini/shared";
import { PrismaService } from "../persistence/prisma.service";
import { ApiError } from "../api-error";
import { MarketplaceRepository } from "./marketplace.repository";
import { catalogWhere } from "./catalog-query";
import type { ParsedCatalogQuery } from "./validation";
const categorySelect = {
  id: true,
  slug: true,
  name: true,
  isActive: true,
} as const;
const serviceSelect = {
  id: true,
  categoryId: true,
  title: true,
  description: true,
  isActive: true,
  category: { select: categorySelect },
} as const;
const areaSelect = {
  id: true,
  city: true,
  state: true,
  isActive: true,
} as const;
/** Only the date of an active moderation hide: the note stays internal. */
const activeHide = {
  where: { liftedAt: null },
  select: { createdAt: true },
  take: 1,
} as const;
const workspaceSelect = {
  id: true,
  professionalName: true,
  bio: true,
  isActive: true,
  catalogHides: { ...activeHide, where: { serviceId: null, liftedAt: null } },
  services: {
    select: { ...serviceSelect, catalogHides: activeHide },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  },
  serviceAreas: {
    select: areaSelect,
    orderBy: [{ state: "asc" }, { city: "asc" }, { id: "asc" }],
  },
} satisfies Prisma.ProviderProfileSelect;
/** Services a hide from moderation (B6) has not taken out of the catalog. */
const listedService = {
  isActive: true,
  category: { isActive: true },
  catalogHides: { none: { liftedAt: null } },
} satisfies Prisma.ProviderServiceWhereInput;
const visible = {
  isActive: true,
  user: { isActive: true },
  catalogHides: { none: { serviceId: null, liftedAt: null } },
  services: { some: listedService },
  serviceAreas: { some: { isActive: true } },
} satisfies Prisma.ProviderProfileWhereInput;
const publicSelect = {
  id: true,
  professionalName: true,
  bio: true,
  services: {
    where: listedService,
    select: serviceSelect,
    orderBy: [{ title: "asc" }, { id: "asc" }],
  },
  serviceAreas: {
    where: { isActive: true },
    select: areaSelect,
    orderBy: [{ state: "asc" }, { city: "asc" }, { id: "asc" }],
  },
} satisfies Prisma.ProviderProfileSelect;
export const notFound = () =>
  new ApiError(404, "NOT_FOUND", "Registro não encontrado.");
async function owner(tx: Prisma.TransactionClient, userId: string) {
  const profile = await tx.providerProfile.findFirst({
    where: { userId, isActive: true, user: { isActive: true } },
    select: { id: true },
  });
  if (!profile)
    throw new ApiError(
      403,
      "PROVIDER_REQUIRED",
      "Ative seu perfil de prestador para continuar.",
    );
  return profile.id;
}
function workspace(
  value: Prisma.ProviderProfileGetPayload<{ select: typeof workspaceSelect }>,
) {
  const { serviceAreas, catalogHides, services, ...profile } = value;
  return {
    ...profile,
    hiddenByModerationAt: hiddenAt(catalogHides),
    services: services.map(({ catalogHides, ...service }) => ({
      ...service,
      hiddenByModerationAt: hiddenAt(catalogHides),
    })),
    areas: cityAreas(serviceAreas),
  };
}
const hiddenAt = (hides: { createdAt: Date }[]) =>
  hides[0]?.createdAt.toISOString() ?? null;
function publicProfile(
  value: Prisma.ProviderProfileGetPayload<{ select: typeof publicSelect }>,
) {
  const { serviceAreas, ...profile } = value;
  return { ...profile, areas: cityAreas(serviceAreas) };
}
@Injectable()
export class PrismaMarketplaceRepository extends MarketplaceRepository {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {
    super();
  }
  async createServicesBatch(userId: string, input: CreateServicesBatchInput) {
    return this.prisma.orm().$transaction(
      async (tx) => {
        const providerId = await owner(tx, userId);
        const categoryIds = [
          ...new Set(input.services.map((s) => s.categoryId.toLowerCase())),
        ];
        const categories = await tx.serviceCategory.findMany({
          where: { id: { in: categoryIds }, isActive: true },
          select: { id: true },
        });
        if (categories.length !== categoryIds.length)
          throw new ApiError(
            400,
            "CATEGORY_UNAVAILABLE",
            "Escolha somente categorias ativas.",
          );
        const records = await tx.providerService.findMany({
          where: { providerId },
          select: serviceSelect,
          orderBy: { id: "asc" },
        });
        const existing = new Map(
          records.map((s) => [serviceIdentity(s.categoryId, s.title), s]),
        );
        const newCount = input.services.filter(
          (s) => !existing.has(serviceIdentity(s.categoryId, s.title)),
        ).length;
        if (records.length + newCount > 50)
          throw new ApiError(
            409,
            "LIMIT_REACHED",
            "O limite é de 50 serviços por prestador. Edite um cadastro existente.",
          );
        const items = [];
        let created = 0;
        for (const service of input.services) {
          const prior = existing.get(
            serviceIdentity(service.categoryId, service.title),
          );
          if (prior) items.push(prior);
          else {
            items.push(
              await tx.providerService.create({
                data: { ...service, providerId },
                select: serviceSelect,
              }),
            );
            created++;
          }
        }
        return { items, created, existing: items.length - created };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
  }
  categories() {
    return this.prisma.orm().serviceCategory.findMany({
      where: { isActive: true },
      select: categorySelect,
      orderBy: [{ sortOrder: "asc" }, { id: "asc" }],
    });
  }
  async own(userId: string) {
    const value = await this.prisma.orm().providerProfile.findFirst({
      where: { userId, isActive: true, user: { isActive: true } },
      select: workspaceSelect,
    });
    if (!value)
      throw new ApiError(
        403,
        "PROVIDER_REQUIRED",
        "Ative seu perfil de prestador para continuar.",
      );
    return workspace(value);
  }
  async updateProfile(userId: string, input: UpdateProviderInput) {
    return this.prisma.orm().$transaction(
      async (tx) => {
        const id = await owner(tx, userId);
        return workspace(
          await tx.providerProfile.update({
            where: { id },
            data: input,
            select: workspaceSelect,
          }),
        );
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
  }
  async createService(userId: string, input: CreateServiceInput) {
    return this.prisma.orm().$transaction(
      async (tx) => {
        const providerId = await owner(tx, userId);
        if (
          !(await tx.serviceCategory.findFirst({
            where: { id: input.categoryId, isActive: true },
            select: { id: true },
          }))
        )
          throw new ApiError(
            400,
            "CATEGORY_UNAVAILABLE",
            "Escolha uma categoria ativa.",
          );
        if ((await tx.providerService.count({ where: { providerId } })) >= 50)
          throw new ApiError(
            409,
            "LIMIT_REACHED",
            "O limite é de 50 serviços por prestador. Edite um cadastro existente.",
          );
        return tx.providerService.create({
          data: { ...input, providerId },
          select: serviceSelect,
        });
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
  }
  async updateService(userId: string, id: string, input: UpdateServiceInput) {
    return this.prisma.orm().$transaction(
      async (tx) => {
        const providerId = await owner(tx, userId);
        const record = await tx.providerService.findFirst({
          where: { id, providerId },
          select: { categoryId: true },
        });
        if (!record) throw notFound();
        if (
          (input.categoryId || input.isActive === true) &&
          !(await tx.serviceCategory.findFirst({
            where: {
              id: input.categoryId ?? record.categoryId,
              isActive: true,
            },
            select: { id: true },
          }))
        )
          throw new ApiError(
            400,
            "CATEGORY_UNAVAILABLE",
            "Escolha uma categoria ativa.",
          );
        return tx.providerService.update({
          where: { id },
          data: input,
          select: serviceSelect,
        });
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
  }
  async createArea(userId: string, input: CreateAreaInput) {
    return this.prisma.orm().$transaction(
      async (tx) => {
        const providerId = await owner(tx, userId);
        const rows = await tx.providerServiceArea.findMany({
          where: { providerId },
          select: areaSelect,
        });
        if (rows.some((row) => cityKey(row) === cityKey(input)))
          throw new ApiError(
            409,
            "DUPLICATE_RECORD",
            "Esta cidade já está cadastrada. Edite ou reative o cadastro existente.",
          );
        if (cityAreas(rows).length >= 50)
          throw new ApiError(
            409,
            "LIMIT_REACHED",
            "O limite é de 50 cidades por prestador. Edite um cadastro existente.",
          );
        return cityAreas([
          await tx.providerServiceArea.create({
            data: {
              city: input.city,
              state: input.state,
              isActive: input.isActive,
              neighborhood: "",
              providerId,
            },
            select: areaSelect,
          }),
        ])[0];
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
  }
  async updateArea(userId: string, id: string, input: UpdateAreaInput) {
    return this.prisma.orm().$transaction(
      async (tx) => {
        const providerId = await owner(tx, userId);
        const current = await tx.providerServiceArea.findFirst({
          where: { id, providerId },
          select: areaSelect,
        });
        if (!current) throw notFound();
        const rows = await tx.providerServiceArea.findMany({
          where: { providerId },
          select: areaSelect,
        });
        const previousKey = cityKey(current),
          destination = {
            city: input.city ?? current.city,
            state: input.state ?? current.state,
          };
        const changed = cityKey(destination) !== previousKey;
        if (
          changed &&
          rows.some((row) => cityKey(row) === cityKey(destination))
        )
          throw new ApiError(
            409,
            "DUPLICATE_RECORD",
            "Esta cidade já está cadastrada. Edite o cadastro existente.",
          );
        const group = rows.filter((row) => cityKey(row) === previousKey);
        const data = {
          ...(changed ? destination : {}),
          ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
        };
        // Operate on the municipality, preserving every legacy row and its district value.
        // Equal logical names need no physical rename (avoids collisions between legacy aliases).
        if (Object.keys(data).length)
          await tx.providerServiceArea.updateMany({
            where: { providerId, id: { in: group.map((row) => row.id) } },
            data,
          });
        return cityAreas(group.map((row) => ({ ...row, ...data })))[0];
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
  }
  async detail(id: string, viewerId?: string) {
    const profile = await this.prisma.orm().providerProfile.findFirst({
      where: {
        ...visible,
        id,
        ...(viewerId
          ? {
              AND: [
                {
                  user: {
                    blocksMade: {
                      none: { blockedId: viewerId, removedAt: null },
                    },
                    blocksReceived: {
                      none: { blockerId: viewerId, removedAt: null },
                    },
                  },
                },
              ],
            }
          : {}),
      },
      select: publicSelect,
    });
    return profile ? publicProfile(profile) : null;
  }
  async list(query: ParsedCatalogQuery, viewerId?: string) {
    const db = this.prisma.orm();
    const where = catalogWhere(query, viewerId);
    const [{ total }] = await db.$queryRaw<
      { total: number }[]
    >`SELECT COUNT(*) AS [total] FROM [dbo].[ProviderProfile] p INNER JOIN [dbo].[User] u ON u.[id] = p.[userId] WHERE ${where}`;
    const ids = await db.$queryRaw<
      { id: string }[]
    >`SELECT p.[id] FROM [dbo].[ProviderProfile] p INNER JOIN [dbo].[User] u ON u.[id] = p.[userId] WHERE ${where} ORDER BY p.[professionalName] COLLATE Latin1_General_100_CI_AI ASC, p.[id] ASC OFFSET ${(query.page - 1) * query.pageSize} ROWS FETCH NEXT ${query.pageSize} ROWS ONLY`;
    const profiles = ids.length
      ? await db.providerProfile.findMany({
          where: { ...visible, id: { in: ids.map((value) => value.id) } },
          select: publicSelect,
        })
      : [];
    const map = new Map(
      profiles.map((profile) => [
        profile.id.toLowerCase(),
        publicProfile(profile),
      ]),
    );
    return {
      items: ids.flatMap(({ id }) => {
        const item = map.get(id.toLowerCase());
        return item ? [item] : [];
      }),
      total: Number(total),
      page: query.page,
      pageSize: query.pageSize,
    };
  }
}
