import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { bindingKeys, check, contractViolations } from "../guard-native-control-contract";
import { fixtureRoot } from "./parent-workspace-fixture";

const TABLE = `export const CONTROL_MEANINGS = [
  { meaning: "Frame", ios: "core", android: "core" },
  { meaning: "Menu", key: "Menu", ios: "binding", android: "core" },
  { meaning: "Swipe", key: "SwipeRow", ios: "binding", android: "binding" },
];
export const PLATFORM_SERVICE_KEYS = ["Root"];
`;

const binding = (name: string, entries: string) => `function Thing() {
  return null;
}

export const ${name}: NativeSystemControls = {
${entries}
};
`;

const IOS_OK = binding(
  "iosSystemControls",
  "  Menu: IosMenu,\n  SwipeRow: IosSwipe,\n  Root: IosRoot,",
);
const ANDROID_OK = binding(
  "androidSystemControls",
  "  SwipeRow: AndroidSwipe,\n  Root: AndroidRoot,",
);

function writeAt(dir: string, relative: string, content: string): void {
  const file = join(dir, relative);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content);
}

async function run(files: { table?: string; ios?: string; android?: string }) {
  const dir = mkdtempSync(join(tmpdir(), "native-control-contract-guard-"));
  try {
    const src = "packages/renderer/src";
    if (files.table !== undefined) writeAt(dir, `${src}/native/control-contract.ts`, files.table);
    if (files.ios !== undefined) {
      writeAt(dir, `${src}/native-ios/ios-system-controls.tsx`, files.ios);
    }
    if (files.android !== undefined) {
      writeAt(dir, `${src}/native-android/android-system-controls.tsx`, files.android);
    }
    const root = fixtureRoot("kumiko-framework", dir, {
      kind: "framework",
      sourceRoots: ["packages/*/src"],
      testGlobs: ["packages/*/src/**/*.test.ts"],
    });
    return await check.run([root]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe("bindingKeys", () => {
  test("reads the top-level keys of the exported controls and nothing nested", () => {
    const source = binding(
      "iosSystemControls",
      "  Menu: IosMenu,\n  haptic: (kind) => {\n    nested: 1;\n  },\n  Root,",
    );
    expect(bindingKeys(source, "iosSystemControls")).toEqual(["Menu", "haptic", "Root"]);
  });

  test("an export that is not there has no keys", () => {
    expect(bindingKeys("export const other = {};", "iosSystemControls")).toEqual([]);
  });
});

describe("contractViolations", () => {
  const table = {
    CONTROL_MEANINGS: [
      { meaning: "Menu", key: "Menu", ios: "binding", android: "core" },
      { meaning: "Frame", ios: "core", android: "core" },
    ],
    PLATFORM_SERVICE_KEYS: ["Root"],
  };

  test("green when bindings match the table", () => {
    expect(contractViolations(table, { ios: ["Menu", "Root"], android: ["Root"] })).toEqual([]);
  });

  test("a meaning the binding is to bring but lacks is reported", () => {
    const [violation] = contractViolations(table, { ios: ["Root"], android: [] });
    expect(violation?.message).toContain('"Menu" has no binding on ios');
  });

  test("a binding entry without a meaning is reported", () => {
    const [violation] = contractViolations(table, { ios: ["Menu", "Mystery"], android: [] });
    expect(violation?.message).toContain("Mystery in iosSystemControls belongs to no meaning");
  });

  test("a meaning given to the core that a binding brings anyway is reported", () => {
    const [violation] = contractViolations(table, { ios: ["Menu"], android: ["Menu"] });
    expect(violation?.message).toContain("listed as core on android");
  });
});

describe("check.run", () => {
  test("notApplicable when the table is missing", async () => {
    const outcome = await run({});
    expect(outcome.notApplicable).toBe(true);
    expect(outcome.violations).toEqual([]);
  });

  test("green when both bindings match the table", async () => {
    const outcome = await run({ table: TABLE, ios: IOS_OK, android: ANDROID_OK });
    expect(outcome.violations).toEqual([]);
    expect(outcome.notApplicable).toBe(false);
  });

  test("a meaning missing in one binding names that binding", async () => {
    const outcome = await run({
      table: TABLE,
      ios: IOS_OK,
      android: binding("androidSystemControls", "  Root: AndroidRoot,"),
    });
    expect(outcome.violations).toHaveLength(1);
    expect(outcome.violations[0]?.file).toBe(
      "packages/renderer/src/native-android/android-system-controls.tsx",
    );
    expect(outcome.violations[0]?.message).toContain('"Swipe" has no binding on android');
  });

  test("a binding entry no meaning knows is reported", async () => {
    const outcome = await run({
      table: TABLE,
      ios: binding("iosSystemControls", "  Menu: A,\n  SwipeRow: B,\n  Mystery: C,"),
      android: ANDROID_OK,
    });
    expect(outcome.violations.map((v) => v.message)).toEqual([
      "Mystery in iosSystemControls belongs to no meaning of control-contract.ts and is no platform service.",
    ]);
  });
});
