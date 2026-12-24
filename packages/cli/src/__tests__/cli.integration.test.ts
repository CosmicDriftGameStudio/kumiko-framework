import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { runKumiko, temporaryDirectory } from "./cli-stage";

const packageManifest: { version: string } = await Bun.file(
  join(import.meta.dir, "../../package.json"),
).json();

describe("kumiko cli", () => {
  const workspace = temporaryDirectory();
  const kumiko = (...argv: string[]) => runKumiko(workspace, argv);
  const missingFiles = (directory: string, files: readonly string[]) =>
    files.filter((file) => !existsSync(join(directory, file)));

  test("--help prints commands + docs link", async () => {
    const { code, logs } = await kumiko("--help");
    expect(code).toBe(0);
    expect(logs).toContain("kumiko new app");
    expect(logs).toContain("kumiko add feature");
    expect(logs).toContain("docs.kumiko.rocks");
    expect(logs).toContain(`kumiko v${packageManifest.version}`);
  });

  test("no args prints help", async () => {
    const { code, logs } = await kumiko();
    expect(code).toBe(0);
    expect(logs).toContain("kumiko new app");
  });

  test("--version prints the package.json version", async () => {
    expect(await kumiko("--version")).toMatchObject({ code: 0, logs: packageManifest.version });
  });

  test.each([
    ["bogus", "unknown command"],
    ["new feature x", 'only "new app <name>"'],
    ["add app x", 'only "add feature <name>"'],
    ["new app", "missing <name>"],
    ["add feature", "missing <name>"],
  ])("%s exits 1 with %s", async (command, message) => {
    const { code, errors } = await kumiko(...command.split(" "));
    expect(code).toBe(1);
    expect(errors).toContain(message);
  });

  test("new app rejects a name with spaces", async () => {
    const { code, errors } = await kumiko("new", "app", "My Notes");
    expect(code).toBe(1);
    expect(errors).toContain("kebab-case");
  });

  test("new app scaffolds the walkthrough files and the test template", async () => {
    const { code, logs } = await kumiko("new", "app", "my-notes");
    expect(code).toBe(0);
    expect(logs).toContain("my-notes scaffolded");
    const app = join(workspace, "my-notes");
    const expectedFiles = [
      "package.json",
      "tsconfig.json",
      "src/run-config.ts",
      "bin/main.ts",
      "bin/server.ts",
      "kumiko.config.ts",
      ".env.example",
      "README.md",
      "AGENTS.md",
      "CLAUDE.md",
      "playwright.config.ts",
      "e2e/smoke.spec.ts",
      "bunfig.integration.toml",
    ];
    expect(missingFiles(app, expectedFiles)).toEqual([]);
    expect(readFileSync(join(app, "src/run-config.ts"), "utf-8")).toContain(
      "createDeliveryFeature",
    );
    expect(JSON.parse(readFileSync(join(app, "package.json"), "utf-8"))).toMatchObject({
      scripts: {
        e2e: expect.any(String),
        "test:integration": expect.stringContaining("--parallel"),
      },
      devDependencies: {
        "@cosmicdrift/kumiko-testing": expect.stringMatching(/^\d+\.\d+\.\d+$/),
      },
    });
  });

  test("new app --dest scaffolds into the given directory", async () => {
    const dest = join(workspace, "apps", "my-shop");
    expect((await kumiko("new", "app", "my-shop", "--dest", dest)).code).toBe(0);
    expect(missingFiles(dest, ["package.json"])).toEqual([]);
    expect(existsSync(join(workspace, "my-shop", "package.json"))).toBe(false);
  });

  test("add feature mounts into scaffolded app", async () => {
    await kumiko("new", "app", "my-journal");
    const app = join(workspace, "my-journal");
    const { code, logs } = await runKumiko(app, ["add", "feature", "notes"]);
    expect(code).toBe(0);
    expect(logs).toContain("auto-mounted");
    const [importLine, ...rest] = readFileSync(join(app, "src/run-config.ts"), "utf-8")
      .split("\n")
      .filter((line) => line.includes("notesFeature"));
    expect(importLine).toBe(`import { notesFeature } from "./features/notes";`);
    expect(rest).not.toEqual([]);
  });
});
