import { Inject, Injectable } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import type {
  AdminAuditAction,
  AdminAuditTarget,
  AdminCatalogHide,
  AdminProviderItem,
} from "@omini/shared";
import { PrismaService } from "../persistence/prisma.service";
import { dbNow } from "../sanctions/prisma-sanctions.repository";
import {
  CatalogModerationRepository,
  type HideResult,
} from "./catalog-moderation.repository";
type Db = Prisma.TransactionClient;
const options = {
  isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
  maxWait: 5000,
  timeout: 15000,
};
const DAY_MS = 24 * 60 * 60 * 1000;
const iso = (d: Date | null) => d?.toISOString() ?? null;
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
function audit(
  db: Db,
  actorId: string,
  action: AdminAuditAction,
  targetType: AdminAuditTarget,
  targetId: string,
  reason: string | null = null,
) {
  return db.adminAuditLog.create({
    data: { actorId, action, targetType, targetId, reason },
    select: { id: true },
  });
}
const hideSelect = {
  id: true,
  serviceId: true,
  note: true,
  createdAt: true,
  liftedAt: true,
  liftNote: true,
  service: { select: { title: true } },
  actor: { select: { displayName: true } },
  liftedBy: { select: { displayName: true } },
} as const;
type HideRow = Prisma.CatalogHideGetPayload<{ select: typeof hideSelect }>;
const hideView = (row: HideRow): AdminCatalogHide => ({
  id: row.id,
  serviceId: row.serviceId,
  serviceTitle: row.service?.title ?? null,
  note: row.note,
  actorName: row.actor.displayName,
  createdAt: row.createdAt.toISOString(),
  liftedAt: iso(row.liftedAt),
  liftNote: row.liftNote,
  liftedByName: row.liftedBy?.displayName ?? null,
});
const itemSelect = {
  id: true,
  userId: true,
  professionalName: true,
  isActive: true,
  createdAt: true,
  user: {
    select: {
      displayName: true,
      isActive: true,
      email: true,
    },
  },
  catalogHides: {
    where: { serviceId: null, liftedAt: null },
    select: hideSelect,
    take: 1,
  },
  _count: { select: { services: { where: { isActive: true } } } },
} as const;
type ItemRow = Prisma.ProviderProfileGetPayload<{ select: typeof itemSelect }>;
const itemView = (row: ItemRow): AdminProviderItem => ({
  id: row.id,
  userId: row.userId,
  professionalName: row.professionalName,
  accountName: row.user.displayName,
  email: row.user.email,
  profileActive: row.isActive,
  accountActive: row.user.isActive,
  hidden: row.catalogHides[0] ? hideView(row.catalogHides[0]) : null,
  activeServices: row._count.services,
  createdAt: row.createdAt.toISOString(),
});
@Injectable()
export class PrismaCatalogModerationRepository extends CatalogModerationRepository {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {
    super();
  }
  private tx<T>(run: (db: Db) => Promise<T>): Promise<T> {
    return this.prisma.orm().$transaction(run, options);
  }
  async providers(q: string | null, page: number, pageSize: number) {
    const where: Prisma.ProviderProfileWhereInput = q
      ? {
          OR: [
            { professionalName: { contains: q } },
            { user: { displayName: { contains: q } } },
          ],
        }
      : {};
    const [total, rows] = await Promise.all([
      this.prisma.orm().providerProfile.count({ where }),
      this.prisma.orm().providerProfile.findMany({
        where,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        skip: (page - 1) * pageSize,
        take: pageSize,
        select: itemSelect,
      }),
    ]);
    return { total, page, pageSize, items: rows.map(itemView) };
  }
  provider(providerId: string, adminId: string) {
    return this.tx(async (db) => {
      const row = await db.providerProfile.findUnique({
        where: { id: providerId },
        select: {
          ...itemSelect,
          bio: true,
          services: {
            orderBy: [{ title: "asc" }, { id: "asc" }],
            select: {
              id: true,
              title: true,
              isActive: true,
              category: { select: { name: true, isActive: true } },
              catalogHides: {
                where: { liftedAt: null },
                select: hideSelect,
                take: 1,
              },
            },
          },
          serviceAreas: {
            orderBy: [{ state: "asc" }, { city: "asc" }, { id: "asc" }],
            select: { city: true, state: true, isActive: true },
          },
        },
      });
      if (!row) return null;
      const history = await db.catalogHide.findMany({
        where: { providerId: row.id },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: 100,
        select: hideSelect,
      });
      await audit(db, adminId, "PROVIDER_VIEWED", "PROVIDER", row.id);
      return {
        ...itemView(row),
        bio: row.bio,
        services: row.services.map((s) => ({
          id: s.id,
          title: s.title,
          categoryName: s.category.name,
          isActive: s.isActive,
          categoryActive: s.category.isActive,
          hidden: s.catalogHides[0] ? hideView(s.catalogHides[0]) : null,
        })),
        areas: row.serviceAreas,
        history: history.map(hideView),
      };
    });
  }
  hideProvider(providerId: string, adminId: string, note: string) {
    return this.tx<HideResult>(async (db) => {
      const provider = await db.providerProfile.findUnique({
        where: { id: providerId },
        select: { id: true, userId: true },
      });
      if (!provider) return "NOT_FOUND";
      if (same(provider.userId, adminId)) return "SELF";
      const active = await db.catalogHide.count({
        where: { providerId: provider.id, serviceId: null, liftedAt: null },
      });
      if (active) return "ALREADY_HIDDEN";
      await db.catalogHide.create({
        data: { providerId: provider.id, note, actorId: adminId },
        select: { id: true },
      });
      await audit(
        db,
        adminId,
        "PROVIDER_HIDDEN",
        "PROVIDER",
        provider.id,
        note,
      );
      return "OK";
    });
  }
  hideService(serviceId: string, adminId: string, note: string) {
    return this.tx<HideResult>(async (db) => {
      const service = await db.providerService.findUnique({
        where: { id: serviceId },
        select: {
          id: true,
          providerId: true,
          provider: { select: { userId: true } },
        },
      });
      if (!service) return "NOT_FOUND";
      if (same(service.provider.userId, adminId)) return "SELF";
      const active = await db.catalogHide.count({
        where: { serviceId: service.id, liftedAt: null },
      });
      if (active) return "ALREADY_HIDDEN";
      await db.catalogHide.create({
        data: {
          providerId: service.providerId,
          serviceId: service.id,
          note,
          actorId: adminId,
        },
        select: { id: true },
      });
      await audit(db, adminId, "SERVICE_HIDDEN", "SERVICE", service.id, note);
      return "OK";
    });
  }
  liftHide(hideId: string, adminId: string, note: string) {
    return this.tx(async (db) => {
      const hide = await db.catalogHide.findUnique({
        where: { id: hideId },
        select: { id: true, providerId: true, liftedAt: true },
      });
      if (!hide) return "NOT_FOUND" as const;
      if (hide.liftedAt) return "LIFTED" as const;
      await db.catalogHide.update({
        where: { id: hide.id },
        data: {
          liftedAt: await dbNow(db),
          liftedById: adminId,
          liftNote: note,
        },
        select: { id: true },
      });
      await audit(
        db,
        adminId,
        "CATALOG_HIDE_LIFTED",
        "CATALOG_HIDE",
        hide.id,
        note,
      );
      return { providerId: hide.providerId };
    });
  }
  async categories() {
    const rows = await this.prisma.orm().serviceCategory.findMany({
      orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
      select: {
        id: true,
        slug: true,
        name: true,
        isActive: true,
        sortOrder: true,
        _count: { select: { services: { where: { isActive: true } } } },
      },
    });
    return rows.map(({ _count, ...row }) => ({
      ...row,
      activeServices: _count.services,
    }));
  }
  setCategory(
    categoryId: string,
    adminId: string,
    active: boolean,
    note: string,
  ) {
    return this.tx(async (db) => {
      const category = await db.serviceCategory.findUnique({
        where: { id: categoryId },
        select: { id: true, isActive: true },
      });
      if (!category) return "NOT_FOUND" as const;
      if (category.isActive === active) return "UNCHANGED" as const;
      await db.serviceCategory.update({
        where: { id: category.id },
        data: { isActive: active },
        select: { id: true },
      });
      await audit(
        db,
        adminId,
        active ? "CATEGORY_ENABLED" : "CATEGORY_DISABLED",
        "CATEGORY",
        category.id,
        note,
      );
      return "OK" as const;
    });
  }
  async metrics() {
    const orm = this.prisma.orm();
    const now = await dbNow(orm);
    const week = new Date(now.getTime() - 7 * DAY_MS);
    const [
      accounts,
      activeAccounts,
      suspended,
      providers,
      hiddenProviders,
      hiddenServices,
      categories,
      inactiveCategories,
      open,
      inReview,
      decided,
      appeals,
      created,
      completed,
    ] = await Promise.all([
      orm.user.count(),
      orm.user.count({ where: { isActive: true } }),
      orm.accountSanction.count({
        where: {
          kind: "SUSPENSION",
          liftedAt: null,
          OR: [{ endsAt: null }, { endsAt: { gt: now } }],
        },
      }),
      orm.providerProfile.count(),
      orm.catalogHide.count({ where: { serviceId: null, liftedAt: null } }),
      orm.catalogHide.count({
        where: { serviceId: { not: null }, liftedAt: null },
      }),
      orm.serviceCategory.count(),
      orm.serviceCategory.count({ where: { isActive: false } }),
      orm.report.count({ where: { status: "OPEN" } }),
      orm.report.count({ where: { status: "IN_REVIEW" } }),
      orm.report.count({ where: { resolvedAt: { gte: week } } }),
      orm.sanctionAppeal.count({ where: { status: "OPEN" } }),
      orm.serviceRequest.count({ where: { createdAt: { gte: week } } }),
      orm.serviceRequest.count({ where: { completedAt: { gte: week } } }),
    ]);
    return {
      generatedAt: now.toISOString(),
      accounts: { total: accounts, active: activeAccounts, suspended },
      providers: { total: providers, hidden: hiddenProviders },
      services: { hidden: hiddenServices },
      categories: { total: categories, inactive: inactiveCategories },
      reports: { open, inReview, decidedLast7Days: decided },
      appeals: { open: appeals },
      requests: { createdLast7Days: created, completedLast7Days: completed },
    };
  }
}
