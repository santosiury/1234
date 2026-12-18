import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module";
import { AdminModule } from "../admin/admin.module";
import { AdminModerationController } from "./admin-moderation.controller";
import { AdminModerationRepository } from "./admin-moderation.repository";
import { AdminModerationService } from "./admin-moderation.service";
import { PrismaAdminModerationRepository } from "./prisma-admin-moderation.repository";
import { PersistenceModule } from "../persistence/persistence.module";
import { ModerationController } from "./moderation.controller";
import { ModerationRateGuard } from "./moderation-rate.guard";
import { ModerationRepository } from "./moderation.repository";
import { ModerationService } from "./moderation.service";
import { PrismaModerationRepository } from "./prisma-moderation.repository";
@Module({
  imports: [AuthModule, AdminModule, PersistenceModule],
  providers: [
    ModerationService,
    ModerationRateGuard,
    { provide: ModerationRepository, useClass: PrismaModerationRepository },
    AdminModerationService,
    {
      provide: AdminModerationRepository,
      useClass: PrismaAdminModerationRepository,
    },
  ],
  controllers: [ModerationController, AdminModerationController],
})
export class ModerationModule {}
