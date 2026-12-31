import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const packageDir = resolve(import.meta.dir, "../..");
let dir: string;

beforeAll(() => {
  // Inside the package, so `@import "tailwindcss"` resolves.
  dir = mkdtempSync(join(packageDir, ".stylesheet-watcher-"));
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

test("a changed stylesheet is rebuilt although the server has no terminal", async () => {
  const entry = join(dir, "styles.css");
  const script = join(dir, "start.ts");
  writeFileSync(entry, ".marker { color: red; }\n");
  writeFileSync(
    script,
    `import { startDevStylesheet } from ${JSON.stringify(join(packageDir, "src/create-kumiko-server-stylesheet.ts"))};
const pipeline = await startDevStylesheet({ stylesheet: ${JSON.stringify(entry)}, stylesheetWatch: true } as never);
if (!pipeline) throw new Error("no stylesheet pipeline");
const { readFileSync, writeFileSync } = await import("node:fs");
// The watcher picks a change up only once it runs, so the change is repeated until it lands.
for (let n = 0; !readFileSync(pipeline.outPath, "utf8").includes("blue"); n++) {
  writeFileSync(${JSON.stringify(entry)}, ".marker { color: blue; order: " + n + "; }\\n");
  await Bun.sleep(200);
}
pipeline.kill();
process.exit(0);
`,
  );
  const server = Bun.spawn([process.execPath, script], {
    cwd: packageDir,
    stdin: "ignore",
    stdout: "ignore",
    stderr: "ignore",
  });
  const giveUp = setTimeout(() => server.kill(), 4000);
  const exitCode = await server.exited;
  clearTimeout(giveUp);
  expect(server.signalCode).toBeNull();
  expect(exitCode).toBe(0);
});
