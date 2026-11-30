import { describe, expect, test } from "bun:test";
import { join } from "node:path";

const fixtureDir = join(import.meta.dir, "../../test-fixtures/asset-modules-preset");
const tscBin = join(import.meta.dir, "../../../../node_modules/.bin/tsc");

async function typecheck(project: string): Promise<{ exitCode: number; output: string }> {
  const proc = Bun.spawn([tscBin, "--noEmit", "-p", join(fixtureDir, project)], {
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  return { exitCode, output: stdout + stderr };
}

// `files` in the preset is inherited next to an app-owned `include`; the fixture has no
// declaration file of its own, only asset imports.
describe("tsconfig.app.json asset modules", () => {
  test("an app extending the preset imports .md (text), .woff2 and .txt without its own d.ts", async () => {
    const result = await typecheck("tsconfig.json");
    expect(result.output).toBe("");
    expect(result.exitCode).toBe(0);
  });

  test("app declarations of the same modules merge with the preset instead of clashing", async () => {
    const result = await typecheck("tsconfig.collision.json");
    expect(result.output).not.toContain("Duplicate identifier");
    expect(result.exitCode).toBe(0);
  });

  // Metro resolves a png import to a number; the preset must leave that declaration to the app.
  test("an app-side *.png declaration typed as number does not collide with the preset", async () => {
    const result = await typecheck("tsconfig.collision.json");
    expect(result.output).not.toContain("png-consumer");
    expect(result.exitCode).toBe(0);
  });
});
