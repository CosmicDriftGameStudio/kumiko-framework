import { describe, expect, test } from "bun:test";
import { Project } from "ts-morph";
import { scanTemplateDrift } from "../guard-test-template-drift";

function findingsFor(path: string, code: string) {
  const project = new Project({ useInMemoryFileSystem: true });
  return scanTemplateDrift(project.createSourceFile(path, code), []);
}

const app = "/private/repo/packages/app";
const config = `${app}/playwright.config.ts`;
const screenshotsConfig = `${app}/playwright.screenshots.config.ts`;
const shotHelper = `${app}/e2e/_helpers/shot.ts`;
const e2eImport = 'import { defineAppE2eConfig } from "@cosmicdrift/kumiko-testing/e2e";\n';
const testImport = 'import { test } from "@playwright/test";\n';
const pageImport = 'import type { Page } from "@playwright/test";\n';

function shotWithComment(commentLine: string): string {
  return (
    pageImport +
    "export const shot = async (page: Page) => {\n" +
    `  ${commentLine}\n` +
    '  await page.screenshot({ path: "out.png" });\n' +
    "};\n"
  );
}

describe("scanTemplateDrift", () => {
  test.each<[string, string, string, RegExp]>([
    [
      "Playwright config with its own defineConfig",
      screenshotsConfig,
      'import { defineConfig } from "@playwright/test";\nexport default defineConfig({ use: { baseURL: "http://localhost" } });\n',
      /own defineConfig/,
    ],
    [
      "viewport override on the returned use block of defineAppE2eConfig",
      config,
      e2eImport +
        "const config = defineAppE2eConfig({ port: 4321 });\n" +
        "export default { ...config, use: { ...config.use, viewport: { width: 1920, height: 1080 } } };\n",
      /Literal "viewport"/,
    ],
    [
      "literal viewport in a config's project use",
      config,
      'import { defineConfig } from "@playwright/test";\n' +
        'export default defineConfig({ projects: [{ name: "narrow", use: { viewport: { width: 390, height: 844 } } }] });\n',
      /Literal "viewport"/,
    ],
    [
      "shorthand deviceScaleFactor in test.use(...)",
      `${app}/e2e/x.spec.ts`,
      `${testImport}const deviceScaleFactor = 2;\ntest.use({ deviceScaleFactor });\n`,
      /Literal "deviceScaleFactor"/,
    ],
    [
      "direct page.screenshot(...) call",
      shotHelper,
      `${pageImport}export const shot = async (page: Page) => { await page.screenshot({ path: "out.png" }); };\n`,
      /Direct page\.screenshot/,
    ],
  ])("flags: %s", (_name, path, code, message) => {
    expect(findingsFor(path, code).some((f) => message.test(f.message))).toBe(true);
  });

  test.each<[string, string, string]>([
    [
      "Playwright config calling defineAppE2eConfig",
      config,
      `${e2eImport}export default defineAppE2eConfig({ port: 4321 });\n`,
    ],
    [
      "defineAppE2eConfig spread that only adds globalSetup",
      config,
      `${e2eImport}export default { ...defineAppE2eConfig({ port: 4321 }), globalSetup: "./setup.ts" };\n`,
    ],
    [
      "packages/testing itself",
      "/private/repo/packages/testing/src/e2e/screenshots.ts",
      `${pageImport}export const captureScreenshot = async (page: Page) => { await page.screenshot({}); };\n`,
    ],
    [
      "samples/recipes",
      "/private/repo/samples/recipes/e2e/shot.ts",
      `${pageImport}export const shot = async (page: Page) => { await page.screenshot({}); };\n`,
    ],
    [
      "exception marker on the line above",
      shotHelper,
      shotWithComment(
        "// kumiko-lint-ignore test-template-drift #3118 handbook screenshot, not covered by captureScreenshot's fit modes",
      ),
    ],
  ])("no findings: %s", (_name, path, code) => {
    expect(findingsFor(path, code)).toEqual([]);
  });

  test.each<[string, string, string]>([
    [
      "a spec's own test.use({ viewport }), the documented way to assert a sub-1920px layout",
      `${app}/e2e/table-overflow-mobile.spec.ts`,
      `${testImport}test.use({ viewport: { width: 390, height: 844 } });\n`,
    ],
    [
      "viewport key on an app-owned scenario object (e.g. runMatrix's Scenario.viewport)",
      `${app}/e2e/screenshots/scenarios.ts`,
      "const VIEWPORT = { width: 1920, height: 1080 };\n" +
        'export const scenarios = [{ name: "home", viewport: VIEWPORT }];\n',
    ],
    [
      "...devices[...] spread (device-matrix projects stay allowed)",
      screenshotsConfig,
      'import { defineConfig, devices } from "@playwright/test";\n' +
        'export default defineConfig({ projects: [{ name: "phone", use: { ...devices["iPhone 13"] } }] });\n',
    ],
  ])("no literal finding: %s", (_name, path, code) => {
    expect(findingsFor(path, code).some((f) => /Literal "/.test(f.message))).toBe(false);
  });

  test("flags a literal deviceScaleFactor in test.use(...), but not the sibling viewport", () => {
    const findings = findingsFor(
      `${app}/e2e/screenshots.spec.ts`,
      `${testImport}test.use({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });\n`,
    );
    const literalFindings = findings.filter((f) => /Literal "/.test(f.message));
    expect(literalFindings).toHaveLength(1);
    expect(literalFindings[0]?.message).toContain('Literal "deviceScaleFactor"');
  });

  test("flags template-owned keys set next to a ...defineAppE2eConfig(...) spread", () => {
    const findings = findingsFor(
      config,
      `${e2eImport}const workers = 1;\nexport default { ...defineAppE2eConfig({ port: 4321 }), workers, retries: 2, timeout: 60_000 };\n`,
    ).filter((f) => /Config key/.test(f.message));
    expect(findings.map((f) => f.message.match(/"(\w+)"/)?.[1])).toStrictEqual([
      "workers",
      "retries",
      "timeout",
    ]);
  });

  test("the retired @template-drift-exception marker no longer suppresses", () => {
    const code = shotWithComment(
      "// @template-drift-exception: #3118 handbook screenshot, not covered by captureScreenshot's fit modes",
    );
    expect(findingsFor(shotHelper, code)).toHaveLength(1);
  });

  test("an incomplete exception marker still flags, with a note", () => {
    const code = shotWithComment("// kumiko-lint-ignore test-template-drift TODO");
    const findings = findingsFor(shotHelper, code);
    expect(findings).toHaveLength(1);
    expect(findings[0]?.message).toContain("incomplete");
  });
});
