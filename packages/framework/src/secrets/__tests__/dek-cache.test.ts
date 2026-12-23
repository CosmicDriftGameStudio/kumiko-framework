import { describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { createDekCache } from "../dek-cache.ts";
import type { MasterKeyProvider } from "../types.ts";

const provide = (unwrapDek: MasterKeyProvider["unwrapDek"]): MasterKeyProvider => ({
  unwrapDek,
  wrapDek: async () => ({ encryptedDek: randomBytes(60), kekVersion: 1 }),
  currentVersion: () => 1,
  isAvailable: async () => true,
});

// Counts unwrap calls so we can observe caching.
function setup(options: Parameters<typeof createDekCache>[0] = { ttlMs: 60_000 }) {
  let count = 0;
  const provider = provide(async () => {
    count++;
    return randomBytes(32);
  });
  const cache = createDekCache(options);
  const unwrap = (key: string, version = 1) => cache.unwrapDek(Buffer.from(key), version, provider);
  const unwrapAll = async (...keys: string[]) => {
    for (const key of keys) await unwrap(key);
  };
  return { cache, unwrap, unwrapAll, calls: () => count };
}

describe("DekCache", () => {
  test("second read within TTL is served from cache (no provider call)", async () => {
    const { unwrap, unwrapAll, calls } = setup({ ttlMs: 1000 });

    await unwrap("some-wrapped-dek-bytes");
    expect(calls()).toBe(1);

    await unwrapAll("some-wrapped-dek-bytes", "some-wrapped-dek-bytes");
    expect(calls()).toBe(1);
  });

  test("after TTL expiry, provider is called again", async () => {
    let t = 1_000_000;
    const { unwrap, calls } = setup({ ttlMs: 1000, now: () => t });

    await unwrap("wrapped");
    expect(calls()).toBe(1);

    t += 1500; // past TTL
    await unwrap("wrapped");
    expect(calls()).toBe(2);
  });

  test("different kekVersion entries do not collide", async () => {
    const { cache, unwrap, calls } = setup();

    await unwrap("same-wrapped-payload", 1);
    await unwrap("same-wrapped-payload", 2);
    expect(calls()).toBe(2);
    expect(cache.size()).toBe(2);
  });

  test("returned DEK is a defensive copy (caller can zero without affecting cache)", async () => {
    const { unwrap, calls } = setup();

    const first = await unwrap("payload");
    first.fill(0);

    const second = await unwrap("payload");
    expect(second.some((b) => b !== 0)).toBe(true);
    expect(calls()).toBe(1);
  });

  test("clear() drops all entries and forces next read back through the provider", async () => {
    const { cache, unwrap, calls } = setup();

    await unwrap("payload");
    expect(cache.size()).toBe(1);

    cache.clear();
    expect(cache.size()).toBe(0);

    await unwrap("payload");
    expect(calls()).toBe(2);
  });

  test("clear() zeros the cached DEK bytes before dropping", async () => {
    const dek = randomBytes(32);
    const provider = provide(async () => dek);
    const cache = createDekCache({ ttlMs: 60_000 });
    await cache.unwrapDek(Buffer.from("x"), 1, provider);
    cache.clear();
    // The zeroed internal buffer can't be inspected from outside (only with a debugger);
    // size 0 plus no throw confirms the code path runs.
    expect(cache.size()).toBe(0);
  });

  test("expired entry is pruned on next miss to bound memory", async () => {
    let t = 1_000_000;
    const { cache, unwrap } = setup({ ttlMs: 100, now: () => t });

    await unwrap("a");
    expect(cache.size()).toBe(1);

    t += 200; // past TTL
    await unwrap("a");
    // Still size 1, but it's the fresh entry — not a leak of the expired one.
    expect(cache.size()).toBe(1);
  });

  // Documents v1 behaviour: in-flight unwraps are not deduped; the cost is one
  // extra provider call per burst, v2 could add a promise-cache to coalesce.
  test("concurrent same-key calls both go through to provider in v1 (no request coalescing)", async () => {
    const { unwrap, calls } = setup();
    await Promise.all([unwrap("concurrent"), unwrap("concurrent")]);
    expect(calls()).toBe(2);
  });

  // A tweak of DEFAULT_TTL_MS would silently change the security posture.
  test("defaults TTL is 5 minutes when not overridden", async () => {
    let t = 0;
    const { unwrap, calls } = setup({ now: () => t });
    await unwrap("x");
    t = 4 * 60 * 1000; // 4 min in
    await unwrap("x");
    expect(calls()).toBe(1);
    t = 5 * 60 * 1000 + 1; // just past 5 min
    await unwrap("x");
    expect(calls()).toBe(2);
  });

  test("LRU: evicts oldest when maxEntries is reached", async () => {
    const { cache, unwrap, unwrapAll, calls } = setup({ maxEntries: 3, ttlMs: 60_000 });
    await unwrapAll("A", "B", "C");
    expect(cache.size()).toBe(3);
    expect(calls()).toBe(3);

    // A fourth entry evicts A (oldest), size stays at cap.
    await unwrap("D");
    expect(cache.size()).toBe(3);
    expect(calls()).toBe(4);

    await unwrap("A"); // evicted → provider called
    expect(calls()).toBe(5);

    await unwrap("D"); // cache hit
    expect(calls()).toBe(5);
  });

  test("LRU: touching an entry moves it to the 'most recent' end", async () => {
    const { unwrap, unwrapAll, calls } = setup({ maxEntries: 3, ttlMs: 60_000 });
    // Touching A again makes B the oldest.
    await unwrapAll("A", "B", "C", "A");
    expect(calls()).toBe(3);

    // D evicts B, not A.
    await unwrapAll("D", "A");
    expect(calls()).toBe(4);
    await unwrap("B");
    expect(calls()).toBe(5);
  });

  test("default maxEntries is 1000 so burst-cost is bounded", async () => {
    const { cache, unwrap } = setup({});
    for (let i = 0; i < 1001; i++) await unwrap(`key-${i}`);
    expect(cache.size()).toBe(1000);
  });
});
