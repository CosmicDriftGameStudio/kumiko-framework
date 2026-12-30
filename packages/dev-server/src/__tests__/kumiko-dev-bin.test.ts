import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const KUMIKO_DEV = resolve(import.meta.dir, "../../bin/kumiko-dev.ts");

describe("kumiko-dev", () => {
  test("the server process gets the preload and its own arguments", () => {
    const dir = mkdtempSync(join(tmpdir(), "kumiko-dev-bin-"));
    try {
      const preload = join(dir, "preload.ts");
      const server = join(dir, "server.ts");
      writeFileSync(preload, "globalThis.preloaded = true;\n");
      writeFileSync(
        server,
        "console.log(JSON.stringify([globalThis.preloaded === true, ...process.argv.slice(2)]));\n",
      );

      const run = Bun.spawnSync([
        process.execPath,
        "--preload",
        preload,
        KUMIKO_DEV,
        server,
        "--port",
        "1",
      ]);

      expect(run.stderr.toString()).toBe("");
      expect(JSON.parse(run.stdout.toString())).toEqual([true, "--port", "1"]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
