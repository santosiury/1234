import { randomUUID } from "node:crypto";
import type {
  AdminSanctionView,
  AdminUserSummary,
  AppealStatus,
  ReportStatus,
  SanctionKind,
  SanctionReason,
} from "@omini/shared";
import { normalizeAccountEmail } from "@omini/shared";
import {
  AdminModerationRepository,
  type DecisionCommand,
  type DecisionResult,
  type SanctionCommand,
} from "../../src/moderation/admin-moderation.repository";
import { SanctionsRepository } from "../../src/sanctions/sanctions.repository";
import type { MemoryAdminRepository } from "./memory-admin.repository";
import type { MemoryAuthRepository } from "./memory-auth.repository";
import type { MemoryMarketplaceRepository } from "./memory-marketplace.repository";
import type { MemoryModerationRepository } from "./memory-moderation.repository";
import type { MemoryRequestsRepository } from "./memory-requests.repository";
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const DAY_MS = 24 * 60 * 60 * 1000;
interface SanctionRow {
  id: string;
  userId: string;
  kind: SanctionKind;
  reason: SanctionReason;
  note: string;
  reportId: string | null;
  actorId: string;
  createdAt: Date;
  endsAt: Date | null;
  acknowledgedAt: Date | null;
  liftedAt: Date | null;
  liftedById: string | null;
  liftNote: string | null;
}
interface AppealRow {
  id: string;
  sanctionId: string;
  userId: string;
  message: string;
  status: AppealStatus;
  createdAt: Date;
  decidedById: string | null;
  decisionNote: string | null;
}
// Test doubles only: production uses SQL Server (Prisma*Repository).
export class MemorySanctionsStore {
  sanctions: SanctionRow[] = [];
  appeals: AppealRow[] = [];
  exclusions: { requestId: string; direction: string; reportId: string }[] = [];
  removals: { userId: string; previousValue: string; reportId: string }[] = [];
  fail = false;
  constructor(
    readonly auth: MemoryAuthRepository,
    readonly admin: MemoryAdminRepository,
    readonly moderation: MemoryModerationRepository,
    readonly catalog: MemoryMarketplaceRepository,
    readonly requests: MemoryRequestsRepository,
  ) {}
  check() {
    if (this.fail) throw Error("database offline");
  }
  account(userId: string) {
    return [...this.auth.users.values()].find((r) => same(r.user.id, userId));
  }
  setActive(userId: string, active: boolean) {
    this.account(userId)!.active = active;
    if (!active)
      for (const s of this.auth.sessions.values())
        if (same(s.user.id, userId)) s.revoked = true;
  }
  /** Same rule as SQL: an expired suspension is lifted on the next look. */
  inForce(userId: string, now = new Date()) {
    const row = this.sanctions.find(
      (s) => same(s.userId, userId) && s.kind === "SUSPENSION" && !s.liftedAt,
    );
    if (!row) return null;
    if (row.endsAt && row.endsAt <= now) {
      row.liftedAt = now;
      this.setActive(userId, true);
      return "LIFTED" as const;
    }
    return row;
  }
  view(row: SanctionRow): AdminSanctionView {
    const appeal = this.appeals.find((a) => a.sanctionId === row.id);
    return {
      id: row.id,
      kind: row.kind,
      reason: row.reason,
      note: row.note,
      createdAt: row.createdAt.toISOString(),
      endsAt: row.endsAt?.toISOString() ?? null,
      acknowledgedAt: row.acknowledgedAt?.toISOString() ?? null,
      liftedAt: row.liftedAt?.toISOString() ?? null,
      liftNote: row.liftNote,
      reportId: row.reportId,
      appeal: appeal
        ? {
            id: appeal.id,
            status: appeal.status,
            message: appeal.message,
            createdAt: appeal.createdAt.toISOString(),
          }
        : null,
    };
  }
  summary(userId: string): AdminUserSummary | null {
    const record = this.account(userId);
    if (!record) return null;
    return {
      id: record.user.id,
      displayName: record.user.displayName,
      email: record.user.email,
      isActive: record.active,
      createdAt: new Date(0).toISOString(),
      providerName:
        this.catalog.profiles.get(record.user.id)?.professionalName ?? null,
      reportsReceived: this.moderation.reports.filter((r) =>
        same(r.subjectUserId, userId),
      ).length,
      sanctions: this.sanctions
        .filter((s) => same(s.userId, userId))
        .reverse()
        .map((s) => this.view(s)),
    };
  }
  apply(
    userId: string,
    adminId: string,
    command: SanctionCommand,
    note: string,
    reportId: string | null,
  ) {
    const now = new Date();
    if (command.kind === "SUSPENSION") {
      const current = this.inForce(userId, now);
      if (current && current !== "LIFTED") return "ALREADY_SUSPENDED" as const;
    }
    const row: SanctionRow = {
      id: randomUUID(),
      userId,
      kind: command.kind,
      reason: command.reason,
      note,
      reportId,
      actorId: adminId,
      createdAt: now,
      endsAt:
        command.kind === "SUSPENSION" && command.days
          ? new Date(now.getTime() + command.days * DAY_MS)
          : null,
      acknowledgedAt: null,
      liftedAt: null,
      liftedById: null,
      liftNote: null,
    };
    this.sanctions.push(row);
    if (command.kind === "SUSPENSION") this.setActive(userId, false);
    return row;
  }
  lift(row: SanctionRow, adminId: string, note: string) {
    row.liftedAt = new Date();
    row.liftedById = adminId;
    row.liftNote = note;
    if (row.kind === "SUSPENSION") this.setActive(row.userId, true);
  }
}
export class MemorySanctionsRepository extends SanctionsRepository {
  constructor(private readonly store: MemorySanctionsStore) {
    super();
  }
  async suspension(userId: string) {
    this.store.check();
    const row = this.store.inForce(userId);
    if (!row || row === "LIFTED") return row;
    const appeal = this.store.appeals.find((a) => a.sanctionId === row.id);
    return {
      id: row.id,
      reason: row.reason,
      createdAt: row.createdAt,
      endsAt: row.endsAt,
      appeal: appeal
        ? { status: appeal.status, createdAt: appeal.createdAt }
        : null,
    };
  }
  async appeal(userId: string, sanctionId: string, message: string) {
    this.store.check();
    const row = this.store.inForce(userId);
    if (!row || row === "LIFTED" || !same(row.id, sanctionId))
      return "UNAVAILABLE" as const;
    if (this.store.appeals.some((a) => a.sanctionId === row.id))
      return "EXISTS" as const;
    this.store.appeals.push({
      id: randomUUID(),
      sanctionId: row.id,
      userId,
      message,
      status: "OPEN",
      createdAt: new Date(),
      decidedById: null,
      decisionNote: null,
    });
    return "CREATED" as const;
  }
  async notices(userId: string) {
    this.store.check();
    return this.store.sanctions
      .filter(
        (s) =>
          same(s.userId, userId) &&
          s.kind === "WARNING" &&
          !s.acknowledgedAt &&
          !s.liftedAt,
      )
      .map((s) => ({
        id: s.id,
        reason: s.reason,
        createdAt: s.createdAt.toISOString(),
      }));
  }
  async acknowledge(userId: string, sanctionId: string) {
    this.store.check();
    const row = this.store.sanctions.find(
      (s) =>
        same(s.id, sanctionId) &&
        same(s.userId, userId) &&
        s.kind === "WARNING" &&
        !s.acknowledgedAt,
    );
    if (!row) return false;
    row.acknowledgedAt = new Date();
    return true;
  }
}
export class MemoryAdminModerationRepository extends AdminModerationRepository {
  constructor(private readonly store: MemorySanctionsStore) {
    super();
  }
  private get reportsList() {
    return this.store.moderation.reports;
  }
  private audit(
    actorId: string,
    action: Parameters<MemoryAdminRepository["record"]>[0]["action"],
    targetType: Parameters<MemoryAdminRepository["record"]>[0]["targetType"],
    targetId: string,
    reason: string | null = null,
  ) {
    return this.store.admin.record({
      actorId,
      action,
      targetType,
      targetId,
      reason,
    });
  }
  private name(userId: string) {
    return this.store.account(userId)?.user.displayName ?? "?";
  }
  async reports(status: ReportStatus | null, page: number, pageSize: number) {
    this.store.check();
    const all = this.reportsList.filter((r) => !status || r.status === status);
    return {
      total: all.length,
      page,
      pageSize,
      items: all.slice((page - 1) * pageSize, page * pageSize).map((r) => ({
        id: r.id,
        targetType: r.targetType,
        reason: r.reason,
        status: r.status,
        reporterName: this.name(r.reporterId),
        subjectName: this.name(r.subjectUserId),
        subjectUserId: r.subjectUserId,
        createdAt: r.createdAt,
        resolvedAt: r.resolvedAt,
      })),
    };
  }
  async reportCase(reportId: string, adminId: string) {
    this.store.check();
    const r = this.reportsList.find((x) => same(x.id, reportId));
    if (!r) return null;
    const q =
      r.targetType === "PROVIDER"
        ? null
        : (this.store.requests.rows.get(r.targetId) ?? null);
    const direction =
      q && same(q.clientUserId, r.reporterId)
        ? "PROVIDER_TO_CLIENT"
        : "CLIENT_TO_PROVIDER";
    await this.audit(adminId, "REPORT_VIEWED", "REPORT", r.id);
    return {
      id: r.id,
      targetType: r.targetType,
      targetId: r.targetId,
      reason: r.reason,
      details: r.details,
      status: r.status,
      reporterName: this.name(r.reporterId),
      subjectName: this.name(r.subjectUserId),
      subjectUserId: r.subjectUserId,
      createdAt: r.createdAt,
      resolvedAt: r.resolvedAt,
      events: r.events.map((action) => ({
        action,
        fromStatus: null,
        toStatus: r.status,
        note: null,
        actorName: "?",
        createdAt: r.createdAt,
      })),
      subject: this.store.summary(r.subjectUserId)!,
      request: q
        ? {
            id: q.id,
            status: q.status,
            serviceTitle: q.serviceTitleSnapshot,
            createdAt: new Date(0).toISOString(),
            completedAt: null,
            subjectRating: null,
            excluded: this.store.exclusions.some(
              (x) => same(x.requestId, q.id) && x.direction === direction,
            ),
          }
        : null,
      subjectBio: this.store.catalog.profiles.get(r.subjectUserId)?.bio ?? null,
    };
  }
  async claim(reportId: string, adminId: string) {
    this.store.check();
    const r = this.reportsList.find((x) => same(x.id, reportId));
    if (!r) return "NOT_FOUND" as const;
    if (r.status === "UPHELD" || r.status === "DISMISSED")
      return "RESOLVED" as const;
    if (same(r.reporterId, adminId) || same(r.subjectUserId, adminId))
      return "SELF" as const;
    r.status = "IN_REVIEW";
    r.events.push("CLAIMED");
    await this.audit(adminId, "REPORT_CLAIMED", "REPORT", r.id);
    return "OK" as const;
  }
  async decide(c: DecisionCommand): Promise<DecisionResult> {
    this.store.check();
    const r = this.reportsList.find((x) => same(x.id, c.reportId));
    if (!r) return "NOT_FOUND";
    if (r.status === "UPHELD" || r.status === "DISMISSED") return "RESOLVED";
    if (same(r.reporterId, c.adminId) || same(r.subjectUserId, c.adminId))
      return "SELF";
    // Validate everything before mutating: SQL rolls back as one transaction.
    const profile = this.store.catalog.profiles.get(r.subjectUserId);
    if (c.outcome === "UPHELD" && c.removeBio && !profile?.bio) return "NO_BIO";
    if (c.outcome === "UPHELD" && c.sanction?.kind === "SUSPENSION") {
      const current = this.store.inForce(r.subjectUserId);
      if (current && current !== "LIFTED") return "ALREADY_SUSPENDED";
    }
    r.status = c.outcome;
    r.resolvedAt = new Date().toISOString();
    r.events.push("DECIDED");
    await this.audit(c.adminId, "REPORT_DECIDED", "REPORT", r.id, c.note);
    if (c.outcome !== "UPHELD") return "OK";
    const q =
      r.targetType === "PROVIDER"
        ? null
        : this.store.requests.rows.get(r.targetId);
    if (q) {
      const direction = same(q.clientUserId, r.reporterId)
        ? "PROVIDER_TO_CLIENT"
        : "CLIENT_TO_PROVIDER";
      if (
        !this.store.exclusions.some(
          (x) => same(x.requestId, q.id) && x.direction === direction,
        )
      ) {
        this.store.exclusions.push({
          requestId: q.id,
          direction,
          reportId: r.id,
        });
        await this.audit(c.adminId, "REVIEW_EXCLUDED", "REQUEST", q.id);
      }
    }
    if (c.sanction) {
      const row = this.store.apply(
        r.subjectUserId,
        c.adminId,
        c.sanction,
        c.note,
        r.id,
      );
      if (typeof row !== "string")
        await this.audit(
          c.adminId,
          "SANCTION_APPLIED",
          "SANCTION",
          row.id,
          c.note,
        );
    }
    if (c.removeBio && profile?.bio) {
      this.store.removals.push({
        userId: r.subjectUserId,
        previousValue: profile.bio,
        reportId: r.id,
      });
      profile.bio = null;
      await this.audit(
        c.adminId,
        "BIO_REMOVED",
        "PROVIDER",
        profile.id,
        c.note,
      );
    }
    return "OK";
  }
  async user(query: { id: string } | { email: string }, adminId: string) {
    this.store.check();
    const record =
      "id" in query
        ? this.store.account(query.id)
        : [...this.store.auth.users.values()].find(
            (r) =>
              normalizeAccountEmail(r.user.email) ===
              normalizeAccountEmail(query.email),
          );
    if (!record) return null;
    await this.audit(adminId, "USER_VIEWED", "USER", record.user.id);
    return this.store.summary(record.user.id);
  }
  async sanction(
    userId: string,
    adminId: string,
    command: SanctionCommand & { note: string },
  ) {
    this.store.check();
    if (same(userId, adminId)) return "SELF" as const;
    if (!this.store.account(userId)) return "NOT_FOUND" as const;
    const row = this.store.apply(userId, adminId, command, command.note, null);
    if (row === "ALREADY_SUSPENDED") return row;
    await this.audit(
      adminId,
      "SANCTION_APPLIED",
      "SANCTION",
      row.id,
      command.note,
    );
    return "OK" as const;
  }
  async lift(sanctionId: string, adminId: string, note: string) {
    this.store.check();
    const row = this.store.sanctions.find((s) => same(s.id, sanctionId));
    if (!row) return "NOT_FOUND" as const;
    if (row.liftedAt) return "LIFTED" as const;
    this.store.lift(row, adminId, note);
    await this.audit(adminId, "SANCTION_LIFTED", "SANCTION", row.id, note);
    return { userId: row.userId };
  }
  async appeals(status: AppealStatus | null, page: number, pageSize: number) {
    this.store.check();
    const all = this.store.appeals.filter(
      (a) => !status || a.status === status,
    );
    return {
      total: all.length,
      page,
      pageSize,
      items: all.slice((page - 1) * pageSize, page * pageSize).map((a) => {
        const s = this.store.sanctions.find((x) => x.id === a.sanctionId)!;
        return {
          id: a.id,
          sanctionId: a.sanctionId,
          userId: a.userId,
          userName: this.name(a.userId),
          message: a.message,
          status: a.status,
          createdAt: a.createdAt.toISOString(),
          sanction: {
            kind: s.kind,
            reason: s.reason,
            note: s.note,
            createdAt: s.createdAt.toISOString(),
            endsAt: s.endsAt?.toISOString() ?? null,
          },
        };
      }),
    };
  }
  async decideAppeal(
    appealId: string,
    adminId: string,
    accept: boolean,
    note: string,
  ) {
    this.store.check();
    const a = this.store.appeals.find((x) => same(x.id, appealId));
    if (!a) return "NOT_FOUND" as const;
    if (a.status !== "OPEN") return "DECIDED" as const;
    if (same(a.userId, adminId)) return "SELF" as const;
    a.status = accept ? "ACCEPTED" : "REJECTED";
    a.decidedById = adminId;
    a.decisionNote = note;
    await this.audit(adminId, "APPEAL_DECIDED", "APPEAL", a.id, note);
    const s = this.store.sanctions.find((x) => x.id === a.sanctionId)!;
    if (accept && !s.liftedAt) {
      this.store.lift(s, adminId, note);
      await this.audit(adminId, "SANCTION_LIFTED", "SANCTION", s.id, note);
    }
    return { userId: a.userId };
  }
}
