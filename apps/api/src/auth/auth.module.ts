import { Module } from "@nestjs/common";
import { JwtModule } from "@nestjs/jwt";
import { PersistenceModule } from "../persistence/persistence.module";
import { AuthRepository } from "./auth.repository";
import { PrismaAuthRepository } from "./prisma-auth.repository";
import { AuthService } from "./auth.service";
import { AuthController } from "./auth.controller";
import { PasswordService } from "./password.service";
import { AccessGuard, OptionalAccessGuard } from "./auth.guard";
import { AuthRateGuard } from "./auth-rate.guard";
import { IdentityRepository } from "./identity.repository";
import { PrismaIdentityRepository } from "./prisma-identity.repository";
import { IdentityDelivery, HttpsIdentityDelivery } from "./identity.delivery";
import { IdentityService } from "./identity.service";
import { IdentityController } from "./identity.controller";
import {
  RecoveryOutboxRepository,
  PrismaRecoveryOutboxRepository,
} from "./identity-recovery.repository";
import { IdentityRecoveryQueue } from "./identity-recovery.queue";
import { SanctionsRepository } from "../sanctions/sanctions.repository";
import { PrismaSanctionsRepository } from "../sanctions/prisma-sanctions.repository";
@Module({
  imports: [PersistenceModule, JwtModule.register({})],
  providers: [
    AuthService,
    PasswordService,
    AccessGuard,
    OptionalAccessGuard,
    AuthRateGuard,
    IdentityService,
    IdentityRecoveryQueue,
    {
      provide: RecoveryOutboxRepository,
      useClass: PrismaRecoveryOutboxRepository,
    },
    { provide: IdentityRepository, useClass: PrismaIdentityRepository },
    { provide: IdentityDelivery, useClass: HttpsIdentityDelivery },
    { provide: AuthRepository, useClass: PrismaAuthRepository },
    { provide: SanctionsRepository, useClass: PrismaSanctionsRepository },
  ],
  controllers: [AuthController, IdentityController],
  exports: [AuthService, AccessGuard, OptionalAccessGuard, SanctionsRepository],
})
export class AuthModule {}
