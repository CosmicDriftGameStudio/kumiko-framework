import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { check } from "../guard-native-parity";
import { contractNames, nativeGapNames, nativeNames } from "../native-parity-names";
import { fixtureRoot } from "./parent-workspace-fixture";

const CONTRACT = `export type CorePrimitives = {
  readonly Button: ComponentType<ButtonProps>;
  readonly Text: ComponentType<TextProps>;
  /** Optional. */
  readonly Chart?: ComponentType<ChartProps>;
};
`;

const nativeSource = (
  entries: string,
) => `export function createNativePrimitives(): PrimitivesRegistry {
  return {
${entries}
  };
}
`;

const TEXT_PLACEHOLDER = '    Button: NativeButton,\n    Text: createPlaceholder("Text"),';

async function run(opts: { native?: string; baseline?: Record<string, number> }) {
  const dir = mkdtempSync(join(tmpdir(), "native-parity-guard-"));
  try {
    const src = join(dir, "packages/renderer/src");
    mkdirSync(join(src, "native"), { recursive: true });
    writeFileSync(join(src, "primitives.tsx"), CONTRACT);
    if (opts.native !== undefined) writeFileSync(join(src, "native/primitives.tsx"), opts.native);
    if (opts.baseline !== undefined) {
      writeFileSync(
        join(dir, ".kumiko-native-parity-baseline.json"),
        JSON.stringify({ format: 1, perFile: opts.baseline }),
      );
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

describe("parsing", () => {
  test("contractNames reads all keys including optional ones", () => {
    expect(contractNames(CONTRACT)).toEqual(["Button", "Text", "Chart"]);
  });

  test("nativeNames skips placeholders", () => {
    expect([...nativeNames(nativeSource(TEXT_PLACEHOLDER))]).toEqual(["Button"]);
  });

  test("nativeNames skips a placeholder created with a type argument", () => {
    const entries = '    Button: NativeButton,\n    Text: createPlaceholder<TextProps>("Text"),';
    expect([...nativeNames(nativeSource(entries))]).toEqual(["Button"]);
  });

  test("nativeNames skips a placeholder bound to a variable first", () => {
    const source = `const textPlaceholder = createPlaceholder("Text");
${nativeSource("    Button: NativeButton,\n    Text: textPlaceholder,")}`;
    expect([...nativeNames(source)]).toEqual(["Button"]);
  });
});

describe("check.run", () => {
  test("notApplicable when native/primitives.tsx is missing", async () => {
    const outcome = await run({});
    expect(outcome.notApplicable).toBe(true);
    expect(outcome.violations).toEqual([]);
  });

  test("green when every entry is native or listed, and the counter is right", async () => {
    const outcome = await run({
      native: nativeSource(TEXT_PLACEHOLDER),
      baseline: { Text: 1, Chart: 1 },
    });
    expect(outcome.violations).toEqual([]);
    expect(outcome.warnings?.[0]?.message).toBe("Native-Parity: nativ 1 von 3, nur Web 2");
  });

  test("an unlisted placeholder is a violation", async () => {
    const outcome = await run({
      native: nativeSource(TEXT_PLACEHOLDER),
      baseline: { Chart: 1 },
    });
    expect(outcome.violations).toHaveLength(1);
    expect(outcome.violations[0]?.file).toBe("Text");
    expect(outcome.violations[0]?.message).toContain("over baseline");
  });

  test("a listed entry that is already native is a violation", async () => {
    const outcome = await run({
      native: nativeSource("    Button: NativeButton,\n    Text: NativeText,"),
      baseline: { Text: 1, Chart: 1 },
    });
    expect(outcome.violations).toHaveLength(1);
    expect(outcome.violations[0]?.file).toBe("Text");
    expect(outcome.violations[0]?.message).toContain("under baseline");
  });

  test("a listed name outside CorePrimitives is a violation", async () => {
    const outcome = await run({
      native: nativeSource(TEXT_PLACEHOLDER),
      baseline: { Text: 1, Chart: 1, Ghost: 1 },
    });
    expect(outcome.violations.map((v) => v.file)).toEqual(["Ghost"]);
  });
});

const DOLLAR = "$";

describe("nativeGapNames", () => {
  test("reads the partial gaps a native source reports, sorted and without duplicates", () => {
    const source = [
      '{icon === undefined ? null : <ReportGap name="Banner icon" />}',
      `<ReportGap name={\`Input ${DOLLAR}{props.kind} onFilesPicked\`} />`,
      `<ReportGap key={kind} name={\`ProjectionDetail ${DOLLAR}{kind}\`} />`,
      'useReportGap("RowAction typeToConfirm");',
      'useReportGap("RowAction typeToConfirm");',
      'gaps.push("DataTable facet search");',
      "<ReportGap key={name} name={name} />",
      '<Icon name="not-a-gap" />',
    ].join("\n");
    expect(nativeGapNames(source)).toEqual([
      "Banner icon",
      "DataTable facet search",
      "Input <kind> onFilesPicked",
      "ProjectionDetail <kind>",
      "RowAction typeToConfirm",
    ]);
  });

  test("a source without reports yields nothing", () => {
    expect(nativeGapNames("export const x = 1;")).toEqual([]);
  });
});
