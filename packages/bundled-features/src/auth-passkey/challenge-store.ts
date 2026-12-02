import { randomBytes } from "node:crypto";
import type { Redis } from "ioredis";
import { PASSKEY_CHALLENGE_TTL_SECONDS } from "./web/constants.ts";

const KEY_PREFIX = "kumiko:auth:passkey:";

function registrationKey(userId: string): string {
  return `${KEY_PREFIX}register:${userId}`;
}

function loginKey(challengeId: string): string {
  return `${KEY_PREFIX}login:${challengeId}`;
}

export function newLoginChallengeId(): string {
  return randomBytes(24).toString("base64url");
}

export async function storeRegistrationChallenge(
  redis: Redis,
  userId: string,
  challenge: string,
): Promise<void> {
  await redis.set(registrationKey(userId), challenge, "EX", PASSKEY_CHALLENGE_TTL_SECONDS);
}

export async function storeLoginChallenge(
  redis: Redis,
  challengeId: string,
  challenge: string,
): Promise<void> {
  await redis.set(loginKey(challengeId), challenge, "EX", PASSKEY_CHALLENGE_TTL_SECONDS);
}

// GETDEL: a challenge answers exactly one verification attempt, win or lose.
export async function consumeRegistrationChallenge(
  redis: Redis,
  userId: string,
): Promise<string | null> {
  return redis.getdel(registrationKey(userId));
}

export async function consumeLoginChallenge(
  redis: Redis,
  challengeId: string,
): Promise<string | null> {
  return redis.getdel(loginKey(challengeId));
}
