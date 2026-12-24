import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readAppE2ePort } from "../e2e/app-e2e-port";

let appRoot: string;

beforeEach(() => {
  appRoot = mkdtempSync(join(tmpdir(), "kumiko-e2e-port-"));
});
afterEach(() => {
  rmSync(appRoot, { recursive: true, force: true });
});

test("reads ports.e2e without executing the app config", () => {
  writeFileSync(
    join(appRoot, "kumiko.config.ts"),
    `throw new Error("executed");
export default defineAppConfig({ features: [], client: { entries: ["src/client.tsx"] }, ports: { dev: 4400, e2e: 4401 } });\n`,
  );
  expect(readAppE2ePort(appRoot)).toBe(4401);
});

test("names the file when the app has no readable port", () => {
  expect(() => readAppE2ePort(appRoot)).toThrow(`kumiko.config.ts in ${appRoot}`);
});
