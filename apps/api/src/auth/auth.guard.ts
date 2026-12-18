import {
  CanActivate,
  ExecutionContext,
  Inject,
  Injectable,
} from "@nestjs/common";
import { createParamDecorator } from "@nestjs/common";
import type { AuthUser } from "@omini/shared";
import { AuthService, expired } from "./auth.service";
import { ApiError } from "../api-error";
export interface AuthRequest {
  headers: { authorization?: string };
  ip?: string;
  body?: unknown;
  authUser?: AuthUser;
}
@Injectable()
export class AccessGuard implements CanActivate {
  constructor(@Inject(AuthService) private readonly auth: AuthService) {}
  async canActivate(context: ExecutionContext) {
    const req = context.switchToHttp().getRequest<AuthRequest>();
    const header = req.headers.authorization;
    if (
      !header ||
      header.length > 4096 ||
      !/^Bearer [A-Za-z0-9._-]+$/.test(header)
    )
      throw expired();
    req.authUser = await this.auth.authenticate(header.slice(7));
    return true;
  }
}
/**
 * Public routes that personalise results when a valid session is present
 * (e.g. hiding blocked accounts). A missing or expired token is anonymous;
 * other failures propagate so a security filter never silently fails open.
 */
@Injectable()
export class OptionalAccessGuard implements CanActivate {
  constructor(@Inject(AuthService) private readonly auth: AuthService) {}
  async canActivate(context: ExecutionContext) {
    const req = context.switchToHttp().getRequest<AuthRequest>();
    const header = req.headers.authorization;
    if (
      !header ||
      header.length > 4096 ||
      !/^Bearer [A-Za-z0-9._-]+$/.test(header)
    )
      return true;
    try {
      req.authUser = await this.auth.authenticate(header.slice(7));
    } catch (error) {
      if (!(error instanceof ApiError && error.getStatus() === 401))
        throw error;
    }
    return true;
  }
}
export const OptionalUser = createParamDecorator(
  (_data: unknown, context: ExecutionContext): AuthUser | undefined =>
    context.switchToHttp().getRequest<AuthRequest>().authUser,
);
export const CurrentUser = createParamDecorator(
  (_data: unknown, context: ExecutionContext): AuthUser =>
    context.switchToHttp().getRequest<AuthRequest>().authUser!,
);
