// signup-request limits each client address per hour. Over the limit it still answers 200, so
// nobody can tell known addresses from unknown ones; only the missing mail shows the limit.

import { expect, test } from "bun:test";
import { SIGNUP_REQUEST_IP_RATE_LIMIT } from "../handlers/signup-request.write.ts";
import { authStackForSuite, SIGNUP, unusedEmail } from "./auth-stage.ts";

const { limit: IP_LIMIT, windowSeconds } = SIGNUP_REQUEST_IP_RATE_LIMIT;
const REFILL_SECONDS = windowSeconds / IP_LIMIT;
let nowMs = 1_700_000_000_000;

const { stack, sentMails } = authStackForSuite({
  mails: true,
  auth: { signup: SIGNUP },
  trustedProxyHops: 1,
  rateLimitNowMs: () => nowMs,
});

async function requestFrom(ip: string, times = 1, email?: string): Promise<void> {
  for (let request = 0; request < times; request++) {
    const payload = { email: email ?? unusedEmail() };
    const headers = { "x-forwarded-for": ip };
    const response = await stack.http.raw("POST", "/api/auth/signup-request", payload, headers);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ isSuccess: true });
  }
}

test("one address gets its allowance at once, then nothing until the next refill", async () => {
  const ip = "10.90.0.1";
  await requestFrom(ip, IP_LIMIT);
  expect(sentMails).toHaveLength(IP_LIMIT);
  await requestFrom(ip);
  expect(sentMails).toHaveLength(IP_LIMIT);

  // A window of one minute would have refilled completely here.
  nowMs += 61 * 1000;
  await requestFrom(ip);
  expect(sentMails).toHaveLength(IP_LIMIT);

  nowMs += (REFILL_SECONDS + 1 - 61) * 1000;
  await requestFrom(ip);
  expect(sentMails).toHaveLength(IP_LIMIT + 1);
  await requestFrom(ip);
  expect(sentMails).toHaveLength(IP_LIMIT + 1);
});

test("another address is served while the first one has used up its allowance", async () => {
  await requestFrom("10.90.0.2", IP_LIMIT + 1);
  expect(sentMails).toHaveLength(IP_LIMIT);

  const email = unusedEmail();
  await requestFrom("10.90.0.3", 1, email);
  expect(sentMails).toHaveLength(IP_LIMIT + 1);
  expect(sentMails.at(-1)?.to).toBe(email);
});
