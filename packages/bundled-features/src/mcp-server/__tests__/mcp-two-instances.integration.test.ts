// Two app instances on one database and one Redis, as two pods behind a load balancer.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { createRedisLoginRateLimiter } from "@cosmicdrift/kumiko-framework/api";
import {
  createTestRedis,
  dropTestDb,
  setupTestStack,
  type TestRedis,
  type TestStack,
} from "@cosmicdrift/kumiko-testing/stack";
import { CALLS_PER_MINUTE, mcpApp, mcpClient } from "./mcp-stage.ts";

const ORIGIN_FIRST = "https://first.example.com";
const ORIGIN_SECOND = "https://second.example.com";
// Both stacks adopt this one database; the first creates it, the cleanup below drops it.
const dbName = `kumiko_test_mcp2_${crypto.randomUUID().slice(0, 8)}`;

let sharedRedis: TestRedis;
let first: TestStack;
let second: TestStack;

const buildInstance = (getStack: () => TestStack, origin: string) =>
  setupTestStack(
    mcpApp(getStack, {
      dbName,
      persistentDb: true,
      scopes: { tickets: { label: "Tickets", read: ["crm:query:ticket:*"] } },
      mcp: { originAllowlist: [origin] },
      authConfig: {
        patRateLimiter: createRedisLoginRateLimiter(sharedRedis.redis, CALLS_PER_MINUTE, 60_000),
      },
    }),
  );

beforeAll(async () => {
  sharedRedis = await createTestRedis();
  first = await buildInstance(() => first, ORIGIN_FIRST);
  second = await buildInstance(() => second, ORIGIN_SECOND);
});

afterAll(async () => {
  await second.cleanup();
  await first.cleanup();
  await sharedRedis.cleanup();
  await dropTestDb(process.env["TEST_DATABASE_URL"] ?? "", dbName);
});

test("calls spread over two instances share one limit: the 121st is 429", async () => {
  const { token } = await mcpClient(first).tokenFor("tickets:read");
  const statuses: number[] = [];
  for (let calls = 0; calls <= CALLS_PER_MINUTE; calls++) {
    const instance = calls % 2 === 0 ? first : second;
    statuses.push((await mcpClient(instance).ping(token)).status);
  }
  expect(statuses).toEqual([...Array(CALLS_PER_MINUTE).fill(200), 429]);
});

test("each instance answers with its own handler, not the other app's", async () => {
  const { token } = await mcpClient(first).tokenFor("tickets:read");
  const status = async (instance: TestStack, origin: string) =>
    (await mcpClient(instance).ping(token, { origin })).status;
  expect(await status(first, ORIGIN_FIRST)).toBe(200);
  expect(await status(first, ORIGIN_SECOND)).toBe(403);
  expect(await status(second, ORIGIN_SECOND)).toBe(200);
  expect(await status(second, ORIGIN_FIRST)).toBe(403);
});
