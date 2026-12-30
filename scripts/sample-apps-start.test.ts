import { describe, expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const appsDir = join(import.meta.dir, "..", "samples", "apps");
const apps = readdirSync(appsDir).filter((app) => existsSync(join(appsDir, app, "package.json")));

// A fresh clone has no local settings file, so nothing may point a newcomer to one.
const SETTINGS_FILE_REFERENCE = /env-file|(?<!\w)\.env\b/;

describe("every sample app can be started from its README", () => {
  test("finds the sample apps", () => {
    expect(apps.length).toBeGreaterThan(0);
  });

  test.each(apps)("%s", (app) => {
    const manifest = readFileSync(join(appsDir, app, "package.json"), "utf8");
    const readme = readFileSync(join(appsDir, app, "README.md"), "utf8");
    const { scripts } = JSON.parse(manifest) as { scripts: Record<string, string> };
    const port = scripts["dev"]?.match(/^PORT=(\d+) /)?.[1];

    expect(port).toBeDefined();
    expect(readme).toContain(`cd samples/apps/${app}\nbun run dev\n`);
    expect(readme).toContain(`[http://localhost:${port}](http://localhost:${port})`);
    expect(readme).not.toMatch(SETTINGS_FILE_REFERENCE);
    expect(scripts["dev"]).not.toMatch(SETTINGS_FILE_REFERENCE);
  });
});
