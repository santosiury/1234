import {
  FRAUD_SIGNAL_RULES as RULES,
  normalizeBrazilMobile,
  type AdminFraudSignals,
  type AdminSignalAccount,
} from "@omini/shared";

/** Raw rows the repository reads; everything else is computed here. */
export interface SignalAccountRow {
  id: string;
  displayName: string;
  createdAt: Date;
  isActive: boolean;
}
export interface SignalPhoneRow extends SignalAccountRow {
  phone: string;
}
export interface SignalReviewRow {
  id: string;
  requestId: string;
  rating: number;
  submittedAt: Date;
  author: SignalAccountRow;
  subject: SignalAccountRow;
}
export interface SignalCompletionRow {
  completedAt: Date;
  client: SignalAccountRow;
  provider: SignalAccountRow;
}
export interface SignalInput {
  now: Date;
  /** Accounts with a phone on file. */
  phones: SignalPhoneRow[];
  /** Reviews submitted inside the window. */
  reviews: SignalReviewRow[];
  /** Reviews (any date) whose author and subject both share a phone group. */
  sharedPhoneReviews: SignalReviewRow[];
  /** Requests completed inside the window. */
  completions: SignalCompletionRow[];
}

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const MAX_RATING = 5;

export const account = (row: SignalAccountRow): AdminSignalAccount => ({
  id: row.id,
  displayName: row.displayName,
  createdAt: row.createdAt.toISOString(),
  active: row.isActive,
});
/** Same number in any stored format ("(48) 9…", "+55 48 9…") groups together. */
export function phoneKey(phone: string) {
  return normalizeBrazilMobile(phone) ?? phone.replace(/\D/g, "");
}
const ageAt = (row: SignalAccountRow, at: Date) =>
  at.getTime() - row.createdAt.getTime();

/** Phone groups with 2+ accounts; used by the repository and the signals. */
export function sharedPhoneGroups(phones: SignalPhoneRow[]) {
  const groups = new Map<string, SignalPhoneRow[]>();
  for (const row of phones) {
    const key = phoneKey(row.phone);
    if (key.length < 8) continue;
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }
  return [...groups.entries()].filter(([, rows]) => rows.length > 1);
}

/**
 * Pure computation of the five B5 signals. Never decides anything: the result
 * only points an administrator at accounts worth a closer look.
 */
export function computeFraudSignals(input: SignalInput): AdminFraudSignals {
  const limit = <T>(rows: T[]) => rows.slice(0, RULES.listLimit);
  const groups = sharedPhoneGroups(input.phones);
  const groupOf = new Map<string, string>();
  for (const [key, rows] of groups)
    for (const row of rows) groupOf.set(row.id, key);

  const sharedPhones = groups
    .map(([key, rows]) => ({
      phoneEnding: key.slice(-4),
      accounts: [...rows]
        .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
        .map(account),
    }))
    .sort((a, b) => b.accounts.length - a.accounts.length);

  const sharedPhoneReviews = input.sharedPhoneReviews
    .filter(
      (r) =>
        groupOf.has(r.author.id) &&
        groupOf.get(r.author.id) === groupOf.get(r.subject.id),
    )
    .sort((a, b) => b.submittedAt.getTime() - a.submittedAt.getTime())
    .map((r) => ({
      reviewId: r.id,
      requestId: r.requestId,
      author: account(r.author),
      subject: account(r.subject),
      submittedAt: r.submittedAt.toISOString(),
    }));

  const pairs = new Map<string, SignalCompletionRow[]>();
  for (const row of input.completions) {
    const key = `${row.client.id}:${row.provider.id}`;
    pairs.set(key, [...(pairs.get(key) ?? []), row]);
  }
  const frequentPairs = [];
  for (const rows of pairs.values()) {
    rows.sort((a, b) => a.completedAt.getTime() - b.completedAt.getTime());
    // Largest group of completions that fits inside one 7-day span.
    let best = { from: 0, to: -1 };
    for (let from = 0, to = 0; to < rows.length; to++) {
      while (
        rows[to].completedAt.getTime() - rows[from].completedAt.getTime() >
        RULES.pairWindowDays * DAY_MS
      )
        from++;
      if (to - from > best.to - best.from) best = { from, to };
    }
    const count = best.to - best.from + 1;
    if (count >= RULES.pairCompletions)
      frequentPairs.push({
        client: account(rows[0].client),
        provider: account(rows[0].provider),
        completed: count,
        firstCompletedAt: rows[best.from].completedAt.toISOString(),
        lastCompletedAt: rows[best.to].completedAt.toISOString(),
      });
  }
  frequentPairs.sort((a, b) => b.completed - a.completed);

  const newAccountReviews = input.reviews
    .filter(
      (r) =>
        ageAt(r.author, r.submittedAt) < RULES.newAccountReviewHours * HOUR_MS,
    )
    .sort((a, b) => b.submittedAt.getTime() - a.submittedAt.getTime())
    .map((r) => ({
      reviewId: r.id,
      requestId: r.requestId,
      author: account(r.author),
      subject: account(r.subject),
      submittedAt: r.submittedAt.toISOString(),
      authorAgeHours: Math.max(
        0,
        Math.floor(ageAt(r.author, r.submittedAt) / HOUR_MS),
      ),
    }));

  const bySubject = new Map<
    string,
    { subject: SignalAccountRow; max: number; fresh: number }
  >();
  for (const r of input.reviews) {
    if (r.rating !== MAX_RATING) continue;
    const entry = bySubject.get(r.subject.id) ?? {
      subject: r.subject,
      max: 0,
      fresh: 0,
    };
    entry.max++;
    if (ageAt(r.author, r.submittedAt) < RULES.newAccountDays * DAY_MS)
      entry.fresh++;
    bySubject.set(r.subject.id, entry);
  }
  const newAccountRatings = [...bySubject.values()]
    .filter(
      (e) =>
        e.max >= RULES.maxRatingsMin &&
        e.fresh >= e.max * RULES.maxRatingsNewShare,
    )
    .sort((a, b) => b.fresh - a.fresh)
    .map((e) => ({
      subject: account(e.subject),
      maxRatings: e.max,
      fromNewAccounts: e.fresh,
    }));

  return {
    generatedAt: input.now.toISOString(),
    windowDays: RULES.windowDays,
    sharedPhones: limit(sharedPhones),
    sharedPhoneReviews: limit(sharedPhoneReviews),
    frequentPairs: limit(frequentPairs),
    newAccountReviews: limit(newAccountReviews),
    newAccountRatings: limit(newAccountRatings),
  };
}
