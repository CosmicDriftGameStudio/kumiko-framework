import { expect, test } from "bun:test";
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { runInitDeployCli } from "../init-deploy-cli.ts";
import { devServers } from "./dev-server-stage.ts";

const { folder } = devServers();

/** Exit code and printed text of one CLI call. */
async function initDeploy(cwd: string, ...argv: string[]) {
  const logs: string[] = [];
  const errors: string[] = [];
  const out = {
    log: (message: string) => logs.push(message),
    err: (message: string) => errors.push(message),
  };
  const code = await runInitDeployCli({ argv, cwd, out });
  return { code, log: logs.join("\n"), err: errors.join("\n") };
}

test("scaffolds for --app and warns that managed files replace the command", async () => {
  const { code, log, err } = await initDeploy(folder(), "--app", "myapp");
  expect(code).toBe(0);
  expect(log).toContain("Deploy scaffolding generated");
  expect(err).toMatch(/^(?=.*deprecated)(?=.*sync-managed)/m);
});

test("takes the app name from package.json without its scope", async () => {
  const cwd = folder({ "package.json": { name: "@cosmicdrift/some-app" } });
  const { code, log } = await initDeploy(cwd);
  expect(code).toBe(0);
  expect(log).toContain("some-app");
});

test("takes the app name from the --out directory, not from the working directory", async () => {
  const cwd = folder({
    "package.json": { name: "cwd-app" },
    "other-app/package.json": { name: "@scope/out-app" },
  });
  const { code, log } = await initDeploy(cwd, "--out", join(cwd, "other-app"));
  expect(code).toBe(0);
  expect(log).toContain("out-app");
  expect(log).not.toContain("cwd-app");
});

const INVALID_CONFIG = {
  "package.json": { name: "myapp", kumiko: { deploy: { stackNetwork: "foo" } } },
};

test.each([
  ["no app name", [], {}, 1, "--app <name> is required"],
  ["--check with --force", ["--app", "myapp", "--check", "--force"], {}, 2, "mutually exclusive"],
  ["an app name that is not kebab-case", ["--app", "MyApp"], {}, 1, "kebab-case"],
  ["an invalid kumiko.deploy config", ["--app", "myapp"], INVALID_CONFIG, 1, "stackNetwork"],
])("rejects %s", async (_what, argv, files, expectedCode, message) => {
  const { code, err } = await initDeploy(folder(files), ...argv);
  expect(code).toBe(expectedCode);
  expect(err).toContain(message);
});

test("--check exits 0 when deploy/ is in sync", async () => {
  const cwd = folder();
  expect((await initDeploy(cwd, "--app", "myapp")).code).toBe(0);
  const { code, log } = await initDeploy(cwd, "--app", "myapp", "--check");
  expect(code).toBe(0);
  expect(log).toContain("in sync");
});

test("--check exits 1 for missing files and writes nothing", async () => {
  const cwd = folder();
  const { code, err } = await initDeploy(cwd, "--app", "myapp", "--check");
  expect(code).toBe(1);
  expect(err).toContain("missing");
  expect(existsSync(join(cwd, "deploy"))).toBe(false);
});

test("--check exits 1 for a stale file and names --force", async () => {
  const cwd = folder();
  await initDeploy(cwd, "--app", "myapp");
  writeFileSync(join(cwd, "deploy", "Dockerfile"), "# stale");
  const { code, err } = await initDeploy(cwd, "--app", "myapp", "--check");
  expect(code).toBe(1);
  expect(err).toContain("differs");
  expect(err).toContain("--force to regenerate");
});
