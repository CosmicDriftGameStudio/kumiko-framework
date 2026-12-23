type RedisConnectionOptions = {
  host: string;
  port: number;
  db?: number | undefined;
  username?: string | undefined;
  password?: string | undefined;
  tls?: Record<string, never> | undefined;
};

// A credential with a stray "%" is accepted by URL but not decodable; ioredis then uses it as written.
function decodeCredential(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    // skip: not percent-encoded, the raw value is the credential
    return raw;
  }
}

export function parseRedisOpts(url: string): RedisConnectionOptions {
  const parsed = new URL(url);
  const result: RedisConnectionOptions = {
    // URL keeps the brackets of an IPv6 literal; ioredis and BullMQ need the bare address.
    host: parsed.hostname.replace(/^\[(.*)\]$/, "$1"),
    port: Number(parsed.port) || 6379,
  };
  if (parsed.pathname.length > 1) {
    result.db = Number(parsed.pathname.slice(1));
  }
  if (parsed.username) result.username = decodeCredential(parsed.username);
  if (parsed.password) result.password = decodeCredential(parsed.password);
  if (parsed.protocol === "rediss:") result.tls = {};
  return result;
}

// redisOpts carries no connectTimeout/retry cap, so an unreachable Redis
// would otherwise hang start() forever with no health endpoint to notice.
export const BOOT_REDIS_TIMEOUT_MS = 10_000;

// Shutdown must fit a k8s grace period even when Redis is down, so the
// readiness wait in stop() is capped well below the boot timeout.
export const STOP_QUEUE_READY_TIMEOUT_MS = 1_000;

export function timeoutReject(
  ms: number,
  message: string,
): { promise: Promise<never>; cancel: () => void } {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const promise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(message)), ms);
  });
  return {
    promise,
    cancel: () => {
      if (timer !== undefined) clearTimeout(timer);
    },
  };
}
