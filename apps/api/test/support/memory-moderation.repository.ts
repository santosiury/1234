import { randomUUID } from "node:crypto";
import type { BlockView, ReportView, RequestStatus } from "@omini/shared";
import {
  ModerationRepository,
  type NewReport,
} from "../../src/moderation/moderation.repository";
import type { MemoryMarketplaceRepository } from "./memory-marketplace.repository";
import type { MemoryRequestsRepository } from "./memory-requests.repository";
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
// Test double only: production uses SQL Server through PrismaModerationRepository.
export class MemoryModerationRepository extends ModerationRepository {
  reports: (NewReport & ReportView & { events: string[] })[] = [];
  blocks: {
    id: string;
    blockerId: string;
    blockedId: string;
    name: string;
    createdAt: string;
    removedAt: string | null;
  }[] = [];
  fail = false;
  constructor(
    private readonly catalog: MemoryMarketplaceRepository,
    private readonly requests: MemoryRequestsRepository,
  ) {
    super();
    // The catalog and request creation see the same blocks.
    catalog.isBlocked = requests.isBlocked = (a, b) => this.isBlocked(a, b);
  }
  isBlocked(a: string, b: string) {
    return this.blocks.some(
      (x) =>
        !x.removedAt &&
        ((same(x.blockerId, a) && same(x.blockedId, b)) ||
          (same(x.blockerId, b) && same(x.blockedId, a))),
    );
  }
  private check() {
    if (this.fail) throw Error("database offline");
  }
  async providerTarget(profileId: string) {
    this.check();
    const entry = [...this.catalog.profiles.entries()].find(
      ([, p]) => p.id === profileId,
    );
    return entry ? { userId: entry[0], name: entry[1].professionalName } : null;
  }
  async requestTarget(requestId: string) {
    this.check();
    const row = this.requests.rows.get(requestId);
    return row
      ? {
          clientUserId: row.clientUserId,
          providerUserId: row.providerUserId,
          clientName: row.clientNameSnapshot,
          providerName: row.providerNameSnapshot,
          status: row.status as RequestStatus,
        }
      : null;
  }
  async reportsSince(reporterId: string, since: Date) {
    this.check();
    return this.reports.filter(
      (r) => same(r.reporterId, reporterId) && new Date(r.createdAt) >= since,
    ).length;
  }
  async createReport(input: NewReport) {
    this.check();
    if (
      this.reports.some(
        (r) =>
          same(r.reporterId, input.reporterId) &&
          r.targetType === input.targetType &&
          same(r.targetId, input.targetId) &&
          (r.status === "OPEN" || r.status === "IN_REVIEW"),
      )
    )
      return "DUPLICATE" as const;
    const view: ReportView = {
      id: randomUUID(),
      targetType: input.targetType,
      targetName: input.targetName,
      reason: input.reason,
      status: "OPEN",
      createdAt: new Date().toISOString(),
      resolvedAt: null,
    };
    this.reports.push({ ...input, ...view, events: ["CREATED"] });
    return view;
  }
  async myReports(userId: string, page: number, pageSize: number) {
    this.check();
    const mine = this.reports
      .filter((r) => same(r.reporterId, userId))
      .reverse()
      .map((r): ReportView => ({
        id: r.id,
        targetType: r.targetType,
        targetName: r.targetName,
        reason: r.reason,
        status: r.status,
        createdAt: r.createdAt,
        resolvedAt: r.resolvedAt,
      }));
    return {
      items: mine.slice((page - 1) * pageSize, page * pageSize),
      total: mine.length,
      page,
      pageSize,
    };
  }
  async activeBlocks(blockerId: string) {
    this.check();
    return this.blocks
      .filter((b) => same(b.blockerId, blockerId) && !b.removedAt)
      .reverse()
      .map((b): BlockView => ({
        id: b.id,
        name: b.name,
        createdAt: b.createdAt,
      }));
  }
  async block(blockerId: string, blockedId: string, name: string) {
    this.check();
    const existing = this.blocks.find(
      (b) =>
        same(b.blockerId, blockerId) &&
        same(b.blockedId, blockedId) &&
        !b.removedAt,
    );
    const row = existing ?? {
      id: randomUUID(),
      blockerId,
      blockedId,
      name,
      createdAt: new Date().toISOString(),
      removedAt: null,
    };
    if (!existing) this.blocks.push(row);
    return { id: row.id, name: row.name, createdAt: row.createdAt };
  }
  async unblock(blockerId: string, blockId: string) {
    this.check();
    const row = this.blocks.find(
      (b) => b.id === blockId && same(b.blockerId, blockerId) && !b.removedAt,
    );
    if (!row) return false;
    row.removedAt = new Date().toISOString();
    return true;
  }
}
