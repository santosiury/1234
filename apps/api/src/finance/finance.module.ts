import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module";
import { PersistenceModule } from "../persistence/persistence.module";
import { FinanceController } from "./finance.controller";
import { FinanceEnabledGuard, FinanceRateGuard } from "./finance.guards";
import { FinanceRepository } from "./finance.repository";
import { FinanceService } from "./finance.service";
import { PrismaFinanceRepository } from "./prisma-finance.repository";

/** Phase 3.4: isolated module; it imports nothing from the requests module. */
@Module({
  imports: [AuthModule, PersistenceModule],
  controllers: [FinanceController],
  providers: [
    FinanceService,
    FinanceEnabledGuard,
    FinanceRateGuard,
    { provide: FinanceRepository, useClass: PrismaFinanceRepository },
  ],
})
export class FinanceModule {}
