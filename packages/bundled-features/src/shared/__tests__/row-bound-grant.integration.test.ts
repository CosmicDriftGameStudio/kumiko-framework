// Row-bound grants end-to-end over real /api/write calls without a session:
// the shape a consumer builds on (anonymous caller created a row, now performs
// exactly one narrow further write on it). The unit tests fake the anchor
// store; this one uses a real conditional UPDATE against Postgres, which is
// the only way to show that `commitAnchor` can actually be atomic and that two
// simultaneous redemptions of the same grant leave exactly one winner.

import { beforeAll, beforeEach, expect, test } from "bun:test";
import { executeRawQuery } from "@cosmicdrift/kumiko-framework/db";
import { defineFeature } from "@cosmicdrift/kumiko-framework/engine";
import { UnprocessableError, writeFailure } from "@cosmicdrift/kumiko-framework/errors";
import { testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { setupTestStackForSuite } from "@cosmicdrift/kumiko-testing/helpers";
import * as z from "zod";
import { redeemRowBoundGrant, signRowBoundGrant } from "../row-bound-grant.ts";

const TABLE = "row_bound_grant_demo";
const SECRET = "row-bound-grant-integration-secret";
const PURPOSE = "demo-enrich";
const ROW_ID = "11111111-1111-4111-8111-111111111111";
const ANCHOR = "22222222-2222-4222-8222-222222222222";
const UNTOUCHED = { anchor: ANCHOR, note: null };

// Two /api/write calls fired together still run to completion one after the other, so a plain
// Promise.all would never open the window a conditional UPDATE exists for. This holds every
// redeemer between reading the anchor and spending it until all have read it. The timeout keeps a
// serialising stack from hanging the suite; `overlapped` then holds a false for the redeemer that
// waited in vain (the answers alone would be [200, 422] there too).
function createRaceGate(expected: number, timeoutMs = 2_000) {
  const everyoneArrived = Promise.withResolvers<boolean>();
  const overlapped: boolean[] = [];
  let arrived = 0;
  return {
    overlapped,
    async wait(): Promise<void> {
      arrived += 1;
      if (arrived === expected) everyoneArrived.resolve(true);
      const timeout = Bun.sleep(timeoutMs).then(() => false);
      overlapped.push(await Promise.race([everyoneArrived.promise, timeout]));
    },
  };
}
let raceGate: ReturnType<typeof createRaceGate> | null = null;

const grantDemoFeature = defineFeature("grantdemo", (r) => {
  r.writeHandler({
    name: "enrich",
    schema: z.object({ token: z.string().min(1), note: z.string().min(1) }),
    handler: async ({ payload: { token, note } }, ctx) => {
      const db = ctx.db.unsafeRawAllTenants();
      const redeemed = await redeemRowBoundGrant({
        token,
        purpose: PURPOSE,
        secret: SECRET,
        loadAnchor: async (subject) => {
          const rows = await executeRawQuery<{ anchor: string | null }>(
            db,
            `SELECT anchor FROM ${TABLE} WHERE id = $1`,
            [subject],
          );
          await raceGate?.wait();
          return rows[0]?.anchor ?? null;
        },
        commitAnchor: async (subject, expected) => {
          const rows = await executeRawQuery(
            db,
            `UPDATE ${TABLE} SET anchor = NULL, note = $3
             WHERE id = $1 AND anchor = $2 RETURNING id`,
            [subject, expected, note],
          );
          return rows.length === 1;
        },
      });
      if (!redeemed.ok) return writeFailure(new UnprocessableError("invalid_or_expired_grant"));
      return { isSuccess: true as const, data: { id: redeemed.subject } };
    },
    access: { roles: ["anonymous"] },
    escapeHatch: {
      reason:
        "the row is written by an anonymous grant holder through raw SQL, so the write " +
        "cannot go through the entity write map of a tenant-scoped user",
      grants: ["unsafeRaw"],
    },
  });
});

const stack = setupTestStackForSuite(() => ({
  features: [grantDemoFeature],
  anonymousAccess: { defaultTenantId: testTenantId(1) },
}));
beforeAll(() =>
  executeRawQuery(stack.db, `CREATE TABLE ${TABLE} (id uuid PRIMARY KEY, anchor uuid, note text)`),
);
beforeEach(async () => {
  raceGate = null;
  await executeRawQuery(stack.db, `DELETE FROM ${TABLE}`);
  const row = [ROW_ID, ANCHOR];
  await executeRawQuery(stack.db, `INSERT INTO ${TABLE} (id, anchor) VALUES ($1, $2)`, row);
});

const grantFor = (anchor: string): string =>
  signRowBoundGrant({ subject: ROW_ID, purpose: PURPOSE, anchor, ttlMinutes: 30, secret: SECRET })
    .token;

/** Redeems `token` and answers with the HTTP status. */
async function enrich(token: string, note: string): Promise<number> {
  const write = { type: "grantdemo:write:enrich", payload: { token, note } };
  return (await stack.http.raw("POST", "/api/write", write)).status;
}

type StoredRow = { anchor: string | null; note: string | null };
const storedRow = async () =>
  (await executeRawQuery<StoredRow>(stack.db, `SELECT anchor, note FROM ${TABLE}`))[0];

test("a valid grant performs the one write and spends the anchor, a replay leaves the row alone", async () => {
  const token = grantFor(ANCHOR);
  expect(await enrich(token, "first")).toBe(200);
  expect(await storedRow()).toEqual({ anchor: null, note: "first" });
  expect(await enrich(token, "second")).toBe(422);
  expect(await storedRow()).toEqual({ anchor: null, note: "first" });
});

test("two simultaneous redemptions of one grant leave exactly one winner", async () => {
  const token = grantFor(ANCHOR);
  const gate = createRaceGate(2);
  raceGate = gate;
  const statuses = await Promise.all([enrich(token, "a"), enrich(token, "b")]);
  expect(gate.overlapped).toEqual([true, true]);
  expect(statuses.toSorted()).toEqual([200, 422]);
  const winner = statuses[0] === 200 ? "a" : "b";
  expect(await storedRow()).toEqual({ anchor: null, note: winner });
});

test.each([
  { grant: "a superseded anchor", token: grantFor("33333333-3333-4333-8333-333333333333") },
  // Not a 500 from the row lookup.
  { grant: "a garbage token", token: "not.a.token" },
])("$grant is a 422 and does not spend the live anchor", async ({ token }) => {
  expect(await enrich(token, "refused")).toBe(422);
  expect(await storedRow()).toEqual(UNTOUCHED);
});
