import { describe, expect, test } from "bun:test";
import {
  bindingKeys,
  contractViolations,
  check as controlContract,
} from "../guard-native-control-contract";
import { check as nativeParity } from "../guard-native-parity";
import { contractNames, nativeGapNames, nativeNames } from "../native-parity-names";
import { checkRunner } from "./_rule-stage";

const SRC = "packages/renderer/src";
const NOT_APPLICABLE = { notApplicable: true, violations: [] };

describe("Native control contract", () => {
  const runCheck = checkRunner(controlContract, "framework");
  const TABLE_FILE = `${SRC}/native/control-contract.ts`;
  const IOS_FILE = `${SRC}/native-ios/ios-system-controls.tsx`;
  const ANDROID_FILE = `${SRC}/native-android/android-system-controls.tsx`;

  const binding = (name: string, entries: string) => `function Thing() {
  return null;
}
export const ${name}: NativeSystemControls = {
${entries}
};
`;
  const GREEN = {
    [TABLE_FILE]: `export const CONTROL_MEANINGS = [
  { meaning: "Frame", ios: "core", android: "core" },
  { meaning: "Menu", key: "Menu", ios: "binding", android: "core" },
  { meaning: "Swipe", key: "SwipeRow", ios: "binding", android: "binding" },
];
export const PLATFORM_SERVICE_KEYS = ["Root"];
`,
    [IOS_FILE]: binding("iosSystemControls", "  Menu: A,\n  SwipeRow: B,\n  Root: C,"),
    [ANDROID_FILE]: binding("androidSystemControls", "  SwipeRow: A,\n  Root: B,"),
  };

  test("bindingKeys reads the top-level keys of the named export and nothing nested", () => {
    const source = binding(
      "iosSystemControls",
      "  Menu: IosMenu,\n  haptic: (kind) => {\n    nested: 1;\n  },\n  Root,",
    );
    expect(bindingKeys(source, "iosSystemControls")).toEqual(["Menu", "haptic", "Root"]);
    expect(bindingKeys("export const other = {};", "iosSystemControls")).toEqual([]);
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

    test.each([
      [["Root"], [], '"Menu" has no binding on ios'],
      [["Menu", "Mystery"], [], "Mystery in iosSystemControls belongs to no meaning"],
      [["Menu"], ["Menu"], "listed as core on android"],
    ])("ios %j, android %j: %s", (ios, android, message) => {
      const [violation] = contractViolations(table, { ios, android });
      expect(violation?.message).toContain(message);
    });
  });

  test("not applicable without the table, green when both bindings match it", async () => {
    expect(await runCheck({})).toMatchObject(NOT_APPLICABLE);
    expect(await runCheck(GREEN)).toMatchObject({ notApplicable: false, violations: [] });
  });

  test("a meaning missing in one binding names that binding", async () => {
    const android = binding("androidSystemControls", "  Root: AndroidRoot,");
    const outcome = await runCheck({ ...GREEN, [ANDROID_FILE]: android });
    expect(outcome.violations).toEqual([
      expect.objectContaining({
        file: ANDROID_FILE,
        message: expect.stringContaining('"Swipe" has no binding on android'),
      }),
    ]);
  });

  test("a binding entry no meaning knows is reported", async () => {
    const ios = binding("iosSystemControls", "  Menu: A,\n  SwipeRow: B,\n  Mystery: C,");
    const outcome = await runCheck({ ...GREEN, [IOS_FILE]: ios });
    expect(outcome.violations.map((violation) => violation.message)).toEqual([
      "Mystery in iosSystemControls belongs to no meaning of control-contract.ts and is no platform service.",
    ]);
  });
});

describe("Native parity", () => {
  const runCheck = checkRunner(nativeParity, "framework");
  const CONTRACT = `export type CorePrimitives = {
  readonly Button: ComponentType<ButtonProps>;
  readonly Text: ComponentType<TextProps>;
  /** Optional. */
  readonly Chart?: ComponentType<ChartProps>;
};
`;
  const nativeWithText = (text: string) => `
export function createNativePrimitives(): PrimitivesRegistry {
  return {
    Button: NativeButton,
    Text: ${text},
  };
}
`;
  const PLACEHOLDER = nativeWithText('createPlaceholder("Text")');
  const parity = (native: string, perFile: Record<string, number>) =>
    runCheck({
      [`${SRC}/primitives.tsx`]: CONTRACT,
      [`${SRC}/native/primitives.tsx`]: native,
      ".kumiko-native-parity-baseline.json": JSON.stringify({ format: 1, perFile }),
    });

  test("contractNames reads all keys including optional ones", () => {
    expect(contractNames(CONTRACT)).toEqual(["Button", "Text", "Chart"]);
  });

  test.each([
    PLACEHOLDER,
    nativeWithText('createPlaceholder<TextProps>("Text")'),
    `const textPlaceholder = createPlaceholder("Text");${nativeWithText("textPlaceholder")}`,
  ])("nativeNames skips the placeholder in %s", (source) => {
    expect([...nativeNames(source)]).toEqual(["Button"]);
  });

  test("not applicable when native/primitives.tsx is missing", async () => {
    expect(await runCheck({ [`${SRC}/primitives.tsx`]: CONTRACT })).toMatchObject(NOT_APPLICABLE);
  });

  test("green when every entry is native or listed, and the counter is right", async () => {
    const outcome = await parity(PLACEHOLDER, { Text: 1, Chart: 1 });
    expect(outcome.violations).toEqual([]);
    expect(outcome.warnings?.[0]?.message).toBe("Native-Parity: nativ 1 von 3, nur Web 2");
  });

  test("an unlisted placeholder and a listed entry that is already native fail", async () => {
    const problem = (file: string, message: string) => [
      expect.objectContaining({ file, message: expect.stringContaining(message) }),
    ];
    const unlisted = await parity(PLACEHOLDER, { Chart: 1 });
    expect(unlisted.violations).toEqual(problem("Text", "over baseline"));
    const alreadyNative = await parity(nativeWithText("NativeText"), { Text: 1, Chart: 1 });
    expect(alreadyNative.violations).toEqual(problem("Text", "under baseline"));
  });

  test("a listed name outside CorePrimitives is a violation", async () => {
    const outcome = await parity(PLACEHOLDER, { Text: 1, Chart: 1, Ghost: 1 });
    expect(outcome.violations.map((violation) => violation.file)).toEqual(["Ghost"]);
  });

  test("nativeGapNames reads the reported partial gaps, sorted and without duplicates", () => {
    const source = `
      {icon === undefined ? null : <ReportGap name="Banner icon" />}
      <ReportGap name={\`Input \x24{props.kind} onFilesPicked\`} />
      <ReportGap key={kind} name={\`ProjectionDetail \x24{kind}\`} />
      useReportGap("RowAction typeToConfirm");
      useReportGap("RowAction typeToConfirm");
      gaps.push("DataTable facet search");
      <ReportGap key={name} name={name} />
      <Icon name="not-a-gap" />`;
    expect(nativeGapNames(source)).toEqual([
      "Banner icon",
      "DataTable facet search",
      "Input <kind> onFilesPicked",
      "ProjectionDetail <kind>",
      "RowAction typeToConfirm",
    ]);
    expect(nativeGapNames("export const x = 1;")).toEqual([]);
  });
});
