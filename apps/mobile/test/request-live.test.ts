import type { AuthUser } from "@omini/shared";
import { AuthFailure } from "../src/auth/api";
import { SessionManager } from "../src/auth/session-manager";
import {
  BUSY_MS,
  LiveAuthError,
  RECONNECT_MS,
  ROTATE_MS,
  RequestLiveStream,
  SILENCE_MS,
  SseParser,
  eventsUrl,
  type LiveDeps,
  type LiveXhr,
} from "../src/requests/notifications/live";
import {
  LIVE_POLL_MS,
  POLL_MS,
  RequestMonitor,
} from "../src/requests/notifications/monitor";
import { emptyLedger } from "../src/requests/notifications/storage";
import { FakeAuthApi, FakeStorage } from "./support/auth-fakes";

class FakeXhr implements LiveXhr {
  url = "";
  headers: Record<string, string> = {};
  readyState = 0;
  status = 0;
  responseText = "";
  timeout = -1;
  sent = false;
  aborted = false;
  onreadystatechange: (() => void) | null = null;
  onprogress: (() => void) | null = null;
  onerror: (() => void) | null = null;
  open(_method: string, url: string) {
    this.url = url;
    this.readyState = 1;
  }
  setRequestHeader(name: string, value: string) {
    this.headers[name] = value;
  }
  send() {
    this.sent = true;
  }
  abort() {
    this.aborted = true;
  }
  respond(status: number) {
    this.status = status;
    this.readyState = 2;
    this.onreadystatechange?.();
  }
  push(text: string) {
    this.responseText += text;
    this.readyState = 3;
    this.onreadystatechange?.();
    this.onprogress?.();
  }
  end() {
    this.readyState = 4;
    this.onreadystatechange?.();
  }
}

async function flush() {
  for (let i = 0; i < 10; i++) await Promise.resolve();
}

function fixture(overrides: Partial<LiveDeps> = {}) {
  const sockets: FakeXhr[] = [];
  let serial = 1;
  const access = jest.fn(async (rejected?: string) => {
    if (rejected) serial++;
    return `token-${serial}`;
  });
  const deps: LiveDeps = {
    url: () => "http://192.168.0.7:3001/api/requests/events",
    access,
    xhr: () => {
      const xhr = new FakeXhr();
      sockets.push(xhr);
      return xhr;
    },
    onReady: jest.fn(),
    onChange: jest.fn(),
    onDown: jest.fn(),
    ...overrides,
  };
  const stream = new RequestLiveStream(deps);
  return { stream, deps, sockets, access, last: () => sockets.at(-1)! };
}

beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

test("parser frames events across chunks, tolerates CRLF and ignores comments", () => {
  const parser = new SseParser();
  expect(parser.feed("event: ready\r\ndata: {}\r\n\r\n: keep-alive\n\nevent: req")).toEqual([
    { type: "ready", data: "{}" },
  ]);
  expect(parser.feed('uest\ndata: {"id":"a",\ndata: "version":2}\n\n')).toEqual([
    { type: "request", data: '{"id":"a",\n"version":2}' },
  ]);
  expect(parser.feed("data: sem tipo\n\n")).toEqual([
    { type: "message", data: "sem tipo" },
  ]);
});

test("events URL follows the API address rules", () => {
  expect(eventsUrl("http://192.168.0.7:3001/api/", true)).toBe(
    "http://192.168.0.7:3001/api/requests/events",
  );
  expect(eventsUrl("https://api.omini.app/api", false)).toBe(
    "https://api.omini.app/api/requests/events",
  );
  // Plain HTTP only while developing; never credentials in the address.
  expect(eventsUrl("http://api.omini.app/api", false)).toBeNull();
  expect(eventsUrl("https://user:secret@api.omini.app/api", false)).toBeNull();
  expect(eventsUrl(undefined, true)).toBeNull();
  expect(eventsUrl("ftp://host/api", true)).toBeNull();
});

test("connects with the session token, reports ready once and forwards request changes", async () => {
  const f = fixture();
  f.stream.start();
  await flush();
  const xhr = f.last();
  expect(xhr.url).toBe("http://192.168.0.7:3001/api/requests/events");
  expect(xhr.headers.Authorization).toBe("Bearer token-1");
  expect(xhr.headers.Accept).toBe("text/event-stream");
  expect(xhr.sent).toBe(true);
  xhr.respond(200);
  xhr.push("event: ready\ndata: {}\n\n");
  expect(f.deps.onReady).toHaveBeenCalledTimes(1);
  expect(f.stream.isConnected).toBe(true);
  xhr.push('event: ping\ndata: {}\n\nevent: request\ndata: {"id":"r1","version":3}\n\n');
  xhr.push("event: request\ndata: nao-json\n\n");
  expect(f.deps.onChange).toHaveBeenCalledTimes(1);
  expect(f.deps.onChange).toHaveBeenCalledWith("r1", 3);
  f.stream.stop();
  expect(xhr.aborted).toBe(true);
  expect(f.deps.onDown).toHaveBeenCalledTimes(1);
  await jest.advanceTimersByTimeAsync(60_000);
  expect(f.sockets).toHaveLength(1);
});

test("a refused token is refreshed once and retried; a second refusal backs off", async () => {
  const f = fixture();
  f.stream.start();
  await flush();
  f.last().respond(401);
  await flush();
  expect(f.access).toHaveBeenLastCalledWith("token-1");
  expect(f.sockets).toHaveLength(2);
  expect(f.last().headers.Authorization).toBe("Bearer token-2");
  f.last().respond(401);
  await flush();
  // No third immediate attempt: wait for the first backoff step.
  expect(f.sockets).toHaveLength(2);
  await jest.advanceTimersByTimeAsync(RECONNECT_MS[0]);
  await flush();
  expect(f.sockets).toHaveLength(3);
  f.stream.stop();
});

test("network failures back off progressively; a normal end of a live stream reconnects promptly", async () => {
  const f = fixture();
  f.stream.start();
  await flush();
  f.last().onerror?.();
  await jest.advanceTimersByTimeAsync(RECONNECT_MS[0] - 1);
  expect(f.sockets).toHaveLength(1);
  await jest.advanceTimersByTimeAsync(1);
  await flush();
  expect(f.sockets).toHaveLength(2);
  f.last().onerror?.();
  await jest.advanceTimersByTimeAsync(RECONNECT_MS[1] - 1);
  expect(f.sockets).toHaveLength(2);
  await jest.advanceTimersByTimeAsync(1);
  await flush();
  expect(f.sockets).toHaveLength(3);
  // This one goes live, then the server ends it at its lifetime.
  f.last().respond(200);
  f.last().push("event: ready\ndata: {}\n\n");
  f.last().end();
  expect(f.deps.onDown).toHaveBeenCalledTimes(1);
  await jest.advanceTimersByTimeAsync(ROTATE_MS);
  await flush();
  expect(f.sockets).toHaveLength(4);
  f.stream.stop();
});

test("silence beyond two heartbeats is treated as a dead link; 429 waits longer", async () => {
  const f = fixture();
  f.stream.start();
  await flush();
  f.last().respond(200);
  f.last().push("event: ready\ndata: {}\n\n");
  await jest.advanceTimersByTimeAsync(SILENCE_MS);
  expect(f.last().aborted).toBe(true);
  expect(f.deps.onDown).toHaveBeenCalledTimes(1);
  await jest.advanceTimersByTimeAsync(RECONNECT_MS[0]);
  await flush();
  expect(f.sockets).toHaveLength(2);
  f.last().respond(429);
  await jest.advanceTimersByTimeAsync(BUSY_MS - 1);
  expect(f.sockets).toHaveLength(2);
  await jest.advanceTimersByTimeAsync(1);
  await flush();
  expect(f.sockets).toHaveLength(3);
  f.stream.stop();
});

test("a gone session stops the stream; a missing address never connects", async () => {
  const gone = fixture({
    access: jest.fn(async () => {
      throw new LiveAuthError();
    }),
  });
  gone.stream.start();
  await flush();
  await jest.advanceTimersByTimeAsync(120_000);
  expect(gone.sockets).toHaveLength(0);
  const unconfigured = fixture({ url: () => null });
  unconfigured.stream.start();
  await flush();
  expect(unconfigured.sockets).toHaveLength(0);
  // A runtime without XMLHttpRequest stays on polling instead of failing.
  const unsupported = fixture({
    xhr: () => {
      throw new ReferenceError("XMLHttpRequest is not defined");
    },
  });
  unsupported.stream.start();
  await flush();
  await jest.advanceTimersByTimeAsync(120_000);
  expect(unsupported.access).toHaveBeenCalledTimes(1);
  expect(unsupported.deps.onReady).not.toHaveBeenCalled();
});

test("monitor polls slowly while live and quickly while the stream is down", async () => {
  const user: AuthUser = {
    id: "10000000-0000-4000-8000-000000000001",
    displayName: "Pessoa",
    email: "private@example.test",
    profiles: { provider: true, client: false },
  };
  const list = jest.fn(async () => ({
    items: [],
    total: 0,
    page: 1,
    pageSize: 20,
  }));
  const monitor = new RequestMonitor(
    { read: async () => emptyLedger(), write: async () => undefined },
    () => ({ list }),
  );
  monitor.setSession(user);
  monitor.setActive(true);
  await flush();
  await flush();
  const after = () => list.mock.calls.length;
  const start = after();
  monitor.setLive(true);
  await jest.advanceTimersByTimeAsync(POLL_MS);
  expect(after()).toBe(start);
  await jest.advanceTimersByTimeAsync(LIVE_POLL_MS - POLL_MS);
  await flush();
  expect(after()).toBe(start + 1);
  monitor.setLive(false);
  await jest.advanceTimersByTimeAsync(POLL_MS);
  await flush();
  expect(after()).toBe(start + 2);
  monitor.dispose();
});

test("stream access reuses the token, refreshes only the refused one and expires on a refused refresh", async () => {
  const api = new FakeAuthApi(),
    storage = new FakeStorage(),
    manager = new SessionManager(api, storage);
  await manager.login("pessoa@example.test", "test-password");
  const first = await manager.streamAccess();
  expect(await manager.streamAccess("outro-token")).toBe(first);
  expect(api.refreshCalls).toBe(0);
  const second = await manager.streamAccess(first);
  expect(second).not.toBe(first);
  expect(api.refreshCalls).toBe(1);
  // A stale refusal after another call already rotated: no second refresh.
  expect(await manager.streamAccess(first)).toBe(second);
  expect(api.refreshCalls).toBe(1);
  api.failRefresh = new AuthFailure(401, "SESSION_EXPIRED", "Expired");
  await expect(manager.streamAccess(second)).rejects.toBeInstanceOf(
    AuthFailure,
  );
  expect(manager.state.status).toBe("expired");
  await expect(manager.streamAccess()).rejects.toBeInstanceOf(AuthFailure);
});
