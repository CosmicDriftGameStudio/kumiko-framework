import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const KUMIKO_DEV = resolve(import.meta.dir, "../../bin/kumiko-dev.ts");
let dir: string;
let server: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "kumiko-dev-bin-"));
  server = join(dir, "src", "server.ts");
  mkdirSync(join(dir, "src"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function kumikoDev(bunFlags: readonly string[] = [], serverArgs: readonly string[] = []) {
  const command = [process.execPath, ...bunFlags, KUMIKO_DEV, "src/server.ts", ...serverArgs];
  return Bun.spawn(command, { cwd: dir, stdout: "pipe", stderr: "pipe" });
}

async function untilWaitingForASave(stderr: ReadableStream<Uint8Array>): Promise<void> {
  let errors = "";
  for await (const chunk of stderr) {
    errors += new TextDecoder().decode(chunk);
    if (errors.includes("when a file in src is saved")) return;
  }
}

test("the server process gets the preload and its own arguments", async () => {
  writeFileSync(join(dir, "preload.ts"), "globalThis.preloaded = true;");
  writeFileSync(server, "console.log(globalThis.preloaded, ...process.argv.slice(2));");
  const run = kumikoDev(["--preload", "./preload.ts"], ["--port", "1"]);
  expect(await new Response(run.stdout).text()).toBe("true --port 1\n");
});

test("a flag in place of the server file is refused, not handed to bun", async () => {
  const run = Bun.spawn([process.execPath, KUMIKO_DEV, "--eval=console.log('ran')"], {
    cwd: dir,
    stdout: "pipe",
    stderr: "pipe",
  });
  expect(await new Response(run.stdout).text()).toBe("");
  expect(await run.exited).toBe(2);
});

test("a server that never came up exits with its code", async () => {
  writeFileSync(server, "process.exit(3);");
  expect(await kumikoDev().exited).toBe(3);
});

test("a fix saved while the broken server is still starting is not missed", async () => {
  const slowlyBroken = "await Bun.sleep(400); process.exit(1);";
  writeFileSync(
    server,
    `require("node:fs").writeFileSync(import.meta.path, ${JSON.stringify(`console.log("up");${slowlyBroken}`)}); process.exit(75);`,
  );
  const run = kumikoDev();
  let output = "";
  for await (const chunk of run.stdout) {
    output += new TextDecoder().decode(chunk);
    if (output.includes("up")) writeFileSync(server, "process.exit(0);");
  }
  expect(await run.exited).toBe(0);
});

test("a folder the crashing server creates and removes is no edit", async () => {
  const crash = `
    const { mkdirSync, rmSync } = require("node:fs");
    mkdirSync("src/probe");
    rmSync("src/probe", { recursive: true });
    console.log("started");
    process.exit(1);`;
  writeFileSync(
    server,
    `require("node:fs").writeFileSync(import.meta.path, ${JSON.stringify(crash)}); process.exit(75);`,
  );
  const run = kumikoDev();
  await untilWaitingForASave(run.stderr);
  // Several polls long: a wrong restart would print "started" again.
  await Bun.sleep(1500);
  run.kill("SIGKILL");
  const output = await new Response(run.stdout).text();
  expect(output.match(/^started$/gm)).toHaveLength(1);
});

test("a server broken by an edit starts again once the file is fixed", async () => {
  // Exit 75 is what the dev server raises when a watched file changed.
  const breaksItself = `require("node:fs").writeFileSync(import.meta.path, "a typo"); process.exit(75);`;
  writeFileSync(server, breaksItself);
  const run = kumikoDev();
  await untilWaitingForASave(run.stderr);
  writeFileSync(server, 'console.log("fixed");');
  expect(await new Response(run.stdout).text()).toEndWith("starting again…\nfixed\n");
});
