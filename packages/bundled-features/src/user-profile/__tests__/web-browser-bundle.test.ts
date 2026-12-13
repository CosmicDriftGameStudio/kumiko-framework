import { describe, expect, test } from "bun:test";

// A web entry that reaches a server barrel (database, redis) cannot boot in a browser: the dev
// server stops on the first Node builtin. Bundling for the browser is the cheapest proof.
describe("user-profile/web", () => {
  test("bundles for the browser without server code", async () => {
    const result = await Bun.build({
      entrypoints: [new URL("../web/index.ts", import.meta.url).pathname],
      target: "browser",
    });
    expect(result.logs.map((log) => log.message)).toEqual([]);
    expect(result.success).toBe(true);
  });
});
