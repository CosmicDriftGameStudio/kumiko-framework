// WebSocket egress for provider endpoints. Bun's WebSocket ignores `tls.serverName`, so
// connecting to a validated IP would verify the certificate against the IP. Instead the
// client connects to the original hostname through a one-shot loopback CONNECT tunnel
// that only ever dials the address `resolvePublicHost` validated: TLS runs end-to-end
// through the tunnel, so certificate and SNI checks still use the hostname and no second
// DNS lookup exists that could be rebound.
//
// Server-only, like provider-credentials.ts.

import { randomBytes, timingSafeEqual } from "node:crypto";
import { type ResolvedHost, resolvePublicHost } from "@cosmicdrift/kumiko-framework/http";
import { endpointEgressPolicy } from "./provider-credentials.ts";

export type EndpointWebSocketInit = {
  readonly headers: Readonly<Record<string, string>>;
  readonly signal?: AbortSignal;
};

const TUNNEL_SETUP_TIMEOUT_MS = 10_000;
const MAX_CONNECT_HEAD_BYTES = 8 * 1024;
const MAX_QUEUED_BYTES = 4 * 1024 * 1024;
const DEFAULT_WSS_PORT = "443";
const LOOPBACK = "127.0.0.1";

type TunnelSocket = Bun.Socket<undefined>;

// Bun's socket.write may accept only part of a chunk; the rest waits for `drain`.
class BackpressuredWriter {
  private readonly queue: Uint8Array[] = [];
  private queuedBytes = 0;

  constructor(
    private readonly socket: TunnelSocket,
    private readonly onOverflow: () => void,
  ) {}

  write(chunk: Uint8Array): void {
    let rest = chunk;
    if (this.queue.length === 0) {
      const written = Math.max(0, this.socket.write(chunk));
      // skip: chunk fully written
      if (written >= chunk.length) return;
      rest = chunk.subarray(written);
    }
    // The handler's buffer is only valid during the callback.
    this.queue.push(new Uint8Array(rest));
    this.queuedBytes += rest.length;
    if (this.queuedBytes > MAX_QUEUED_BYTES) this.onOverflow();
  }

  flush(): void {
    while (this.queue.length > 0) {
      const head = this.queue[0];
      // skip: nothing queued
      if (head === undefined) return;
      const written = Math.max(0, this.socket.write(head));
      this.queuedBytes -= written;
      if (written < head.length) {
        this.queue[0] = head.subarray(written);
        // skip: partial write: the rest stays queued
        return;
      }
      this.queue.shift();
    }
  }
}

export type PinnedTunnel = {
  readonly port: number;
  /** Secret the client must present as `Proxy-Authorization: Bearer <token>`. */
  readonly token: string;
  readonly dispose: () => void;
};

export type PinnedTunnelOptions = {
  /** Lower-case `host:port` the client must CONNECT to. */
  readonly expectedTarget: string;
  readonly address: string;
  readonly port: number;
  readonly signal?: AbortSignal;
};

function normalizeConnectTarget(target: string): string {
  const separator = target.lastIndexOf(":");
  if (separator < 0) return target.toLowerCase();
  const host = target.slice(0, separator).replace(/^\[/, "").replace(/\]$/, "");
  return `${host}:${target.slice(separator + 1)}`.toLowerCase();
}

function bearerTokenMatches(header: string | undefined, token: string): boolean {
  if (header === undefined) return false;
  const expected = Buffer.from(`Bearer ${token}`);
  const actual = Buffer.from(header);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

function proxyAuthorizationOf(headerLines: readonly string[]): string | undefined {
  for (const line of headerLines) {
    const separator = line.indexOf(":");
    if (separator > 0 && line.slice(0, separator).trim().toLowerCase() === "proxy-authorization") {
      return line.slice(separator + 1).trim();
    }
  }
  return undefined;
}

/**
 * Accepts exactly one connection on loopback, accepts only a CONNECT to the expected
 * target carrying the session token, then pipes bytes to the pinned address.
 */
export function startPinnedTunnel(options: PinnedTunnelOptions): PinnedTunnel {
  const token = randomBytes(24).toString("hex");
  type Phase = "head" | "dialing" | "forward";
  let phase: Phase = "head";
  let client: TunnelSocket | undefined;
  let upstream: TunnelSocket | undefined;
  let toClient: BackpressuredWriter | undefined;
  let toUpstream: BackpressuredWriter | undefined;
  let disposed = false;
  let head: Buffer = Buffer.alloc(0);
  const clientBytesWhileDialing: Uint8Array[] = [];

  function dispose(): void {
    // skip: already disposed
    if (disposed) return;
    disposed = true;
    clearTimeout(setupTimer);
    options.signal?.removeEventListener("abort", dispose);
    listener.stop();
    upstream?.end();
    client?.end();
  }

  function deny(status: string): void {
    client?.write(`HTTP/1.1 ${status}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n`);
    dispose();
  }

  function acceptConnect(rest: Uint8Array): void {
    phase = "dialing";
    if (rest.length > 0) clientBytesWhileDialing.push(new Uint8Array(rest));
    Bun.connect<undefined>({
      hostname: options.address,
      port: options.port,
      socket: {
        open(socket) {
          if (disposed) {
            socket.end();
            // skip: tunnel already disposed
            return;
          }
          upstream = socket;
          toUpstream = new BackpressuredWriter(socket, dispose);
          toClient?.write(Buffer.from("HTTP/1.1 200 Connection Established\r\n\r\n"));
          for (const chunk of clientBytesWhileDialing) toUpstream.write(chunk);
          clientBytesWhileDialing.length = 0;
          phase = "forward";
        },
        data(_socket, chunk) {
          toClient?.write(chunk);
        },
        drain() {
          toUpstream?.flush();
        },
        close: dispose,
        error: dispose,
        connectError: () => deny("502 Bad Gateway"),
      },
    }).catch(() => deny("502 Bad Gateway"));
  }

  function onClientData(chunk: Buffer): void {
    if (phase === "forward") {
      toUpstream?.write(chunk);
      // skip: tunnel established: bytes pass straight through
      return;
    }
    if (phase === "dialing") {
      clientBytesWhileDialing.push(new Uint8Array(chunk));
      // skip: upstream still dialing: bytes are buffered
      return;
    }
    head = Buffer.concat([head, chunk]);
    if (head.length > MAX_CONNECT_HEAD_BYTES) {
      deny("431 Request Header Fields Too Large");
      // skip: header too large: request denied
      return;
    }
    const headEnd = head.indexOf("\r\n\r\n");
    // skip: request head incomplete: wait for more bytes
    if (headEnd < 0) return;
    const [requestLine = "", ...headerLines] = head
      .subarray(0, headEnd)
      .toString("latin1")
      .split("\r\n");
    const connect = /^CONNECT (\S+) HTTP\/1\.[01]$/.exec(requestLine);
    const authorized = bearerTokenMatches(proxyAuthorizationOf(headerLines), token);
    if (
      !connect?.[1] ||
      !authorized ||
      normalizeConnectTarget(connect[1]) !== options.expectedTarget
    ) {
      deny("403 Forbidden");
      // skip: target not allowed: request denied
      return;
    }
    acceptConnect(head.subarray(headEnd + 4));
  }

  const listener = Bun.listen<undefined>({
    hostname: LOOPBACK,
    port: 0,
    socket: {
      open(socket) {
        if (client !== undefined || disposed) {
          socket.end();
          // skip: second client or disposed: refused
          return;
        }
        client = socket;
        toClient = new BackpressuredWriter(socket, dispose);
        // One connection only: from here on the OS refuses every further connect.
        listener.stop();
      },
      data(socket, chunk) {
        if (socket === client && !disposed) onClientData(chunk);
      },
      drain(socket) {
        if (socket === client) toClient?.flush();
      },
      close(socket) {
        if (socket === client) dispose();
      },
      error(socket) {
        if (socket === client) dispose();
      },
    },
  });

  const setupTimer = setTimeout(() => {
    if (phase !== "forward") dispose();
  }, TUNNEL_SETUP_TIMEOUT_MS);
  if (options.signal?.aborted) dispose();
  else options.signal?.addEventListener("abort", dispose, { once: true });

  return { port: listener.port, token, dispose };
}

// The DOM lib's WebSocket constructor shadows Bun's overload that takes options.
const BunWebSocket = WebSocket as unknown as new (
  url: string,
  options: Bun.WebSocketOptions,
) => WebSocket; // @cast-boundary Bun-only constructor overload hidden by lib.dom

function awaitOpen(socket: WebSocket, signal: AbortSignal | undefined): Promise<WebSocket> {
  return new Promise<WebSocket>((resolve, reject) => {
    const settle = (outcome: () => void): void => {
      signal?.removeEventListener("abort", onAbort);
      socket.removeEventListener("open", onOpen);
      socket.removeEventListener("error", onError);
      socket.removeEventListener("close", onClose);
      outcome();
    };
    const fail = (error: Error): void =>
      settle(() => {
        socket.close();
        reject(error);
      });
    function onOpen(): void {
      settle(() => resolve(socket));
    }
    function onError(): void {
      fail(new Error("websocket: connection failed"));
    }
    function onClose(): void {
      fail(new Error("websocket: closed before it opened"));
    }
    function onAbort(): void {
      fail(new Error("websocket: aborted before it opened", { cause: signal?.reason }));
    }
    socket.addEventListener("open", onOpen);
    socket.addEventListener("error", onError);
    socket.addEventListener("close", onClose);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function assertUsableWebSocketTarget(url: URL): void {
  if (url.protocol !== "ws:" && url.protocol !== "wss:") {
    throw new Error(`websocket: unsupported scheme ${url.protocol} (ws: or wss: only)`);
  }
  if (url.username || url.password) {
    throw new Error("websocket: URLs with embedded credentials are not supported");
  }
}

function expectedTargetOf(url: URL): string {
  const host = url.hostname.replace(/^\[/, "").replace(/\]$/, "");
  return `${host}:${url.port || DEFAULT_WSS_PORT}`.toLowerCase();
}

/**
 * Internal: connects to `url`'s own hostname, but the bytes only reach `resolved`.
 * `tlsCa` exists for the tunnel tests against a private CA; production leaves it unset.
 */
export async function openPinnedWebSocket(
  url: URL,
  resolved: ResolvedHost,
  init: EndpointWebSocketInit,
  tlsCa?: string,
): Promise<WebSocket> {
  if (init.signal?.aborted) throw new Error("websocket: aborted before it opened");
  const tunnel = startPinnedTunnel({
    expectedTarget: expectedTargetOf(url),
    address: resolved.address,
    port: Number(url.port || DEFAULT_WSS_PORT),
    ...(init.signal && { signal: init.signal }),
  });
  try {
    const socket = new BunWebSocket(url.href, {
      headers: { ...init.headers },
      proxy: {
        url: `http://${LOOPBACK}:${tunnel.port}`,
        headers: { "Proxy-Authorization": `Bearer ${tunnel.token}` },
      },
      ...(tlsCa !== undefined && { tls: { ca: tlsCa } }),
    });
    socket.addEventListener("close", tunnel.dispose, { once: true });
    return await awaitOpen(socket, init.signal);
  } catch (error) {
    tunnel.dispose();
    throw error;
  }
}

/**
 * Opens a WebSocket to a tenant- or platform-configured endpoint under the same scope
 * rule as `endpointEgressPolicy`: a loopback host (with the opt-in) or an origin the operator
 * allowed connects directly, there also over plain `ws:` when the operator allowed the http
 * origin. Everything else must resolve to public addresses, is pinned to the validated one and
 * must use `wss:`, so an API key never crosses the network unencrypted. Redirects are never followed.
 */
export async function openEndpointWebSocket(
  target: string,
  init: EndpointWebSocketInit,
): Promise<WebSocket> {
  const url = new URL(target);
  assertUsableWebSocketTarget(url);
  if (endpointEgressPolicy(target).kind === "internal") {
    if (init.signal?.aborted) throw new Error("websocket: aborted before it opened");
    return awaitOpen(new BunWebSocket(url.href, { headers: { ...init.headers } }), init.signal);
  }
  if (url.protocol !== "wss:") {
    throw new Error(
      "websocket: the endpoint must use wss: unless the operator allowed its http origin",
    );
  }
  const resolved = await resolvePublicHost(url);
  return openPinnedWebSocket(url, resolved, init);
}
