import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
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

  test("a server broken by an edit starts again once the file is fixed", async () => {
    const dir = mkdtempSync(join(tmpdir(), "kumiko-dev-bin-"));
    const server = join(dir, "src", "server.ts");
    mkdirSync(join(dir, "src"));
    // Exit 75 is what the dev server raises when a watched file changed.
    writeFileSync(
      server,
      `import { writeFileSync } from "node:fs";
writeFileSync(import.meta.path, "syntax error here");
process.exit(75);
`,
    );
    const proc = Bun.spawn([process.execPath, KUMIKO_DEV, "src/server.ts"], {
      cwd: dir,
      stdout: "pipe",
      stderr: "pipe",
    });
    try {
      const decoder = new TextDecoder();
      let errors = "";
      for await (const chunk of proc.stderr) {
        errors += decoder.decode(chunk, { stream: true });
        if (errors.includes("fix the error above and save")) break;
      }
      writeFileSync(server, 'console.log("fixed");\n');

      expect(await new Response(proc.stdout).text()).toContain("starting again…\nfixed\n");
      expect(await proc.exited).toBe(0);
    } finally {
      proc.kill();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("a server that never came up exits with its code", () => {
    const dir = mkdtempSync(join(tmpdir(), "kumiko-dev-bin-"));
    try {
      writeFileSync(join(dir, "server.ts"), "process.exit(3);\n");
      const run = Bun.spawnSync([process.execPath, KUMIKO_DEV, "server.ts"], { cwd: dir });
      expect(run.exitCode).toBe(3);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
