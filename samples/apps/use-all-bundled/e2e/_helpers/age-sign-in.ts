import type { BrowserContext } from "@playwright/test";
import { decodeJwt, SignJWT } from "jose";

const AUTH_COOKIE_NAME = "kumiko_auth";
// DEFAULT_JWT_SECRET of the test stack the dev server runs on.
const SESSION_SIGNING_SECRET = "test-stack-secret-minimum-32-characters!!";
const ONE_HOUR_SECONDS = 3600;

// Same session, signed in an hour ago.
export async function ageSignIn(context: BrowserContext): Promise<void> {
  const cookie = (await context.cookies()).find(({ name }) => name === AUTH_COOKIE_NAME);
  if (cookie === undefined) throw new Error("no session cookie after login");
  const claims = decodeJwt(cookie.value);
  const signedInAt = Number(claims["auth_time"]) - ONE_HOUR_SECONDS;
  const value = await new SignJWT({ ...claims, auth_time: signedInAt })
    .setProtectedHeader({ alg: "HS256" })
    .sign(new TextEncoder().encode(SESSION_SIGNING_SECRET));
  await context.addCookies([{ ...cookie, value }]);
}
