// Runs the start command from each sample README the way a fresh clone does: no settings file,
// no secrets in the environment. Playwright starts the apps with its own environment, so it
// stays green while `bun run dev` is broken.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const PARALLEL_STARTS = 3;
const START_LIMIT_MS = 60_000;
const PASSED_THROUGH = ["PATH", "HOME", "TMPDIR", "TEST_DATABASE_URL", "REDIS_URL"] as const;

const appsDir = join(import.meta.dir, "..", "samples", "apps");
const cleanEnv = Object.fromEntries(
  PASSED_THROUGH.flatMap((name) => {
    const value = process.env[name];
    return value === undefined ? [] : [[name, value]];
  }),
);

async function fetchOk(url: string): Promise<string | undefined> {
  const response = await fetch(url).catch(() => undefined);
  return response?.ok ? await response.text() : undefined;
}

async function startApp(app: string): Promise<string | undefined> {
  const cwd = join(appsDir, app);
  const { scripts } = JSON.parse(readFileSync(join(cwd, "package.json"), "utf8")) as {
    scripts: Record<string, string>;
  };
  const origin = `http://localhost:${scripts["dev"]?.match(/^PORT=(\d+) /)?.[1]}`;
  if ((await fetchOk(origin)) !== undefined) return `${origin} is already in use`;

  const server = Bun.spawn(["bun", "run", "dev"], {
    cwd,
    env: cleanEnv,
    stdout: "pipe",
    stderr: "pipe",
    detached: true,
  });
  const output = Promise.all([
    new Response(server.stdout).text(),
    new Response(server.stderr).text(),
  ]);
  const stop = (): void => {
    if (server.exitCode === null) process.kill(-server.pid, "SIGTERM");
  };

  const deadline = Date.now() + START_LIMIT_MS;
  let problem: string | undefined = `no page at ${origin} within ${START_LIMIT_MS / 1000}s`;
  while (Date.now() < deadline && server.exitCode === null) {
    const html = await fetchOk(origin);
    if (html !== undefined) {
      const script = html.match(/<script[^>]+src="(\/[^"]+)"/)?.[1];
      if (script === undefined) problem = "the page loads no script";
      else if (await fetchOk(origin + script)) problem = undefined;
      else problem = `${script} does not load`;
      break;
    }
    await Bun.sleep(200);
  }
  if (server.exitCode !== null) problem = `exited with code ${server.exitCode}`;
  stop();
  await server.exited;
  return problem && `${problem}\n${(await output).join("\n").slice(-2000)}`;
}

const queue = readdirSync(appsDir).filter((app) => existsSync(join(appsDir, app, "package.json")));
let failed = 0;
await Promise.all(
  Array.from({ length: PARALLEL_STARTS }, async () => {
    for (let app = queue.shift(); app !== undefined; app = queue.shift()) {
      const startedAt = Date.now();
      const problem = await startApp(app);
      if (problem !== undefined) failed += 1;
      const seconds = ((Date.now() - startedAt) / 1000).toFixed(1);
      console.log(`${problem === undefined ? "ok  " : "FAIL"} ${app} (${seconds}s) ${problem ?? ""}`);
    }
  }),
);
process.exit(failed === 0 ? 0 : 1);
