import {
  REPORT_REASONS,
  REPORT_STATUSES,
  REPORT_TARGETS,
  SANCTION_REASONS,
  type AccountNotice,
  type BlockInput,
  type BlockView,
  type ReportInput,
  type ReportView,
  type ReportsPage,
} from "@omini/shared";
import { AuthFailure } from "../auth/api";
import type { SessionManager } from "../auth/session-manager";
import { MarketplaceHttp } from "../marketplace/api";
const record = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === "object";
const text = (v: unknown): v is string => typeof v === "string";
function report(v: unknown): v is ReportView {
  return (
    record(v) &&
    text(v.id) &&
    text(v.targetName) &&
    text(v.createdAt) &&
    (v.resolvedAt === null || text(v.resolvedAt)) &&
    (REPORT_TARGETS as readonly unknown[]).includes(v.targetType) &&
    (REPORT_REASONS as readonly unknown[]).includes(v.reason) &&
    (REPORT_STATUSES as readonly unknown[]).includes(v.status)
  );
}
function notice(v: unknown): v is AccountNotice {
  return (
    record(v) &&
    text(v.id) &&
    text(v.createdAt) &&
    (SANCTION_REASONS as readonly unknown[]).includes(v.reason)
  );
}
function block(v: unknown): v is BlockView {
  return record(v) && text(v.id) && text(v.name) && text(v.createdAt);
}
function reportPage(v: unknown): v is ReportsPage {
  return (
    record(v) &&
    Array.isArray(v.items) &&
    v.items.every(report) &&
    Number.isInteger(v.total) &&
    Number.isInteger(v.page) &&
    Number.isInteger(v.pageSize)
  );
}
function parse<T>(value: unknown, valid: (v: unknown) => v is T): T {
  if (!valid(value))
    throw new AuthFailure(
      502,
      "INVALID_RESPONSE",
      "Resposta inesperada. Tente novamente.",
    );
  return value;
}
/** Reports, review disputes and blocks of the signed-in account. */
export class ModerationApi {
  constructor(
    private readonly manager: SessionManager,
    private readonly http = new MarketplaceHttp(undefined, "requests"),
    private readonly ownerId = manager.state.user?.id,
    private readonly generation = manager.state.entryRevision ?? 0,
  ) {}
  private call<T>(
    path: string,
    valid: (v: unknown) => v is T,
    method = "GET",
    body?: unknown,
  ): Promise<T> {
    return this.manager.request(async (token) => {
      const check = () => {
        if (
          this.manager.state.user?.id !== this.ownerId ||
          (this.manager.state.entryRevision ?? 0) !== this.generation
        )
          throw new AuthFailure(
            403,
            "ACCOUNT_CHANGED",
            "A conta mudou. Abra esta tela novamente.",
          );
      };
      check();
      const value = await this.http.request(path, method, body, token);
      check();
      return parse(value, valid);
    });
  }
  report(input: ReportInput) {
    return this.call("reports", report, "POST", input);
  }
  mine(page = 1) {
    return this.call(`reports/mine?page=${page}&pageSize=20`, reportPage);
  }
  blocks() {
    return this.call(
      "blocks",
      (v): v is BlockView[] => Array.isArray(v) && v.every(block),
    );
  }
  block(input: BlockInput) {
    return this.call("blocks", block, "POST", input);
  }
  /** Warnings the account has not seen yet. */
  notices() {
    return this.call(
      "notices",
      (v): v is AccountNotice[] => Array.isArray(v) && v.every(notice),
    );
  }
  acknowledge(id: string) {
    return this.call(
      `notices/${encodeURIComponent(id)}/ack`,
      (v): v is undefined | null => v === undefined || v === null,
      "POST",
      {},
    );
  }
  unblock(id: string) {
    return this.call(
      `blocks/${encodeURIComponent(id)}`,
      (v): v is null => v === null,
      "DELETE",
    );
  }
}
