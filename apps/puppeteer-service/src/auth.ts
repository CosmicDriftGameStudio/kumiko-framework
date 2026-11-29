import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import type { ServiceConfig } from "./config";

const BEARER_PREFIX = "Bearer ";

// Hashing first gives timingSafeEqual equal-length inputs without leaking the token length.
function sharedTokenMatches(authHeader: string, authToken: string): boolean {
  const digest = (value: string) => createHash("sha256").update(value).digest();
  return timingSafeEqual(digest(authHeader), digest(`${BEARER_PREFIX}${authToken}`));
}

function appIdOfValidAppToken(token: string, key: string): string | undefined {
  const dot = token.lastIndexOf(".");
  if (dot <= 0) return undefined;
  const appId = token.slice(0, dot);
  const given = Buffer.from(token.slice(dot + 1));
  const expected = Buffer.from(createHmac("sha256", key).update(appId).digest("base64url"));
  if (given.length !== expected.length) return undefined;
  return timingSafeEqual(given, expected) ? appId : undefined;
}

export function verifyBearer(
  authHeader: string | undefined,
  config: Pick<ServiceConfig, "authToken" | "appTokenKey" | "blockedAppIds">,
): boolean {
  const header = authHeader ?? "";
  if (sharedTokenMatches(header, config.authToken)) return true;
  if (config.appTokenKey === undefined || !header.startsWith(BEARER_PREFIX)) return false;
  const appId = appIdOfValidAppToken(header.slice(BEARER_PREFIX.length), config.appTokenKey);
  if (appId === undefined || config.blockedAppIds.has(appId)) return false;
  return true;
}
