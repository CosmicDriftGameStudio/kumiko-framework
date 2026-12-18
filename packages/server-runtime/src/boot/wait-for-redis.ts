// Same bound as the job runner's BOOT_REDIS_TIMEOUT_MS: an unreachable Redis must abort boot, not hang it.
export const WAIT_FOR_REDIS_TIMEOUT_MS = 10_000;

export type RedisReadiness = {
  readonly status: string;
  once(event: "ready", listener: () => void): unknown;
  off(event: "ready", listener: () => void): unknown;
};

// assertRedisReady rejects requests while the client is not "ready"; boot must not
// open the port before that, or the first rate-limited request answers 503.
export function waitForRedisReady(
  redis: RedisReadiness,
  options: { readonly processName: string; readonly timeoutMs?: number },
): Promise<void> {
  if (redis.status === "ready") return Promise.resolve();
  const timeoutMs = options.timeoutMs ?? WAIT_FOR_REDIS_TIMEOUT_MS;
  return new Promise<void>((resolve, reject) => {
    const onReady = (): void => {
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(() => {
      redis.off("ready", onReady);
      reject(
        new Error(
          `${options.processName}: Redis not ready within ${timeoutMs}ms (status: ${redis.status}); check REDIS_URL and that Redis is reachable`,
        ),
      );
    }, timeoutMs);
    redis.once("ready", onReady);
  });
}
