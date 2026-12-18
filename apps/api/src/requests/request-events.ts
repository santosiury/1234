import { Injectable, type MessageEvent, OnModuleDestroy } from "@nestjs/common";
import {
  Observable,
  Subject,
  filter,
  finalize,
  interval,
  map,
  merge,
  of,
  takeUntil,
  timer,
} from "rxjs";
import { ApiError } from "../api-error";

/** A committed change to a request, addressed to its two participants only. */
export interface RequestChange {
  requestId: string;
  version: number;
  participants: readonly string[];
}

// Ends each stream before the 15-minute access token expires, so a revoked or
// deleted session stops receiving notices and the app reconnects with a fresh token.
export const STREAM_LIFETIME_MS = 10 * 60_000;
// Keeps idle connections open through NAT/proxies and lets the app detect a dead link.
export const HEARTBEAT_MS = 20_000;
export const MAX_STREAMS_PER_USER = 3;

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/**
 * In-process fan-out of request changes to open SSE connections. Events carry
 * only the request id and version; the app refetches through the authorised
 * endpoints. A single API instance is assumed: several instances will need a
 * shared channel (e.g. Redis pub/sub) behind publish().
 */
@Injectable()
export class RequestEvents implements OnModuleDestroy {
  private readonly changes = new Subject<RequestChange>();
  private readonly closing = new Subject<void>();
  private readonly open = new Map<string, number>();
  // Plain fields (not constructor parameters) so Nest does not try to inject them.
  lifetimeMs = STREAM_LIFETIME_MS;
  heartbeatMs = HEARTBEAT_MS;

  publish(change: RequestChange) {
    this.changes.next(change);
  }

  stream(userId: string): Observable<MessageEvent> {
    const key = userId.toLowerCase();
    const count = this.open.get(key) ?? 0;
    if (count >= MAX_STREAMS_PER_USER)
      throw new ApiError(
        429,
        "TOO_MANY_STREAMS",
        "Muitas conexões abertas para esta conta. Feche outras sessões e tente novamente.",
      );
    this.open.set(key, count + 1);
    const release = () => {
      const left = (this.open.get(key) ?? 1) - 1;
      if (left > 0) this.open.set(key, left);
      else this.open.delete(key);
    };
    return merge(
      of<MessageEvent>({ type: "ready", data: {} }),
      this.changes.pipe(
        filter((c) => c.participants.some((p) => same(p, userId))),
        map(
          (c): MessageEvent => ({
            type: "request",
            data: { id: c.requestId, version: c.version },
          }),
        ),
      ),
      interval(this.heartbeatMs).pipe(
        map((): MessageEvent => ({ type: "ping", data: {} })),
      ),
    ).pipe(
      takeUntil(merge(timer(this.lifetimeMs), this.closing)),
      finalize(release),
    );
  }

  /** Open connections for a user; for tests and diagnostics. */
  connections(userId: string) {
    return this.open.get(userId.toLowerCase()) ?? 0;
  }

  onModuleDestroy() {
    // Completes every open stream so shutdown is not held by idle connections.
    this.closing.next();
  }
}
