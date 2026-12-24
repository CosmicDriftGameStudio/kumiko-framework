import { describe, expect, test } from "bun:test";
import { createBoundedLoadCache } from "../bounded-load-cache.ts";

function cacheOf(maximum: number) {
  const disposed: string[] = [];
  const cache = createBoundedLoadCache<string>(maximum, (value) => disposed.push(value));
  const load = (key: string) => cache.load(key, () => Promise.resolve(key));
  const loadAndRelease = async (key: string) => {
    await load(key);
    cache.retain(key)();
  };
  return { cache, disposed, load, loadAndRelease };
}

describe("createBoundedLoadCache", () => {
  test("keeps two different sources side by side and reuses a cached load", async () => {
    const { cache, disposed } = cacheOf(4);
    let loads = 0;
    const load = (value: string) => () => {
      loads += 1;
      return Promise.resolve(value);
    };
    expect(await cache.load("a", load("A"))).toBe("A");
    expect(await cache.load("b", load("B"))).toBe("B");
    expect(await cache.load("a", load("A2"))).toBe("A");
    expect(loads).toBe(2);
    expect(disposed).toEqual([]);
  });

  test("a fifth source evicts and disposes only the oldest idle one", async () => {
    const { cache, disposed, load, loadAndRelease } = cacheOf(4);
    await loadAndRelease("a");
    await loadAndRelease("b");
    await loadAndRelease("c");
    await loadAndRelease("d");
    await load("e");
    await Promise.resolve();
    expect(disposed).toEqual(["a"]);
    let reloads = 0;
    await cache.load("a", () => {
      reloads += 1;
      return Promise.resolve("a");
    });
    expect(reloads).toBe(1);
  });

  test("a retained entry is not evicted or disposed until its last user releases it", async () => {
    const { cache, disposed, load, loadAndRelease } = cacheOf(2);
    await load("a");
    const releaseFirst = cache.retain("a");
    const releaseSecond = cache.retain("a");
    await loadAndRelease("b");
    await loadAndRelease("c");
    await load("d");
    await Promise.resolve();
    expect(disposed).not.toContain("a");
    expect(disposed).toEqual(["b", "c"]);

    releaseFirst();
    await Promise.resolve();
    expect(disposed).not.toContain("a");

    releaseSecond();
    await load("e");
    await Promise.resolve();
    expect(disposed).toEqual(["b", "c", "a"]);
  });

  test("documents loaded in one commit survive until their consumers retain them", async () => {
    const { cache, disposed, load } = cacheOf(4);
    const keys = ["a", "b", "c", "d", "e"];
    await Promise.all(keys.map(load));
    await Promise.resolve();
    expect(disposed).toEqual([]);

    keys.map(cache.retain);
    await Promise.resolve();
    expect(disposed).toEqual([]);
  });

  test("entries nobody ever retained are still bounded at twice the maximum", async () => {
    const { disposed, load } = cacheOf(2);
    await load("a");
    await load("b");
    await load("c");
    await load("d");
    await load("e");
    await Promise.resolve();
    expect(disposed).toEqual(["a"]);
  });

  test("a handled failure that shouldKeep rejects is retried on the next call", async () => {
    type Result = { readonly ok: boolean };
    const { load: get } = createBoundedLoadCache<Result>(
      4,
      () => {},
      (result) => result.ok,
    );
    expect(await get("doc", () => Promise.resolve({ ok: false }))).toEqual({ ok: false });
    await Promise.resolve();
    expect(await get("doc", () => Promise.resolve({ ok: true }))).toEqual({ ok: true });
    let reloads = 0;
    await get("doc", () => {
      reloads += 1;
      return Promise.resolve({ ok: true });
    });
    expect(reloads).toBe(0);
  });
});
