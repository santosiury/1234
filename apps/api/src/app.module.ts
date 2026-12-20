import { ModerationModule } from "./moderation/moderation.module";
import { FinanceModule } from "./finance/finance.module";
import { CatalogModerationModule } from "./catalog-moderation/catalog-moderation.module";
import { FraudSignalsModule } from "./fraud-signals/fraud-signals.module";
import { AdminModule } from "./admin/admin.module";
import { ReviewsModule } from "./reviews/reviews.module";
import { ContactModule } from "./contact/contact.module";
import { RequestsModule } from "./requests/requests.module";
import { MarketplaceModule } from "./marketplace/marketplace.module";
import { AuthModule } from "./auth/auth.module";
import { Module } from "@nestjs/common";
import { ConfigModule } from "@nestjs/config";
import { HealthModule } from "./health/health.module";
import { PersistenceModule } from "./persistence/persistence.module";
import { validateEnvironment } from "./config";
@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      ignoreEnvFile: process.env.NODE_ENV === "test",
      validate: validateEnvironment,
    }),
    HealthModule,
    PersistenceModule,
    AuthModule,
    MarketplaceModule,
    RequestsModule,
    ContactModule,
    ReviewsModule,
    AdminModule,
    ModerationModule,
    CatalogModerationModule,
    FraudSignalsModule,
    FinanceModule,
  ],
})
export class AppModule {}
