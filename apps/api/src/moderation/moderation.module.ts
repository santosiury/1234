import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module";
import { PersistenceModule } from "../persistence/persistence.module";
import { ModerationController } from "./moderation.controller";
import { ModerationRateGuard } from "./moderation-rate.guard";
import { ModerationRepository } from "./moderation.repository";
import { ModerationService } from "./moderation.service";
import { PrismaModerationRepository } from "./prisma-moderation.repository";
@Module({
  imports: [AuthModule, PersistenceModule],
  providers: [
    ModerationService,
    ModerationRateGuard,
    { provide: ModerationRepository, useClass: PrismaModerationRepository },
  ],
  controllers: [ModerationController],
})
export class ModerationModule {}
