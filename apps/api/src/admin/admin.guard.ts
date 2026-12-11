import {
  CanActivate,
  ExecutionContext,
  Inject,
  Injectable,
  createParamDecorator,
} from "@nestjs/common";
import type { AdminProfile } from "@omini/shared";
import type { AuthRequest } from "../auth/auth.guard";
import { AdminService, adminRequired } from "./admin.service";
export interface AdminRequest extends AuthRequest {
  admin?: AdminProfile;
}
/** Runs after AccessGuard; client/provider profiles never imply admin access. */
@Injectable()
export class AdminGuard implements CanActivate {
  constructor(@Inject(AdminService) private readonly admins: AdminService) {}
  async canActivate(context: ExecutionContext) {
    const req = context.switchToHttp().getRequest<AdminRequest>();
    if (!req.authUser) throw adminRequired();
    req.admin = await this.admins.requireAdmin(req.authUser.id);
    return true;
  }
}
export const CurrentAdmin = createParamDecorator(
  (_data: unknown, context: ExecutionContext): AdminProfile =>
    context.switchToHttp().getRequest<AdminRequest>().admin!,
);
