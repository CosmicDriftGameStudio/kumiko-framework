import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { renderBunfigFiles, TEST_TIMEOUT_MS } from "../bunfig";
import { renderTestSetup, SCAFFOLD_INTEGRATION_PARALLEL } from "../scaffold";

const setup = renderTestSetup({ appName: "my-shop", frameworkVersion: "^0.13.0" });

const SAMPLE_FILE_STORAGE_PARTS: readonly (readonly [string, string])[] = [
  [
    'import {\n  createFilesFeature,\n  createInMemoryFileProvider,\n} from "@cosmicdrift/kumiko-framework/files";\n',
    "",
  ],
  ["// The task's voice note is a file field, so the stack needs file storage to boot.\n", ""],
  [
    "[createFilesFeature(), taskFeature], {\n    files: { storageProvider: createInMemoryFileProvider() },\n  });",
    "[taskFeature]);",
  ],
];

// The sample's task has a voice-note file field the starter's task lacks, so only the sample mounts file
// storage. Each part must be present, or the comparison would silently stop covering the rest of the setup.
function withoutSampleFileStorage(sampleSetup: string): string {
  return SAMPLE_FILE_STORAGE_PARTS.reduce((text, [part, replacement]) => {
    if (!text.includes(part)) throw new Error(`sample setup lost the file storage part: ${part}`);
    return text.replace(part, replacement);
  }, sampleSetup);
}

describe("renderTestSetup", () => {
  test("ships the four bunfigs, e2e wiring, helper homes and one example per test class", () => {
    expect(Object.keys(setup.files).sort()).toEqual([
      "bunfig.dom.toml",
      "bunfig.integration.toml",
      "bunfig.real.toml",
      "bunfig.toml",
      "e2e/_helpers/index.ts",
      "e2e/server.ts",
      "e2e/smoke.spec.ts",
      "playwright.config.ts",
      "src/__tests__/_setup.ts",
      "src/__tests__/run-config.test.ts",
      "src/__tests__/tasks.integration.test.ts",
    ]);
  });

  test("bunfigs are the shared presets plus the hoisted linker the scaffold always had", () => {
    const shared = renderBunfigFiles({ install: { linker: "hoisted" }, dom: true });
    for (const [name, content] of Object.entries(shared)) {
      expect(setup.files[name]).toBe(content);
    }
  });

  test("script budgets come from TEST_TIMEOUT_MS", () => {
    expect(setup.scripts["test"]).toBe(
      `bun --config=bunfig.toml test --timeout=${TEST_TIMEOUT_MS.unit} --dots`,
    );
    expect(setup.scripts["test:dom"]).toBe(
      `bun --config=bunfig.dom.toml test --timeout=${TEST_TIMEOUT_MS.dom} --dots --pass-with-no-tests .test.tsx`,
    );
    expect(setup.scripts["test:real"]).toBe(
      `KUMIKO_REAL_PROVIDERS=1 bun --config=bunfig.real.toml test --timeout=${TEST_TIMEOUT_MS.real} .real.test.ts`,
    );
    expect(setup.scripts["test:integration"]).toBe(
      `bun kumiko-testing integration --parallel ${SCAFFOLD_INTEGRATION_PARALLEL}`,
    );
    expect(SCAFFOLD_INTEGRATION_PARALLEL).toBeGreaterThanOrEqual(2);
  });

  test("playwright always runs under bun, real-provider e2e is opt-in", () => {
    expect(setup.scripts["e2e"]).toBe("bunx --bun playwright test");
    expect(setup.scripts["e2e:real"]).toBe("KUMIKO_REAL_PROVIDERS=1 bunx --bun playwright test");
  });

  test("devDependencies pin the testing package to the given framework version", () => {
    expect(setup.devDependencies["@cosmicdrift/kumiko-testing"]).toBe("^0.13.0");
    expect(setup.devDependencies["@playwright/test"]).toMatch(/^\^\d+\./);
  });

  test("test:dom passes without DOM test files and its devDependencies are declared", () => {
    expect(setup.scripts["test:dom"]).toContain("--pass-with-no-tests");
    expect(Object.keys(setup.devDependencies)).toEqual(
      expect.arrayContaining([
        "@happy-dom/global-registrator",
        "@testing-library/dom",
        "@testing-library/react",
      ]),
    );
  });

  test("the e2e config reads the port from kumiko.config.ts and the server uses the template entry points", () => {
    const config = setup.files["playwright.config.ts"] ?? "";
    expect(config).not.toContain('from "./kumiko.config"');
    expect(config).toContain("defineAppE2eConfig({ port: readAppE2ePort(import.meta.dirname) })");
    const server = setup.files["e2e/server.ts"] ?? "";
    expect(server).toContain("createE2eSeedRoutes()");
    expect(server).toContain('"admin@my-shop.local"');
  });

  test("playwright config and e2e files carry the test-runtime directive as first line", () => {
    for (const name of ["playwright.config.ts", "e2e/server.ts", "e2e/smoke.spec.ts"]) {
      expect(setup.files[name]?.split("\n")[0]).toBe("// @runtime test");
    }
  });

  test("the rules cover the three classes, real providers, the timeout marker and seedTenant", () => {
    for (const fragment of [
      "*.integration.test.ts",
      "e2e/*.spec.ts",
      "KUMIKO_REAL_PROVIDERS=1",
      "kumiko-lint-ignore test-timeouts",
      "seedTenant",
      "bunx --bun playwright",
      "docs/guides/test-failures.md",
      "docs/guides/testing-standard.md",
    ]) {
      expect(setup.rulesMarkdown).toContain(fragment);
    }
    expect(setup.rulesMarkdown.trimEnd().split("\n").length).toBeLessThanOrEqual(25);
  });

  // The sample compiles and runs against a real app; the generated text must stay identical to
  // it, or `kumiko new app` would hand out a test nobody ever executes.
  test("the generated integration test matches the ui-walkthrough sample", () => {
    const sample = readFileSync(
      join(
        import.meta.dir,
        "../../../../samples/apps/ui-walkthrough/src/__tests__/tasks.integration.test.ts",
      ),
      "utf8",
    );
    const generated = setup.files["src/__tests__/tasks.integration.test.ts"] ?? "";
    expect(generated.replaceAll("tasksFeature", "taskFeature")).toBe(sample);
    const sampleSetup = readFileSync(
      join(import.meta.dir, "../../../../samples/apps/ui-walkthrough/src/__tests__/_setup.ts"),
      "utf8",
    );
    const generatedSetup = setup.files["src/__tests__/_setup.ts"] ?? "";
    expect(generatedSetup.replaceAll("tasksFeature", "taskFeature")).toBe(
      withoutSampleFileStorage(sampleSetup),
    );
  });
});

describe("renderTestSetup blank starter", () => {
  const blank = renderTestSetup({
    appName: "my-shop",
    frameworkVersion: "^0.13.0",
    starter: "blank",
  });

  test("ships no tasks tests or e2e specs, keeps the e2e server and a boot test", () => {
    const names = Object.keys(blank.files);
    expect(names.some((name) => name.includes("tasks"))).toBe(false);
    expect(names).not.toContain("e2e/smoke.spec.ts");
    expect(names).toContain("e2e/server.ts");
    expect(names).toContain("playwright.config.ts");
    expect(names).toContain("src/__tests__/run-config.test.ts");
    expect(names).toContain("src/__tests__/boot.integration.test.ts");
  });

  test("the e2e scripts pass without specs, the demo scripts stay strict", () => {
    expect(blank.scripts["e2e"]).toContain("--pass-with-no-tests");
    expect(blank.scripts["e2e:real"]).toContain("--pass-with-no-tests");
    expect(setup.scripts["e2e"]).not.toContain("--pass-with-no-tests");
  });
});
