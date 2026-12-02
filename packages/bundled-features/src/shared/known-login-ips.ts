import { requestContext } from "@cosmicdrift/kumiko-framework/api";
import type { Redis } from "ioredis";
import { sha256Hex } from "./document-bytes.ts";

// Client IPs that completed a login for an account. A request for a sign-in code from such an IP
// skips the all-callers mail bucket, so an attacker spreading requests over many IPs cannot lock
// the owner out of a passwordless app. Stored as a hash per user, capped and expiring.
const KNOWN_IPS_KEY_PREFIX = "kumiko:auth:known-login-ips:";
export const KNOWN_LOGIN_IP_TTL_SECONDS = 30 * 24 * 3600;
export const KNOWN_LOGIN_IP_MAX_PER_USER = 20;

function knownIpsKey(userId: string): string {
  return `${KNOWN_IPS_KEY_PREFIX}${userId}`;
}

function ipMember(userId: string, ip: string): string {
  return sha256Hex(new TextEncoder().encode(`${userId}:${ip}`));
}

// Sorted set by last-seen time: the oldest entries drop out once the cap is reached.
export async function rememberLoginIp(redis: Redis | undefined, userId: string): Promise<void> {
  const ip = requestContext.get()?.ip;
  if (redis === undefined || !ip) return;
  const key = knownIpsKey(userId);
  await redis
    .multi()
    .zadd(key, Date.now(), ipMember(userId, ip))
    .zremrangebyrank(key, 0, -(KNOWN_LOGIN_IP_MAX_PER_USER + 1))
    .expire(key, KNOWN_LOGIN_IP_TTL_SECONDS)
    .exec();
}

// Unknown accounts pass their decoy subject and get the same Redis round trip, so timing does not
// tell a registered address from an unregistered one.
export async function isKnownLoginIp(redis: Redis, userId: string): Promise<boolean> {
  const ip = requestContext.get()?.ip;
  if (!ip) return false;
  return (await redis.zscore(knownIpsKey(userId), ipMember(userId, ip))) !== null;
}
