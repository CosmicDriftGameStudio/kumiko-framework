import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";
import { chmodSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { REPO_CHECKS } from "@cosmicdrift/kumiko-guards";
import {
  checkDeployDrift,
  render,
  type ScaffoldDeployOptions,
  type ScaffoldedFile,
  scaffoldDeploy,
} from "../scaffold-deploy.ts";
import { devServers, runProcess, textOf } from "./dev-server-stage.ts";

const { folder } = devServers();
afterEach(() => mock.restore());

const PRIVATE_DEPENDENCY = { "@cosmicdriftgamestudio/kumiko-ai-foundation": "^0.2.0" };

const databaseUrl = (user: string, database: string) =>
  `postgresql://${user}:$(urlencode "$DB_PASSWORD")@db:5432/${database}"`;

/** Files of an app whose package.json has this kumiko.deploy section. */
const deployConfig = (deploy: object) => ({
  "package.json": { name: "myapp", kumiko: { deploy } },
});

/** Scaffolds deploy/ for "myapp" into a new folder with these files. */
function scaffolded(
  files: Parameters<typeof folder>[0] = {},
  options: Partial<ScaffoldDeployOptions> = {},
) {
  const destination = folder(files);
  const { detected } = scaffoldDeploy({ appName: "myapp", destination, ...options });
  const text = textOf(join(destination, "deploy"));
  return {
    destination,
    detected,
    dockerfile: text("Dockerfile"),
    migrateStep: text("migrate-step.sh"),
  };
}

describe("written files", () => {
  test("generates Dockerfile, Dockerfile.dockerignore and migrate-step.sh", () => {
    const destination = folder();
    const result = scaffoldDeploy({ appName: "myapp", destination });
    expect(result.destination).toBe(join(destination, "deploy"));
    expect(result.files).toHaveLength(3);
    expect(result.files.every((file) => file.written)).toBe(true);
    const text = textOf(result.destination);
    expect(text("Dockerfile")).not.toBe("");
    expect(text("Dockerfile.dockerignore")).toContain("\n**/.env*\n");
    expect(text("migrate-step.sh")).not.toBe("");
  });

  test.each<[string, boolean, Omit<ScaffoldedFile, "path">, RegExp]>([
    ["keeps an existing file", false, { written: false, reason: "exists" }, /^# hand-tuned$/],
    ["force replaces it", true, { written: true, reason: "force" }, /Production-Image for myapp/],
  ])("%s and says so", (_what, force, outcome, content) => {
    const { destination } = scaffolded();
    const path = join(destination, "deploy", "Dockerfile");
    writeFileSync(path, "# hand-tuned");
    const again = scaffoldDeploy({ appName: "myapp", destination, force });
    expect(again.files.find((file) => file.path === path)).toEqual({ path, ...outcome });
    expect(textOf(destination)("deploy/Dockerfile")).toMatch(content);
  });

  test("force in a fresh directory gives no reason, because nothing was overwritten", () => {
    const result = scaffoldDeploy({ appName: "myapp", destination: folder(), force: true });
    expect(result.files.map(({ written, reason }) => ({ written, reason }))).toStrictEqual([
      { written: true, reason: undefined },
      { written: true, reason: undefined },
      { written: true, reason: undefined },
    ]);
  });

  test.each(["MyApp", "my_app", "1app"])("rejects the app name %s (kebab-case)", (appName) => {
    expect(() => scaffolded({}, { appName })).toThrow(/kebab-case/);
  });

  test.each([0, 70000])("rejects the port %d", (port) => {
    expect(() => scaffolded({}, { port })).toThrow(/1\.\.65535/);
  });
});

describe("Dockerfile", () => {
  test("carries app name and port", () => {
    const { dockerfile } = scaffolded({}, { port: 4242 });
    expect(dockerfile).toContain("Production-Image for myapp");
    expect(dockerfile).toContain("ENV PORT=4242");
    expect(dockerfile).toContain("EXPOSE 4242");
  });

  test("listens on port 3000 by default", () => {
    const { dockerfile } = scaffolded();
    expect(dockerfile).toContain("ENV PORT=3000");
    expect(dockerfile).toContain("EXPOSE 3000");
  });

  // createBunServer (infra) overrides the container command with `exec ./start.sh`; without the
  // file the pod exits with 127.
  test("creates start.sh inside the image", () => {
    const { dockerfile } = scaffolded();
    expect(dockerfile).toContain("> ./start.sh && chmod +x ./start.sh");
    expect(dockerfile).toContain("exec bun run server.js");
  });

  // Migrations run as `kumiko schema apply` on kumiko/migrations/*.sql. References to the old
  // drizzle files broke fresh deploys.
  test("copies kumiko/migrations and nothing of drizzle", () => {
    const { dockerfile } = scaffolded();
    expect(dockerfile).toContain(
      "COPY --from=build --chown=app:app /app/kumiko/migrations ./kumiko/migrations",
    );
    expect(dockerfile).toContain(
      "COPY --from=build --chown=app:app /app/dist-server ./\nCOPY --from=deps --chown=app:app /app/node_modules ./node_modules",
    );
    expect(dockerfile).not.toContain("/app/dist-server/drizzle.config.ts");
    expect(dockerfile).not.toContain("COPY --from=build --chown=app:app /app/drizzle ./drizzle");
    expect(dockerfile).not.toContain("KUMIKO_MIGRATION_HOOKS");
    expect(dockerfile).not.toContain("migration-hooks.js");
  });

  test("installs target-arch node_modules on the build platform, runtime stays on target", () => {
    const { dockerfile } = scaffolded();
    expect(dockerfile).toMatch(
      /FROM --platform=\$BUILDPLATFORM oven\/bun:\$\{BUN_VERSION\}-alpine AS deps/,
    );
    expect(dockerfile).toContain("bun install --production --frozen-lockfile --os=linux --cpu=");
    expect(dockerfile).toContain("amd64) echo x64");
    expect(dockerfile).toContain("arm64) echo arm64");
    expect(dockerfile).toMatch(
      /bun install --production --frozen-lockfile --os=linux [^\n]*--ignore-scripts\n/,
    );
    expect(dockerfile).toMatch(/FROM oven\/bun:\$\{BUN_VERSION\}-alpine AS runtime/);
  });

  test("has no seeds block without seeds/", () => {
    const { detected, dockerfile } = scaffolded();
    expect(detected.hasSeeds).toBe(false);
    expect(dockerfile).not.toContain("COPY --from=build --chown=app:app /app/seeds ./seeds");
    expect(dockerfile).not.toContain("ES-Operations seed migrations");
  });

  test("copies seeds/ when it exists", () => {
    const { detected, dockerfile } = scaffolded({ "seeds/.keep": "" });
    expect(detected.hasSeeds).toBe(true);
    expect(dockerfile).toContain("COPY --from=build --chown=app:app /app/seeds ./seeds");
    expect(dockerfile).toContain("ES-Operations seed migrations");
  });
});

describe("Dockerfile install step", () => {
  const privateApp = { "package.json": { name: "myapp", dependencies: PRIVATE_DEPENDENCY } };

  test("private packages without a registry config are rejected", () => {
    expect(() => scaffolded(privateApp)).toThrow(/bunfig\.toml or \.npmrc/);
  });

  test("private packages mount the registry secret, manifests are copied first", () => {
    const { detected, dockerfile } = scaffolded({
      ...privateApp,
      "bunfig.toml": "[install.scopes]\n",
    });
    expect(detected.hasPrivateGhPackages).toBe(true);
    expect(detected.installFromFullTree).toBe(false);
    expect(detected.registryConfigFiles).toEqual(["bunfig.toml"]);
    expect(dockerfile).toContain(
      "COPY package.json bun.lock bunfig.toml ./\nRUN --mount=type=secret,id=npm_auth_token,env=GITHUB_TOKEN bun install --frozen-lockfile",
    );
    expect(dockerfile).not.toContain("NPM_AUTH_TOKEN");
    expect(dockerfile).not.toMatch(/^(ARG|ENV) .*(NPM_AUTH_TOKEN|GITHUB_TOKEN)/m);
    expect(dockerfile).toMatch(
      /FROM .* AS runtime\n(?:#[^\n]*\n)*ARG BUILD_VERSION=dev\nARG BUILD_TIME=unknown/,
    );
  });

  test("public packages need no registry secret", () => {
    const { detected, dockerfile } = scaffolded({
      "package.json": {
        name: "myapp",
        dependencies: {
          "@cosmicdrift/kumiko-framework": "^0.8.0",
          "@cosmicdrift/kumiko-bundled-features": "^0.8.0",
        },
      },
    });
    expect(detected.hasPrivateGhPackages).toBe(false);
    expect(dockerfile).not.toContain("NPM_AUTH_TOKEN");
    expect(dockerfile).not.toContain("--mount=type=secret");
    expect(dockerfile).toContain("RUN bun install --frozen-lockfile");
  });

  test("copies an .npmrc before the install", () => {
    const { detected, dockerfile } = scaffolded({
      "package.json": { name: "myapp" },
      ".npmrc": "@cosmicdriftgamestudio:registry=https://npm.pkg.github.com\n",
    });
    expect(detected.registryConfigFiles).toEqual([".npmrc"]);
    expect(dockerfile).toContain("COPY package.json bun.lock .npmrc ./");
  });

  test("a workspaces app copies the full tree before the install", () => {
    const { detected, dockerfile } = scaffolded({
      "package.json": { name: "myapp", workspaces: ["packages/*"] },
    });
    expect(detected.installFromFullTree).toBe(true);
    expect(dockerfile).toContain("COPY . .\nRUN bun install --frozen-lockfile\nRUN bun run build");
    expect(dockerfile).not.toContain("COPY package.json bun.lock");
  });

  test("a file: dependency copies the full tree without a workspaces field", () => {
    const { detected } = scaffolded({
      "package.json": { name: "myapp", dependencies: { "local-lib": "file:./vendor/local-lib" } },
    });
    expect(detected.installFromFullTree).toBe(true);
  });

  test.each([
    ["manifests-first", {}],
    ["full-tree", { "local-kit": "file:./packages/kit" }],
  ])("%s install with private packages passes the app-dockerfile check", async (_how, extra) => {
    const { destination } = scaffolded({
      "public/index.html": "<!doctype html>",
      "bunfig.toml":
        '[install.scopes]\n"@cosmicdriftgamestudio" = { url = "https://npm.pkg.github.com", token = "$GITHUB_TOKEN" }\n',
      "package.json": { name: "myapp", dependencies: { ...PRIVATE_DEPENDENCY, ...extra } },
    });
    const outcome = await REPO_CHECKS.find((check) => check.name === "app-dockerfile")?.run([
      {
        name: "myapp",
        absPath: destination,
        kind: "app",
        manifest: { kind: "app", sourceRoots: ["src"], testGlobs: [] },
        manifestSource: "file",
      },
    ]);
    expect(outcome?.matchedFiles).toBe(1);
    expect(outcome?.violations).toEqual([]);
    expect(outcome?.warnings).toEqual([]);
  });

  test("a malformed package.json warns and counts as an app without private packages", () => {
    const warn = spyOn(console, "warn").mockImplementation(() => {});
    const { detected } = scaffolded({ "package.json": "{ this is not json" });
    expect(detected.hasPrivateGhPackages).toBe(false);
    expect(detected.installFromFullTree).toBe(false);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]?.[0]).toContain("is not valid JSON");
    expect(warn.mock.calls[0]?.[0]).toContain("falls back to the defaults");
  });

  test("dependencies of an unexpected shape warn, kumiko.deploy still counts", () => {
    const warn = spyOn(console, "warn").mockImplementation(() => {});
    const { detected, migrateStep } = scaffolded({
      "package.json": {
        name: "myapp",
        dependencies: "not-an-object",
        kumiko: { deploy: { dbUser: "kumiko" } },
      },
    });
    expect(detected.hasPrivateGhPackages).toBe(false);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]?.[0]).not.toContain("not valid JSON");
    expect(warn.mock.calls[0]?.[0]).toContain("unexpected dependencies/workspaces shape");
    expect(migrateStep).toContain(databaseUrl("kumiko", "myapp"));
  });
});

describe("migrate-step.sh", () => {
  test("carries app name and GitHub org and keeps the password out of the arguments", () => {
    const { migrateStep } = scaffolded({}, { githubOrg: "acme" });
    expect(migrateStep).toContain("myapp pre-deploy migrate step");
    expect(migrateStep).toContain("ghcr.io/acme/myapp:latest");
    expect(migrateStep).toContain(databaseUrl("myapp", "myapp"));
    // `-e DATABASE_URL` without a value: an expanded URL would show up in `ps auxe`.
    expect(migrateStep).toContain("export DATABASE_URL=");
    expect(migrateStep).toMatch(/-e DATABASE_URL\b(?!=)/);
    expect(migrateStep).not.toContain('-e DATABASE_URL="postgresql://myapp:');
    expect(migrateStep).toMatch(/STACK_NETWORK="\$\{COMPOSE_PROJECT\}_stack"/);
    // A COMPOSE_PROJECT_NAME from .env must decide the network, so it is read first.
    expect(migrateStep.indexOf(". ./.env")).toBeGreaterThan(-1);
    expect(migrateStep.indexOf(". ./.env")).toBeLessThan(migrateStep.indexOf("COMPOSE_PROJECT="));
  });

  test("uses the default GitHub org", () => {
    expect(scaffolded().migrateStep).toContain("ghcr.io/cosmicdriftgamestudio/myapp:latest");
  });

  test("calls the schema command, the CLI knows no migrate", () => {
    const { migrateStep } = scaffolded();
    expect(migrateStep).toContain("bun /app/kumiko.js schema apply");
    expect(migrateStep).not.toContain("kumiko.js migrate apply");
  });

  test.each([
    ["without kumiko.deploy", {}],
    ['with stackNetwork "directory"', deployConfig({ stackNetwork: "directory" })],
  ])("%s it looks up the network by its exact name", (_config, files) => {
    const { migrateStep } = scaffolded(files);
    expect(migrateStep).toContain("basename");
    expect(migrateStep).toContain("docker network inspect");
    expect(migrateStep).not.toContain("docker network ls");
  });

  test("user and database are the app name by default, without an override comment", () => {
    const { migrateStep } = scaffolded();
    expect(migrateStep).toContain(databaseUrl("myapp", "myapp"));
    expect(migrateStep).not.toContain("kumiko.deploy.dbName");
  });

  test("dbUser replaces only the user", () => {
    const { migrateStep } = scaffolded(deployConfig({ dbUser: "kumiko" }));
    expect(migrateStep).toContain(databaseUrl("kumiko", "myapp"));
  });

  test("dbName replaces only the database", () => {
    const { migrateStep } = scaffolded(deployConfig({ dbName: "legacy_db" }));
    expect(migrateStep).toContain(databaseUrl("myapp", "legacy_db"));
    expect(migrateStep).toContain("package.json#kumiko.deploy.dbName");
  });

  test("dbName and dbUser can be set together", () => {
    const { detected } = scaffolded(deployConfig({ dbUser: "kumiko", dbName: "kumiko_prod" }));
    expect(detected).toMatchObject({ dbUser: "kumiko", dbName: "kumiko_prod" });
  });
});

describe("migrate-step.sh executed against a fake docker", () => {
  const FAKE_DOCKER = `#!/bin/sh
root="$(dirname "$0")/.."
if [ "$1 $2" = "network inspect" ]; then
  echo "$3" >> "$root/inspected.log"
  [ "$3" = "$KNOWN_NETWORK" ]
  exit
fi
[ "$1" = "run" ] && printf '%s' "$DATABASE_URL" > "$root/database-url.log"
exit 0
`;

  /** Runs the script in `<root>/<directory>`; only the network `known` exists. */
  async function migrate(directory: string, known: string, dotEnv: string, extraEnv = {}) {
    const root = folder({ "bin/docker": FAKE_DOCKER, [`${directory}/.env`]: dotEnv });
    chmodSync(join(root, "bin/docker"), 0o755);
    const destination = join(root, directory);
    scaffoldDeploy({ appName: "myapp", destination });
    const { code } = await runProcess(["bash", join(destination, "deploy/migrate-step.sh")], {
      cwd: destination,
      env: {
        PATH: `${join(root, "bin")}:${process.env["PATH"] ?? ""}`,
        KNOWN_NETWORK: known,
        ...extraEnv,
      },
    });
    return { code, log: textOf(root) };
  }

  test.each([
    ["the directory name, cleaned up like compose does", "My App!", "myapp_stack", {}],
    ["COMPOSE_PROJECT_NAME", "srv-dir", "custom_stack", { COMPOSE_PROJECT_NAME: "custom" }],
  ])("takes the network from %s", async (_source, directory, network, extraEnv) => {
    const { code, log } = await migrate(directory, network, "DB_PASSWORD=dummy", extraEnv);
    expect(log("inspected.log").trim()).toBe(network);
    expect(code).toBe(0);
  });

  test("percent-encodes URL-reserved characters of DB_PASSWORD in DATABASE_URL", async () => {
    const dotEnv = "DB_PASSWORD='p@ss:w/rd#%ä'\n";
    const { code, log } = await migrate("pwapp", "pwapp_stack", dotEnv);
    expect(code).toBe(0);
    expect(log("database-url.log")).toBe(
      "postgresql://myapp:p%40ss%3Aw%2Frd%23%25%C3%A4@db:5432/myapp",
    );
  });
});

describe("invalid kumiko.deploy config", () => {
  test.each([
    ["dbUser", "a;rm -rf /", /dbUser/],
    ["dbUser", "$(id)", /dbUser/],
    ["dbUser", "a b", /dbUser/],
    ["dbUser", "", /dbUser/],
    ["dbName", "a;rm -rf /", /kumiko\.deploy\.dbName/],
    ["dbName", "$(id)", /kumiko\.deploy\.dbName/],
    ["dbName", "a b", /kumiko\.deploy\.dbName/],
    ["dbName", "", /kumiko\.deploy\.dbName/],
    ["stackNetwork", "foo", /stackNetwork/],
    ["stackNetwork", "discover", /stackNetwork option was removed/],
    ["dbHost", "elsewhere", /dbHost/],
  ])("%s %j is rejected by name", (key, value, message) => {
    expect(() => scaffolded(deployConfig({ [key]: value }))).toThrow(message);
  });

  test("an over-long app name blames the app name, not kumiko.deploy.dbUser", () => {
    const appName = "a".repeat(64);
    expect(() => scaffolded({ "package.json": { name: appName } }, { appName })).toThrow(
      /appName ".*" cannot serve as the default DB user/,
    );
  });
});

describe("checkDeployDrift", () => {
  const driftOf = (destination: string) =>
    checkDeployDrift({ appName: "myapp", destination }).drifted;
  const setDeployConfig = (destination: string, deploy: object) =>
    writeFileSync(
      join(destination, "package.json"),
      JSON.stringify(deployConfig(deploy)["package.json"]),
    );

  test("reports missing when no deploy files exist yet", () => {
    const drifted = driftOf(folder());
    expect(drifted).toHaveLength(3);
    expect(drifted.every((entry) => entry.reason === "missing")).toBe(true);
  });

  test("reports a hand-edited file as differing", () => {
    const { destination } = scaffolded();
    const path = join(destination, "deploy", "Dockerfile");
    writeFileSync(path, "# hand-edited, drifted");
    expect(driftOf(destination)).toEqual([{ path, reason: "differs" }]);
  });

  test.each([
    ["without a config", {}],
    ["with a kumiko.deploy config", deployConfig({ dbUser: "kumiko" })],
  ])("reports nothing right after a scaffold %s", (_config, files) => {
    expect(driftOf(scaffolded(files).destination)).toEqual([]);
  });

  test("reports migrate-step.sh after dbUser changes in package.json", () => {
    const { destination } = scaffolded(deployConfig({ dbUser: "kumiko" }));
    setDeployConfig(destination, { dbUser: "otheruser" });
    expect(driftOf(destination)).toEqual([
      { path: join(destination, "deploy", "migrate-step.sh"), reason: "differs" },
    ]);
  });

  test("reports nothing when package.json adds the default stackNetwork", () => {
    const { destination } = scaffolded();
    setDeployConfig(destination, { stackNetwork: "directory" });
    expect(driftOf(destination)).toEqual([]);
  });
});

describe("render", () => {
  test("passes Docker/Go template syntax {{.X}} through verbatim", () => {
    const template = 'docker network ls --format "{{.Name}}"';
    expect(render(template, {}, {})).toBe(template);
  });

  test("substitutes known {{key}} placeholders", () => {
    expect(render("hello {{who}}", { who: "world" }, {})).toBe("hello world");
  });

  test("throws on a close tag without an opener instead of leaking it", () => {
    expect(() => render("line\n{{/hasSeeds}}\nmore", {}, {})).toThrow(/unconsumed mustache/);
  });

  test("keeps the content of a matched block without its close tag", () => {
    const out = render("a\n{{#flag}}\nkept\n{{/flag}}\nb", {}, { flag: true });
    expect(out).toContain("kept");
    expect(out).not.toContain("{{/flag}}");
  });
});
