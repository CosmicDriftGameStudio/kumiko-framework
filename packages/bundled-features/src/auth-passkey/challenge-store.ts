import { randomBytes } from "node:crypto";
import type { Redis } from "ioredis";
import { PASSKEY_CHALLENGE_TTL_SECONDS } from "./web/constants.ts";

const KEY_PREFIX = "kumiko:auth:passkey:";

export type StoredChallenge = { readonly challenge: string; readonly issuedAtMs: number };

function registrationKey(userId: string): string {
  return `${KEY_PREFIX}register:${userId}`;
}

function loginKey(challengeId: string): string {
  return `${KEY_PREFIX}login:${challengeId}`;
}

export function newLoginChallengeId(): string {
  return randomBytes(24).toString("base64url");
}

// The issue time travels with the challenge so verify can refuse a ceremony that began before
// the user's credentials changed. A WebAuthn challenge is base64url, so ":" cannot occur in it.
function encodeChallenge(challenge: string): string {
  return `${Date.now()}:${challenge}`;
}

function decodeChallenge(stored: string | null): StoredChallenge | null {
  if (stored === null) return null;
  const separator = stored.indexOf(":");
  const issuedAtMs = Number(stored.slice(0, separator));
  if (separator < 1 || !Number.isFinite(issuedAtMs)) return null;
  return { challenge: stored.slice(separator + 1), issuedAtMs };
}

export async function storeRegistrationChallenge(
  redis: Redis,
  userId: string,
  challenge: string,
): Promise<void> {
  await redis.set(
    registrationKey(userId),
    encodeChallenge(challenge),
    "EX",
    PASSKEY_CHALLENGE_TTL_SECONDS,
  );
}

export async function storeLoginChallenge(
  redis: Redis,
  challengeId: string,
  challenge: string,
): Promise<void> {
  await redis.set(
    loginKey(challengeId),
    encodeChallenge(challenge),
    "EX",
    PASSKEY_CHALLENGE_TTL_SECONDS,
  );
}

// GETDEL: a challenge answers exactly one verification attempt, win or lose.
export async function consumeRegistrationChallenge(
  redis: Redis,
  userId: string,
): Promise<StoredChallenge | null> {
  return decodeChallenge(await redis.getdel(registrationKey(userId)));
}

export async function consumeLoginChallenge(
  redis: Redis,
  challengeId: string,
): Promise<StoredChallenge | null> {
  return decodeChallenge(await redis.getdel(loginKey(challengeId)));
}
