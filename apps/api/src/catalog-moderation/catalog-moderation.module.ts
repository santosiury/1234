import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module";
import { AdminModule } from "../admin/admin.module";
import { PersistenceModule } from "../persistence/persistence.module";
import { CatalogModerationController } from "./catalog-moderation.controller";
import { CatalogModerationRepository } from "./catalog-moderation.repository";
import { CatalogModerationService } from "./catalog-moderation.service";
import { PrismaCatalogModerationRepository } from "./prisma-catalog-moderation.repository";
@Module({
  imports: [AuthModule, AdminModule, PersistenceModule],
  providers: [
    CatalogModerationService,
    {
      provide: CatalogModerationRepository,
      useClass: PrismaCatalogModerationRepository,
    },
  ],
  controllers: [CatalogModerationController],
})
export class CatalogModerationModule {}
