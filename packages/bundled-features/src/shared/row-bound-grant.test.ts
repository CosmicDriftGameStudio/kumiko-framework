import { describe, expect, spyOn, test } from "bun:test";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { redeemRowBoundGrant, signRowBoundGrant, verifyRowBoundGrant } from "./row-bound-grant.ts";
import { signToken } from "./signed-token.ts";

const SECRET = "test-secret-value";
const PURPOSE = "waitlist-enrich";
const SUBJECT = "row-42";
const NOW = Temporal.Instant.fromEpochMilliseconds(1_700_000_000_000);

const FOREIGN_SECRET = "someone-elses-secret";
const FORGED_SIGNATURE = "YWJjZGVmZ2hpamtsbW5vcHFyc3R1dnd4eXoxMjM0NTY";

function grantFor(
  anchor: string,
  over: { purpose?: string; secret?: string; subject?: string } = {},
): string {
  return signRowBoundGrant({
    subject: SUBJECT,
    purpose: PURPOSE,
    anchor,
    ttlMinutes: 30,
    secret: SECRET,
    now: NOW,
    ...over,
  }).token;
}

function tampered(token: string): string {
  const [subject, expiresAt] = token.split(".");
  return `${subject}.${expiresAt}.${FORGED_SIGNATURE}`;
}

function anchorIs(anchor: string | null): (subject: string) => Promise<string | null> {
  return async () => anchor;
}

const SKIP_COMMIT = { unsafeSkip: { reason: "test covers verification only" } } as const;

// Stands in for a conditional UPDATE ... WHERE anchor = expected: the first
// caller to spend the live anchor wins, everyone after it gets false.
function spendableAnchor(initial: string) {
  let current: string | null = initial;
  return {
    load: async () => current,
    commit: async (_subject: string, expected: string) => {
      if (current !== expected) return false;
      current = null;
      return true;
    },
  };
}

type RedeemArgs = Parameters<typeof redeemRowBoundGrant>[0];

// A genuine grant against a matching row; each case overrides what it breaks.
function redeem(over: Partial<RedeemArgs> = {}) {
  return redeemRowBoundGrant({
    token: grantFor("pending"),
    purpose: PURPOSE,
    secret: SECRET,
    loadAnchor: anchorIs("pending"),
    commitAnchor: SKIP_COMMIT,
    now: NOW,
    ...over,
  });
}

async function redeemWithoutRow(over: Partial<RedeemArgs>) {
  let looked = false;
  const result = await redeem({
    loadAnchor: async () => {
      looked = true;
      return "pending";
    },
    ...over,
  });
  return { result, looked };
}

describe("redeemRowBoundGrant", () => {
  test("accepts a grant whose row still carries the anchor it was minted for", async () => {
    const result = await redeem();

    expect(result.ok).toBe(true);
    expect(result.ok && result.subject).toBe(SUBJECT);
  });

  test("passes the token's subject to loadAnchor so the row is looked up by it", async () => {
    const seen: string[] = [];

    await redeem({
      loadAnchor: async (subject) => {
        seen.push(subject);
        return "pending";
      },
    });

    expect(seen).toEqual([SUBJECT]);
  });

  test("rejects a replayed grant once the row moved on to another anchor", async () => {
    const token = grantFor("pending");

    const first = await redeem({ token });
    const replayed = await redeem({ token, loadAnchor: anchorIs("enriched") });

    expect(first.ok).toBe(true);
    expect(replayed.ok).toBe(false);
  });

  test.each<[string, Partial<RedeemArgs>]>([
    ["the row has no anchor at all", { loadAnchor: anchorIs(null) }],
    [
      "the row lookup throws (instead of surfacing it)",
      {
        loadAnchor: async () => {
          throw new Error("invalid input syntax for type uuid");
        },
      },
    ],
    ["it is redeemed against a different purpose", { purpose: "waitlist-delete" }],
    [
      "(purpose 'p:a', anchor 'b') is redeemed as (purpose 'p', anchor 'a:b')",
      { token: grantFor("b", { purpose: "p:a" }), purpose: "p", loadAnchor: anchorIs("a:b") },
    ],
    ["the signature is tampered", { token: tampered(grantFor("pending")) }],
    ["the anchor can no longer be spent", { commitAnchor: async () => false }],
  ])("rejects when %s", async (_name, over) => {
    expect((await redeem(over)).ok).toBe(false);
  });

  test("logs a failing row lookup without leaking the subject or message", async () => {
    const warn = spyOn(console, "warn").mockImplementation(() => {});
    try {
      await redeem({
        loadAnchor: async () => {
          throw new Error(`connection refused for ${SUBJECT}`);
        },
      });

      expect(warn).toHaveBeenCalledTimes(1);
      expect(JSON.stringify(warn.mock.calls)).not.toContain(SUBJECT);
    } finally {
      warn.mockRestore();
    }
  });

  test("refuses to mint a grant whose anchor or subject contains the delimiter", () => {
    expect(() => grantFor("a:b")).toThrow(/':'/);
    expect(() => grantFor("a", { subject: "b:s" })).toThrow(/':'/);
    expect(() => grantFor("a.b")).toThrow(/':'/);
    expect(() => grantFor("a", { subject: "b.s" })).toThrow(/':'/);
  });

  const whitespaceSecret = "   ";

  test.each<[string, Partial<RedeemArgs>]>([
    [
      "a subject that carries the delimiter",
      { token: signToken(`b:s:pending`, `row-bound-grant:${PURPOSE}`, 30, SECRET, NOW).token },
    ],
    ["a forged signature", { token: grantFor("pending", { secret: FOREIGN_SECRET }) }],
    ["an expired grant", { now: NOW.add({ minutes: 31 }) }],
    [
      "a token in the previous format, anchor only in the HMAC",
      { token: signToken(SUBJECT, `${PURPOSE}:pending`, 30, SECRET, NOW).token },
    ],
    ["any grant when no secret is configured", { secret: undefined }],
    [
      "a grant minted and redeemed with a whitespace-only secret",
      { token: grantFor("pending", { secret: whitespaceSecret }), secret: whitespaceSecret },
    ],
    ["a malformed token", { token: "not-a-token" }],
  ])("rejects %s without touching the row", async (_name, over) => {
    const { result, looked } = await redeemWithoutRow(over);

    expect(result.ok).toBe(false);
    expect(looked).toBe(false);
  });

  test("rejects a plain signed token minted for the same purpose", async () => {
    const plain = signToken(`${SUBJECT}:pending`, PURPOSE, 30, SECRET, NOW).token;

    const { result } = await redeemWithoutRow({ token: plain });

    expect(result.ok).toBe(false);
  });

  test("only one of two simultaneous redemptions of the same grant wins", async () => {
    const row = spendableAnchor("pending");
    const token = grantFor("pending");
    const spend = () => redeem({ token, loadAnchor: row.load, commitAnchor: row.commit });

    const [first, second] = await Promise.all([spend(), spend()]);

    expect([first.ok, second.ok].filter(Boolean)).toHaveLength(1);
  });

  test("does not spend the anchor when the signed anchor differs from the row's", async () => {
    const row = spendableAnchor("pending");
    const live = { loadAnchor: row.load, commitAnchor: row.commit };

    const rejected = await redeem({ ...live, token: grantFor("some-other-anchor") });
    const legitimate = await redeem(live);

    expect(rejected.ok).toBe(false);
    expect(legitimate.ok).toBe(true);
  });

  test.each<[string, Partial<RedeemArgs>]>([
    ["a genuine token", { commitAnchor: { unsafeSkip: { reason: "  " } } }],
    ["an invalid token", { token: "garbage", commitAnchor: { unsafeSkip: { reason: "" } } }],
  ])("refuses an unsafeSkip without a reason, even for %s", async (_name, over) => {
    await expect(redeem(over)).rejects.toThrow(/non-empty reason/);
  });
});

describe("verifyRowBoundGrant", () => {
  test("returns subject and anchor of a genuine grant", () => {
    const verified = verifyRowBoundGrant({
      token: grantFor("pending"),
      purpose: PURPOSE,
      secret: SECRET,
      now: NOW,
    });

    expect(verified).toEqual({
      ok: true,
      subject: SUBJECT,
      anchor: "pending",
      expiresAtMs: NOW.add({ minutes: 30 }).epochMilliseconds,
    });
  });

  test("fails closed without a secret", () => {
    const token = grantFor("pending");
    const args = { token, purpose: PURPOSE, now: NOW };

    expect(verifyRowBoundGrant({ ...args, secret: "" }).ok).toBe(false);
    expect(verifyRowBoundGrant({ ...args, secret: undefined }).ok).toBe(false);

    const emptyKeyToken = grantFor("pending", { secret: "" });
    expect(verifyRowBoundGrant({ ...args, token: emptyKeyToken, secret: "" }).ok).toBe(false);
  });

  test("rejects a wrong purpose, a foreign secret, a tampered signature and an expired grant", () => {
    const token = grantFor("pending");
    const base = { token, purpose: PURPOSE, secret: SECRET, now: NOW };

    expect(verifyRowBoundGrant({ ...base, purpose: "waitlist-delete" }).ok).toBe(false);
    expect(verifyRowBoundGrant({ ...base, secret: FOREIGN_SECRET }).ok).toBe(false);
    expect(verifyRowBoundGrant({ ...base, token: tampered(token) }).ok).toBe(false);
    expect(verifyRowBoundGrant({ ...base, now: NOW.add({ minutes: 31 }) }).ok).toBe(false);
  });
});
