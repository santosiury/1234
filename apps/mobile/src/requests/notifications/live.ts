/**
 * Real-time request notices over Server-Sent Events. React Native's fetch does
 * not stream response bodies, but its XMLHttpRequest delivers incremental
 * responseText when progress listeners are attached before send(). The stream
 * only says "request X changed"; the monitor refetches through the authorised
 * endpoints, so nothing personal travels on this channel.
 */
export interface LiveEvent {
  type: string;
  data: string;
}

/** Incremental text/event-stream parser (WHATWG framing, CRLF tolerant). */
export class SseParser {
  private buffer = "";
  feed(text: string): LiveEvent[] {
    this.buffer += text.replace(/\r\n?/g, "\n");
    const events: LiveEvent[] = [];
    for (
      let end = this.buffer.indexOf("\n\n");
      end >= 0;
      end = this.buffer.indexOf("\n\n")
    ) {
      const frame = this.buffer.slice(0, end);
      this.buffer = this.buffer.slice(end + 2);
      let type = "message";
      const data: string[] = [];
      for (const line of frame.split("\n")) {
        if (!line || line.startsWith(":")) continue;
        const colon = line.indexOf(":");
        const field = colon < 0 ? line : line.slice(0, colon);
        let value = colon < 0 ? "" : line.slice(colon + 1);
        if (value.startsWith(" ")) value = value.slice(1);
        if (field === "event") type = value;
        else if (field === "data") data.push(value);
      }
      if (data.length) events.push({ type, data: data.join("\n") });
    }
    // A stream that never frames is not allowed to grow without bound.
    if (this.buffer.length > 64_000) this.buffer = "";
    return events;
  }
}

/** The subset of XMLHttpRequest the stream needs; injectable for tests. */
export interface LiveXhr {
  open(method: string, url: string): void;
  setRequestHeader(name: string, value: string): void;
  send(): void;
  abort(): void;
  readonly readyState: number;
  readonly status: number;
  readonly responseText: string;
  timeout: number;
  onreadystatechange: (() => void) | null;
  onprogress: (() => void) | null;
  onerror: (() => void) | null;
}

export interface LiveTimers {
  set(fn: () => void, ms: number): unknown;
  clear(handle: unknown): void;
}

export class LiveAuthError extends Error {}

export interface LiveDeps {
  /** Full events URL, or null when the API address is not usable. */
  url: () => string | null;
  /**
   * Current access token. With `rejected`, the stream was refused with that
   * token: refresh it. Throw LiveAuthError when the session is gone.
   */
  access: (rejected?: string) => Promise<string>;
  xhr: () => LiveXhr;
  onReady: () => void;
  onChange: (id: string, version: number) => void;
  onDown: () => void;
  timers?: LiveTimers;
}

export const RECONNECT_MS = [1_000, 2_000, 5_000, 10_000, 30_000];
// Two missed 20 s heartbeats: the link is dead even if the socket never says so.
export const SILENCE_MS = 45_000;
// The server ends each stream after 10 minutes; reconnect right away.
export const ROTATE_MS = 250;
export const BUSY_MS = 60_000;

const defaultTimers: LiveTimers = {
  set: (fn, ms) => setTimeout(fn, ms),
  clear: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

/** Builds the events URL with the same rules as the other API calls. */
export function eventsUrl(base: string | undefined, development: boolean) {
  let address: URL;
  try {
    address = new URL(base ?? "");
  } catch {
    return null;
  }
  if (
    !/^https?:$/.test(address.protocol) ||
    address.username ||
    address.password ||
    (!development && address.protocol !== "https:")
  )
    return null;
  return `${base!.replace(/\/$/, "")}/requests/events`;
}

export class RequestLiveStream {
  private running = false;
  private xhr: LiveXhr | null = null;
  private retry: unknown = null;
  private watchdog: unknown = null;
  private attempt = 0;
  private generation = 0;
  private connected = false;
  private readonly timers: LiveTimers;
  constructor(private readonly deps: LiveDeps) {
    this.timers = deps.timers ?? defaultTimers;
  }

  get isConnected() {
    return this.connected;
  }

  start() {
    if (this.running) return;
    this.running = true;
    this.attempt = 0;
    void this.connect();
  }

  stop() {
    if (!this.running) return;
    this.running = false;
    this.generation++;
    this.teardown();
    this.down();
  }

  private teardown() {
    if (this.retry !== null) this.timers.clear(this.retry);
    if (this.watchdog !== null) this.timers.clear(this.watchdog);
    this.retry = this.watchdog = null;
    const xhr = this.xhr;
    this.xhr = null;
    if (xhr) {
      xhr.onreadystatechange = xhr.onprogress = xhr.onerror = null;
      try {
        xhr.abort();
      } catch {
        /* already closed */
      }
    }
  }

  private down() {
    if (!this.connected) return;
    this.connected = false;
    this.deps.onDown();
  }

  private schedule(ms?: number) {
    if (!this.running) return;
    this.teardown();
    this.down();
    const delay =
      ms ?? RECONNECT_MS[Math.min(this.attempt, RECONNECT_MS.length - 1)];
    this.attempt++;
    const generation = this.generation;
    this.retry = this.timers.set(() => {
      this.retry = null;
      if (this.running && this.generation === generation) void this.connect();
    }, delay);
  }

  private arm() {
    if (this.watchdog !== null) this.timers.clear(this.watchdog);
    this.watchdog = this.timers.set(() => {
      this.watchdog = null;
      this.schedule();
    }, SILENCE_MS);
  }

  private async connect(rejected?: string, retried = false): Promise<void> {
    const generation = ++this.generation;
    const url = this.deps.url();
    if (!url) {
      // Misconfigured address: the regular polling still covers updates.
      this.running = false;
      return;
    }
    let token: string;
    try {
      token = await this.deps.access(rejected);
    } catch (error) {
      if (generation !== this.generation || !this.running) return;
      if (error instanceof LiveAuthError) {
        this.running = false;
        this.down();
      } else this.schedule();
      return;
    }
    if (generation !== this.generation || !this.running) return;
    let xhr: LiveXhr;
    try {
      xhr = this.deps.xhr();
    } catch {
      // No XMLHttpRequest in this runtime: stay on polling, do not retry.
      this.running = false;
      return;
    }
    this.xhr = xhr;
    const parser = new SseParser();
    let offset = 0,
      checked = false;
    const read = () => {
      if (this.xhr !== xhr) return;
      const text = xhr.responseText ?? "";
      if (text.length < offset) offset = 0;
      const fresh = text.slice(offset);
      offset = text.length;
      if (!fresh) return;
      this.arm();
      for (const event of parser.feed(fresh)) this.handle(event);
    };
    xhr.onreadystatechange = () => {
      if (this.xhr !== xhr) return;
      if (xhr.readyState >= 2 && !checked && xhr.status) {
        checked = true;
        if (xhr.status === 401) {
          this.teardown();
          // One refresh per failure; a second refusal falls back to backoff.
          if (!retried) void this.connect(token, true);
          else this.schedule();
          return;
        }
        if (xhr.status === 429) return this.schedule(BUSY_MS);
        if (xhr.status !== 200) return this.schedule();
      }
      if (xhr.readyState >= 3) read();
      if (xhr.readyState === 4) {
        // A stream that was live closed normally (lifetime): reconnect promptly.
        const wasLive = this.connected;
        if (wasLive) this.attempt = 0;
        this.schedule(wasLive ? ROTATE_MS : undefined);
      }
    };
    xhr.onprogress = read;
    xhr.onerror = () => {
      if (this.xhr === xhr) this.schedule();
    };
    try {
      xhr.open("GET", url);
      xhr.setRequestHeader("Accept", "text/event-stream");
      xhr.setRequestHeader("Cache-Control", "no-cache");
      xhr.setRequestHeader("Authorization", `Bearer ${token}`);
      xhr.timeout = 0;
      xhr.send();
      this.arm();
    } catch {
      this.schedule();
    }
  }

  private handle(event: LiveEvent) {
    if (event.type === "ready") {
      this.attempt = 0;
      if (!this.connected) {
        this.connected = true;
        this.deps.onReady();
      }
      return;
    }
    if (event.type !== "request") return;
    try {
      const value: unknown = JSON.parse(event.data);
      if (
        value &&
        typeof value === "object" &&
        typeof (value as { id?: unknown }).id === "string" &&
        Number.isSafeInteger((value as { version?: unknown }).version)
      )
        this.deps.onChange(
          (value as { id: string }).id,
          (value as { version: number }).version,
        );
    } catch {
      /* Ignore malformed frames; polling still reconciles. */
    }
  }
}
