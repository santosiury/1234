import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module";
import { PersistenceModule } from "../persistence/persistence.module";
import { AdminController } from "./admin.controller";
import { AdminGuard } from "./admin.guard";
import { AdminRateGuard } from "./admin-rate.guard";
import { AdminRepository } from "./admin.repository";
import { AdminService } from "./admin.service";
import { PrismaAdminRepository } from "./prisma-admin.repository";
@Module({
  imports: [AuthModule, PersistenceModule],
  providers: [
    AdminService,
    AdminGuard,
    AdminRateGuard,
    { provide: AdminRepository, useClass: PrismaAdminRepository },
  ],
  controllers: [AdminController],
  exports: [AdminService, AdminGuard, AdminRateGuard],
})
export class AdminModule {}
