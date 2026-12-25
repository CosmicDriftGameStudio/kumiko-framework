import { createHash, timingSafeEqual } from "node:crypto";

// RFC 7636 section 4.1: the verifier is 43 to 128 unreserved characters.
const CODE_VERIFIER_PATTERN = /^[A-Za-z0-9\-._~]{43,128}$/;
// base64url of a SHA-256 digest: always 43 characters.
const CODE_CHALLENGE_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export function isWellFormedCodeVerifier(verifier: string): boolean {
  return CODE_VERIFIER_PATTERN.test(verifier);
}

export function isWellFormedCodeChallenge(challenge: string): boolean {
  return CODE_CHALLENGE_PATTERN.test(challenge);
}

export function s256Challenge(verifier: string): string {
  return createHash("sha256").update(verifier).digest("base64url");
}

export function verifierMatchesChallenge(verifier: string, challenge: string): boolean {
  const expected = Buffer.from(s256Challenge(verifier));
  const actual = Buffer.from(challenge);
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}
