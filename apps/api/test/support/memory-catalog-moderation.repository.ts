import { randomUUID } from "node:crypto";
import type {
  AdminCatalogHide,
  AdminMetrics,
  AdminProviderDetail,
  AdminProviderItem,
} from "@omini/shared";
import {
  CatalogModerationRepository,
  type HideResult,
} from "../../src/catalog-moderation/catalog-moderation.repository";
import type { MemoryAdminRepository } from "./memory-admin.repository";
import type { MemoryAuthRepository } from "./memory-auth.repository";
import type { MemoryMarketplaceRepository } from "./memory-marketplace.repository";

interface Hide {
  id: string;
  providerId: string;
  serviceId: string | null;
  note: string;
  actorId: string;
  createdAt: string;
  liftedAt: string | null;
  liftedById: string | null;
  liftNote: string | null;
}

/** In-memory twin of the Prisma repository, enough for the HTTP contract. */
export class MemoryCatalogModerationRepository extends CatalogModerationRepository {
  hides: Hide[] = [];
  fail = false;
  constructor(
    private readonly auth: MemoryAuthRepository,
    private readonly admin: MemoryAdminRepository,
    private readonly catalog: MemoryMarketplaceRepository,
  ) {
    super();
  }
  private check() {
    if (this.fail) throw Error("database offline");
  }
  private name(userId: string | null) {
    if (!userId) return null;
    return (
      [...this.auth.users.values()].find((u) => u.user.id === userId)?.user
        .displayName ?? "?"
    );
  }
  private owner(providerId: string) {
    for (const [userId, profile] of this.catalog.profiles)
      if (profile.id === providerId) return { userId, profile };
    return null;
  }
  private view(h: Hide): AdminCatalogHide {
    const owner = this.owner(h.providerId);
    return {
      id: h.id,
      serviceId: h.serviceId,
      serviceTitle: h.serviceId
        ? (owner?.profile.services.find((s) => s.id === h.serviceId)?.title ??
          null)
        : null,
      note: h.note,
      actorName: this.name(h.actorId)!,
      createdAt: h.createdAt,
      liftedAt: h.liftedAt,
      liftNote: h.liftNote,
      liftedByName: this.name(h.liftedById),
    };
  }
  /** Mirrors the provider's own view (`provider/me`) of an active hide. */
  private mark(h: Hide, at: string | null) {
    const profile = this.owner(h.providerId)?.profile;
    const target = h.serviceId
      ? profile?.services.find((s) => s.id === h.serviceId)
      : profile;
    if (target) target.hiddenByModerationAt = at;
  }
  private active(providerId: string, serviceId: string | null) {
    return this.hides.find(
      (h) =>
        h.providerId === providerId && h.serviceId === serviceId && !h.liftedAt,
    );
  }
  private item(userId: string): AdminProviderItem {
    const profile = this.catalog.profiles.get(userId)!;
    const account = [...this.auth.users.values()].find(
      (u) => u.user.id === userId,
    )!;
    const hidden = this.active(profile.id, null);
    return {
      id: profile.id,
      userId,
      professionalName: profile.professionalName,
      accountName: account.user.displayName,
      email: account.user.email,
      profileActive: profile.isActive,
      accountActive: account.active,
      hidden: hidden ? this.view(hidden) : null,
      activeServices: profile.services.filter((s) => s.isActive).length,
      createdAt: "2026-12-01T00:00:00.000Z",
    };
  }
  /** What the public catalog would list (mirrors the SQL/Prisma filters). */
  listed(providerId: string) {
    const owner = this.owner(providerId);
    if (!owner || this.active(providerId, null)) return [];
    return owner.profile.services.filter(
      (s) => s.isActive && !this.active(providerId, s.id),
    );
  }
  async providers(q: string | null, page: number, pageSize: number) {
    this.check();
    const all = [...this.catalog.profiles.keys()]
      .map((userId) => this.item(userId))
      .filter(
        (p) =>
          !q ||
          p.professionalName.toLowerCase().includes(q.toLowerCase()) ||
          p.accountName.toLowerCase().includes(q.toLowerCase()),
      );
    return {
      total: all.length,
      page,
      pageSize,
      items: all.slice((page - 1) * pageSize, page * pageSize),
    };
  }
  async provider(
    providerId: string,
    adminId: string,
  ): Promise<AdminProviderDetail | null> {
    this.check();
    const owner = this.owner(providerId);
    if (!owner) return null;
    await this.admin.record({
      actorId: adminId,
      action: "PROVIDER_VIEWED",
      targetType: "PROVIDER",
      targetId: providerId,
    });
    return {
      ...this.item(owner.userId),
      bio: owner.profile.bio,
      services: owner.profile.services.map((s) => {
        const hidden = this.active(providerId, s.id);
        return {
          id: s.id,
          title: s.title,
          categoryName: s.category.name,
          isActive: s.isActive,
          categoryActive: s.category.isActive,
          hidden: hidden ? this.view(hidden) : null,
        };
      }),
      areas: owner.profile.areas.map((a) => ({
        city: a.city,
        state: a.state,
        isActive: a.isActive,
      })),
      history: this.hides
        .filter((h) => h.providerId === providerId)
        .reverse()
        .map((h) => this.view(h)),
    };
  }
  private async hide(
    providerId: string,
    serviceId: string | null,
    adminId: string,
    note: string,
  ): Promise<HideResult> {
    const owner = this.owner(providerId);
    if (!owner) return "NOT_FOUND";
    if (owner.userId === adminId) return "SELF";
    if (this.active(providerId, serviceId)) return "ALREADY_HIDDEN";
    const hide: Hide = {
      id: randomUUID(),
      providerId,
      serviceId,
      note,
      actorId: adminId,
      createdAt: new Date(Date.now() + this.hides.length).toISOString(),
      liftedAt: null,
      liftedById: null,
      liftNote: null,
    };
    this.hides.push(hide);
    this.mark(hide, hide.createdAt);
    await this.admin.record({
      actorId: adminId,
      action: serviceId ? "SERVICE_HIDDEN" : "PROVIDER_HIDDEN",
      targetType: serviceId ? "SERVICE" : "PROVIDER",
      targetId: serviceId ?? providerId,
      reason: note,
    });
    return "OK";
  }
  async hideProvider(providerId: string, adminId: string, note: string) {
    this.check();
    return this.hide(providerId, null, adminId, note);
  }
  async hideService(serviceId: string, adminId: string, note: string) {
    this.check();
    for (const profile of this.catalog.profiles.values())
      if (profile.services.some((s) => s.id === serviceId))
        return this.hide(profile.id, serviceId, adminId, note);
    return "NOT_FOUND" as const;
  }
  async liftHide(hideId: string, adminId: string, note: string) {
    this.check();
    const hide = this.hides.find((h) => h.id === hideId);
    if (!hide) return "NOT_FOUND" as const;
    if (hide.liftedAt) return "LIFTED" as const;
    Object.assign(hide, {
      liftedAt: new Date().toISOString(),
      liftedById: adminId,
      liftNote: note,
    });
    this.mark(hide, null);
    await this.admin.record({
      actorId: adminId,
      action: "CATALOG_HIDE_LIFTED",
      targetType: "CATALOG_HIDE",
      targetId: hide.id,
      reason: note,
    });
    return { providerId: hide.providerId };
  }
  async categories() {
    this.check();
    return this.catalog.categoryRows.map((c, sortOrder) => ({
      ...c,
      sortOrder,
      activeServices: [...this.catalog.profiles.values()]
        .flatMap((p) => p.services)
        .filter((s) => s.isActive && s.categoryId === c.id).length,
    }));
  }
  async setCategory(
    categoryId: string,
    adminId: string,
    active: boolean,
    note: string,
  ) {
    this.check();
    const category = this.catalog.categoryRows.find((c) => c.id === categoryId);
    if (!category) return "NOT_FOUND" as const;
    if (category.isActive === active) return "UNCHANGED" as const;
    category.isActive = active;
    await this.admin.record({
      actorId: adminId,
      action: active ? "CATEGORY_ENABLED" : "CATEGORY_DISABLED",
      targetType: "CATEGORY",
      targetId: categoryId,
      reason: note,
    });
    return "OK" as const;
  }
  async metrics(): Promise<AdminMetrics> {
    this.check();
    const users = [...this.auth.users.values()];
    return {
      generatedAt: new Date().toISOString(),
      accounts: {
        total: users.length,
        active: users.filter((u) => u.active).length,
        suspended: 0,
      },
      providers: {
        total: this.catalog.profiles.size,
        hidden: this.hides.filter((h) => !h.serviceId && !h.liftedAt).length,
      },
      services: {
        hidden: this.hides.filter((h) => h.serviceId && !h.liftedAt).length,
      },
      categories: {
        total: this.catalog.categoryRows.length,
        inactive: this.catalog.categoryRows.filter((c) => !c.isActive).length,
      },
      reports: { open: 0, inReview: 0, decidedLast7Days: 0 },
      appeals: { open: 0 },
      requests: { createdLast7Days: 0, completedLast7Days: 0 },
    };
  }
}
