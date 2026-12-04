import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { setupTestStack, type TestStack } from "@cosmicdrift/kumiko-testing/stack";
import { broadcastFeature, EVENT_LANE_QUERY } from "../feature";

type LaneAnswer = { rows: { id: string }[] };

const FIRST_HALF_OF_2027 = { from: "2027-01-01", to: "2027-06-30" };

let stack: TestStack;
const user = createTestUser({ roles: ["User"], tenantId: testTenantId(1) });

beforeAll(async () => {
  stack = await setupTestStack({ features: [broadcastFeature], systemHooks: [] });
});

afterAll(async () => {
  await stack.cleanup();
});

const eventIds = async (payload: Record<string, unknown>): Promise<string[]> => {
  const answer = await stack.http.queryOk<LaneAnswer>(EVENT_LANE_QUERY, payload, user);
  return answer.rows.map((row) => row.id).sort();
};

describe("timeline screen: lane query over HTTP", () => {
  test("answers { rows } for the requested window", async () => {
    expect(await eventIds(FIRST_HALF_OF_2027)).toEqual(["e1", "e2", "e3"]);
  });

  test("a market filter narrows the rows and keeps the all-market entries", async () => {
    expect(await eventIds({ ...FIRST_HALF_OF_2027, market: "de" })).toEqual(["e1", "e3"]);
    expect(await eventIds({ ...FIRST_HALF_OF_2027, market: "en" })).toEqual(["e2", "e3"]);
  });

  test("a window without entries answers an empty list", async () => {
    expect(await eventIds({ from: "2030-01-01", to: "2030-12-31" })).toEqual([]);
  });

  test("a from that is not an ISO date is rejected with 400", async () => {
    const rejected = await stack.http.queryErr(
      EVENT_LANE_QUERY,
      { from: "next tuesday", to: "2027-06-30" },
      user,
    );

    expect(rejected.httpStatus).toBe(400);
  });
});
