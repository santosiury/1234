import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module";
import { AdminModule } from "../admin/admin.module";
import { PersistenceModule } from "../persistence/persistence.module";
import { FraudSignalsController } from "./fraud-signals.controller";
import { FraudSignalsRepository } from "./fraud-signals.repository";
import { FraudSignalsService } from "./fraud-signals.service";
import { PrismaFraudSignalsRepository } from "./prisma-fraud-signals.repository";
@Module({
  imports: [AuthModule, AdminModule, PersistenceModule],
  providers: [
    FraudSignalsService,
    { provide: FraudSignalsRepository, useClass: PrismaFraudSignalsRepository },
  ],
  controllers: [FraudSignalsController],
})
export class FraudSignalsModule {}
