import { afterAll, beforeAll, beforeEach } from "bun:test";
import { createLateBoundHolder } from "@cosmicdrift/kumiko-testing/helpers";
import { createTestRedis, type TestRedis } from "@cosmicdrift/kumiko-testing/stack";
import { createRateLimitResolver, type RateLimitResolver } from "../resolver.ts";

/** A resolver on a real Redis for the calling file, with empty buckets before each test. */
export function resolverForEachTest(nowMs?: () => number): () => RateLimitResolver {
  const resolver = createLateBoundHolder<RateLimitResolver>("resolver");
  let testRedis: TestRedis;
  beforeAll(async () => {
    testRedis = await createTestRedis();
    const { redis } = testRedis;
    resolver.set(createRateLimitResolver({ redis, keyPrefix: "test:rl:", nowMs }));
  });
  beforeEach(() => testRedis.flushNamespace());
  afterAll(() => testRedis?.cleanup());
  return resolver.get;
}
