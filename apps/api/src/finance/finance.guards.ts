import {
  CanActivate,
  ExecutionContext,
  Inject,
  Injectable,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import type { AuthRequest } from "../auth/auth.guard";
import { ApiError } from "../api-error";

/**
 * With FINANCE_ENABLED off the module does not exist for clients: every route
 * answers 404 before authentication and the tables are never touched.
 */
@Injectable()
export class FinanceEnabledGuard implements CanActivate {
  constructor(@Inject(ConfigService) private readonly config: ConfigService) {}
  canActivate() {
    if (this.config.get<boolean>("FINANCE_ENABLED") !== true)
      throw new ApiError(404, "NOT_FOUND", "Recurso não encontrado.");
    return true;
  }
}

/** Per account and per IP, reads and writes counted separately (1-minute windows). */
@Injectable()
export class FinanceRateGuard implements CanActivate {
  private readonly windows = new Map<string, { count: number; until: number }>();
  canActivate(context: ExecutionContext) {
    const req = context
      .switchToHttp()
      .getRequest<AuthRequest & { method: string }>();
    const read = req.method === "GET";
    const now = Date.now();
    if (this.windows.size > 9000)
      for (const [key, value] of this.windows)
        if (value.until <= now) this.windows.delete(key);
    const kind = read ? "read" : "write";
    const keys = [
      [`${kind}:user:${req.authUser!.id}`, read ? 240 : 60],
      [`${kind}:ip:${req.ip ?? "unknown"}`, read ? 480 : 120],
    ] as const;
    for (const [key, limit] of keys) {
      const w = this.windows.get(key);
      if ((w && w.until > now && w.count >= limit) || (!w && this.windows.size >= 10000))
        throw new ApiError(
          429,
          "TOO_MANY_ATTEMPTS",
          "Muitas solicitações. Aguarde um minuto.",
          [],
          60,
        );
    }
    for (const [key] of keys) {
      const w = this.windows.get(key);
      this.windows.set(
        key,
        w && w.until > now ? { ...w, count: w.count + 1 } : { count: 1, until: now + 60000 },
      );
    }
    return true;
  }
}
