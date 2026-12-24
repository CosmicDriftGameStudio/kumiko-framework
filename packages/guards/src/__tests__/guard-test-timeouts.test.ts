import { describe, expect, test } from "bun:test";
import { guard, scanTimeouts } from "../guard-test-timeouts";
import { scannedFiles } from "./_rule-stage";
import { memoryProject, useTempDirs } from "./source-fixtures";

const REPO = process.cwd();
const UNIT_TEST = `${REPO}/packages/framework/src/x/thing.test.ts`;
const E2E = `${REPO}/samples/apps/x/e2e/flow.spec.ts`;
const MARKER = "// kumiko-lint-ignore test-timeouts";
const DECLARATIONS = `
declare const test: any; declare const it: any; declare const describe: any;
declare const page: any; declare const expect: any; declare const socket: any;
declare const mailTest: any; declare const slowTest: any; declare const testInfo: any;
declare const TIMEOUT: number; declare const E2E_TIMEOUT_MS: any;
declare const Bun: { sleep(ms: number): Promise<void> };
declare function sleep(ms: number): Promise<void>;
declare function ready(): boolean;
declare function defineConfig(c: unknown): unknown;
declare function waitFor(f: () => void, o: unknown): void;
`;
const scan = (source: string, path = UNIT_TEST) =>
  scanTimeouts(memoryProject({ [path]: source }).getSourceFileOrThrow(path));
const messages = (source: string, path?: string) =>
  scan(DECLARATIONS + source, path).map((finding) => String(finding.message));

describe("Test-Timeouts Guard: raising and waiting calls", () => {
  test.each([
    ["test.setTimeout(90_000);", "test.setTimeout(…) raises the timeout"],
    ["setDefaultTimeout(30_000);", "setDefaultTimeout(…) raises the timeout"],
    ["test.describe.configure({ timeout: 90_000 });", "raises the timeout"],
    ["test.slow();", "test.slow(…)"],
    ["export const run = () => page.waitForTimeout(500);", "page.waitForTimeout(…) waits for time"],
    ["async function f() { while (!ready()) { await sleep(10); } }", "while loop polls with sleep"],
    ["async function f() { do { await Bun.sleep(5); } while (!ready()); }", "do…while loop"],
    ["async function f() { for (const n of [1, 2]) { await Bun.sleep(n); } }", "for…of loop"],
    [
      `async function f() {
  for (let i = 0; i < 5; i++) { await (async () => new Promise((r) => setTimeout(r, 50)))(); }
}`,
      "for loop polls with sleep",
    ],
    // A nested sleeping loop is reported once, not once per enclosing loop.
    [
      "async function f() { for (let i = 0; i < 2; i++) { while (!ready()) { await sleep(1); } } }",
      "while loop polls with sleep",
    ],
  ])("flags %s", (source, expected) => {
    expect(messages(source)).toEqual([expect.stringContaining(expected)]);
  });

  test.each([
    [
      "waitForTimeout in the e2e runner of a package",
      "packages/testing/src/e2e/screenshots.ts",
      "page.waitForTimeout(150);",
    ],
    [
      "test.setTimeout under samples/recipes",
      "samples/recipes/apex-landing/e2e/x.spec.ts",
      "test.setTimeout(1);",
    ],
  ])("flags %s", (_name, path, source) => {
    expect(messages(source, `${REPO}/${path}`)).toHaveLength(1);
  });

  test.each(
    Object.entries({
      "describe.configure without a timeout": `test.describe.configure({ mode: "serial" });`,
      "a bare sleep outside a loop, which simulates work": `async function f() { await sleep(10); }`,
      "a bare setTimeout outside a loop": `const f = () => new Promise((r) => setTimeout(r, 10));`,
      "a sleeping loop in a yielding generator, a slow producer": `async function* slow(items: number[]) {
  for (const n of items) { await sleep(5); yield n; }
}`,
      "a loop without sleep": `function f() { for (const n of [1, 2]) { void n; } }`,
      "a promise in a loop that never calls setTimeout": `function f() {
  for (const n of [1, 2]) { void new Promise((r) => r(n)); }
}`,
      "a finding under a complete marker": `${MARKER} #3120 cold-start of the sidecar takes 40s
test.setTimeout(60_000);`,
      "a sleep loop with a complete marker on its line": `async function p() {
  while (!ready()) { ${MARKER} #12 external queue has no callback
    await sleep(10);
  }
}`,
    }),
  )("allows %s", (_name, source) => {
    expect(messages(source)).toEqual([]);
  });

  test.each([`${MARKER} cold start`, `${MARKER} #3120`, MARKER])(
    "the incomplete marker '%s' does not suppress and is called out",
    (marker) => {
      expect(messages(`${marker}\ntest.setTimeout(60_000);`)).toEqual([
        expect.stringContaining("incomplete kumiko-lint-ignore test-timeouts marker"),
      ]);
    },
  );

  test("the retired @timeout-exception marker is no longer read", () => {
    const retired = "// @timeout-exception: #3120 cold-start of the sidecar takes 40s";
    const [message, ...rest] = messages(`${retired}\ntest.setTimeout(60_000);`);
    expect(message).toContain("raises the timeout");
    expect(message).not.toContain("incomplete");
    expect(rest).toEqual([]);
  });
});

describe("Test-Timeouts Guard: timeout argument of declarations", () => {
  test.each([
    `test("a", () => {}, 30_000);`,
    `it("a", async () => {}, 5000);`,
    `test("a", () => {}, TIMEOUT);`,
    `test("a", () => {}, 30 * 1000);`,
    `test("a", () => {}, { timeout: 5000 });`,
    `test("a", { timeout: 15000 }, async () => {});`,
    `it.skip("a", { timeout: 5 }, () => {});`,
    `describe("a", { timeout: 5 }, () => {});`,
    `test.skip("a", () => {}, 5000);`,
    `test.only("a", () => {}, 5000);`,
    `test.todo("a", () => {}, 5000);`,
    `test.if(true)("a", () => {}, 5000);`,
    `test.skipIf(true)("a", () => {}, { timeout: 5 });`,
    `test.each([1])("a %s", () => {}, 5000);`,
    `describe("a", () => {}, 5000);`,
    `describe("a", () => {}, { timeout: 5000 });`,
    `describe.each([1])("a", () => {}, 5000);`,
    `test("a", handler, 5000);`,
    `test("a", () => {}, process.env.CI ? 30_000 : undefined);`,
    `declare const cfg: { timeout: number | undefined };\ntest("a", () => {}, cfg.timeout);`,
    `declare const maybe: number | undefined;\ntest("a", () => {}, maybe);`,
    `test("a", () => {}, importedUnresolved);`,
    `const opts = { timeout: 5 };\ntest("a", () => {}, opts);`,
    `const slow = { timeout: 5 };\ntest("a", slow, () => {});`,
  ])("flags %s", (source) => {
    expect(messages(source)).toEqual([expect.stringContaining("raises the timeout")]);
  });

  test.each([
    `declare const runCase: () => void;\ntest("a", { tag: "@x" }, runCase);`,
    `const opts = { retry: 2 };\ntest("a", () => {}, opts);`,
    `declare const body: any;\ntest("a", body);`,
    `test("a", { tag: "@x", retry: 2 }, () => {});`,
    `test("a", () => {});`,
    `describe("a", () => {});`,
    `test("a", () => {}, { retry: 2 });`,
    `beforeAll(() => {});\nbeforeEach(() => {});\nafterAll(() => {});\nafterEach(() => {});`,
    `declare function other(a: string, b: () => void, c: number): void;\nother("a", () => {}, 5000);`,
    `obj.test("a", () => {}, 5000);`,
    `${MARKER} #1 sidecar cold start\ntest("a", () => {}, 60_000);`,
  ])("allows %s", (source) => {
    expect(messages(source)).toEqual([]);
  });

  test("reports the base callee, not a multi-line each() expression", () => {
    const source = `test.each<readonly [string]>(\n  [["a"]],\n)("a", () => {}, 5000);`;
    expect(messages(source)).toEqual([
      "test.each(…, timeout) raises the timeout instead of fixing the cause",
    ]);
  });

  test("flags declarations and hooks through renamed and namespace imports", () => {
    const source = `import * as bt from "bun:test";
import { beforeAll as ba, setDefaultTimeout as sdt, test as t } from "bun:test";
bt.setDefaultTimeout(5);
sdt(5);
t("a", () => {}, 5);
bt.test("a", () => {}, 5);
bt.describe.configure({ timeout: 5 });
beforeAll(() => {}, 60_000);
afterEach(() => {}, { timeout: 5 });
bt.beforeEach(() => {}, 5);
ba(() => {}, 5);
afterAll(() => {}, 5);`;
    expect(scan(source).map((finding) => finding.line)).toEqual([3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
  });
});

describe("Test-Timeouts Guard: Playwright files", () => {
  test.each([
    [
      `import { test as e2eTest } from "@cosmicdrift/kumiko-testing/e2e";
const mailTest2 = e2eTest.extend({});
mailTest2.setTimeout(900_000);`,
      "mailTest2.setTimeout",
    ],
    ["mailTest.setTimeout(900_000);", "mailTest.setTimeout"],
    ["mailTest.setTimeout(15 * 60_000);", "mailTest.setTimeout"],
    ["slowTest.slow();", "slowTest.slow"],
    ["testInfo.setTimeout(60_000);", "testInfo.setTimeout"],
    [
      `await expect(page.getByText("x")).toBeVisible({ timeout: 30_000 });`,
      "literal Playwright timeout",
    ],
    [`test("x", { timeout: 30_000 }, async () => {});`, "raises the timeout"],
  ])("flags once %s", (source, expected) => {
    expect(messages(source, E2E)).toEqual([expect.stringContaining(expected)]);
  });

  test.each([
    ["an E2E_TIMEOUT_MS class as budget", E2E, "mailTest.setTimeout(E2E_TIMEOUT_MS.real);"],
    [
      "an E2E_TIMEOUT_MS class as option",
      E2E,
      "await expect(page).toBeVisible({ timeout: E2E_TIMEOUT_MS.poll });",
    ],
    ["a two-argument setTimeout", E2E, "socket.setTimeout(500, () => {});"],
    [
      "a literal timeout under a complete marker",
      E2E,
      `${MARKER} #1 pdf render in CI\nawait expect(page).toBeVisible({ timeout: 30_000 });`,
    ],
    ["mailTest in a bun test file", UNIT_TEST, "mailTest.setTimeout(900_000);"],
    [
      "a waitFor option in a bun test file",
      `${REPO}/packages/framework/src/x/__tests__/x.test.ts`,
      "waitFor(() => {}, { timeout: 2000 });",
    ],
    [
      "a Playwright config file",
      `${REPO}/samples/apps/x/playwright.config.ts`,
      "export default defineConfig({ timeout: 30_000 });",
    ],
  ])("allows %s", (_name, path, source) => {
    expect(messages(source, path)).toEqual([]);
  });
});

describe("Test-Timeouts Guard: scan scope", () => {
  const tempDir = useTempDirs();
  const scanned = (paths: readonly string[]) =>
    scannedFiles(guard.scan, tempDir("test-timeouts-scope-"), paths, {
      kind: "app",
      sourceRoots: ["src", "bin"],
      testGlobs: ["src/**/*.{test,integration}.{ts,tsx}"],
      excludes: ["**/node_modules/**"],
    });

  test("covers src tests and all of e2e/, not other src files or node_modules", () => {
    const covered = ["e2e/flows/run.spec.ts", "e2e/screenshots/scenarios.ts", "src/a.test.ts"];
    const others = ["src/a.ts", "e2e/node_modules/dep/index.ts"];
    expect(scanned([...covered, ...others])).toEqual(covered);
  });

  test("covers packages/*/src/e2e/, not other package files", () => {
    const runner = "packages/testing/src/e2e/screenshots.ts";
    expect(scanned([runner, "packages/testing/src/seed-tenant.ts"])).toEqual([runner]);
  });
});
