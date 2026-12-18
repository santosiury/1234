import { Inject, Injectable } from "@nestjs/common";
import { FRAUD_SIGNAL_RULES } from "@omini/shared";
import { PrismaService } from "../persistence/prisma.service";
import { dbNow } from "../sanctions/prisma-sanctions.repository";
import { sharedPhoneGroups } from "./fraud-signals";
import { FraudSignalsRepository } from "./fraud-signals.repository";
const DAY_MS = 24 * 60 * 60 * 1000;
const person = {
  select: { id: true, displayName: true, createdAt: true, isActive: true },
} as const;
const reviewSelect = {
  id: true,
  requestId: true,
  rating: true,
  submittedAt: true,
  author: person,
  subject: person,
} as const;
/** Only SELECTs: computing signals never writes (the audit row is separate). */
@Injectable()
export class PrismaFraudSignalsRepository extends FraudSignalsRepository {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {
    super();
  }
  async load() {
    const orm = this.prisma.orm();
    const now = await dbNow(orm);
    const since = new Date(
      now.getTime() - FRAUD_SIGNAL_RULES.windowDays * DAY_MS,
    );
    const phones = (
      await orm.user.findMany({
        where: { phone: { not: null } },
        select: { ...person.select, phone: true },
      })
    ).map((row) => ({ ...row, phone: row.phone! }));
    const grouped = sharedPhoneGroups(phones).flatMap(([, rows]) =>
      rows.map((r) => r.id),
    );
    const sharedPhoneReviews = grouped.length
      ? await orm.participantReview.findMany({
          where: {
            authorUserId: { in: grouped },
            subjectUserId: { in: grouped },
          },
          select: reviewSelect,
        })
      : [];
    const reviews = await orm.participantReview.findMany({
      where: { submittedAt: { gte: since } },
      select: reviewSelect,
    });
    const completions = (
      await orm.serviceRequest.findMany({
        where: { status: "COMPLETED", completedAt: { gte: since } },
        select: { completedAt: true, client: person, providerUser: person },
      })
    ).map((row) => ({
      completedAt: row.completedAt!,
      client: row.client,
      provider: row.providerUser,
    }));
    return { now, phones, reviews, sharedPhoneReviews, completions };
  }
}
