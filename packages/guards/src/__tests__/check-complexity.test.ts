import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { baselineRatchet } from "../_lib/baseline-ratchet";
import { analyse, HARD_COMPLEXITY_CAP as CAP } from "../check-complexity";
import { rootOf } from "./_rule-stage";
import { memoryProject, useTempDirs } from "./source-fixtures";

const tempDir = useTempDirs();
const BUDGET_TAG = `// ${["kumiko-lint-ignore", "complexity-budget"].join(" ")} fixture\n`;

const linesOf = (length: number, line: (index: number) => string) =>
  Array.from({ length }, (_, index) => line(index)).join("\n");

const functionOf = (
  complexity: number,
  name = "big",
) => `export function ${name}(x: number): number {
${linesOf(complexity - 1, (index) => `  if (x === ${index}) return ${index};`)}
  return -1;
}
`;
// The budget tag keeps a function out of the hotspot count, so the frozen count of 1 needs
// an untagged hotspot next to it; without it the baseline itself is stale.
const BASELINED_HOTSPOT = functionOf(CAP, "frozen");

function analyseSource(source: string, options: { frozen?: number; file?: string } = {}) {
  const { frozen, file = "packages/a/src/big.ts" } = options;
  const ratchet = baselineRatchet({
    file: join(tempDir("check-complexity-"), "baseline.json"),
    formatVersion: 1,
    unit: "Complexity-Hotspot(s)",
  });
  if (frozen !== undefined) ratchet.write({ [file]: frozen });
  const files = memoryProject({ [`/repo/${file}`]: source }).getSourceFiles();
  const roots = [rootOf("framework", "/repo")];
  return analyse(files, roots, frozen !== undefined, { ratchet }).violations;
}

const overCap = (file: string) => [
  expect.objectContaining({
    file,
    neverFrozen: true,
    message: expect.stringContaining(`complexity ${CAP + 1}`),
  }),
];

describe("Complexity guard hard cap", () => {
  test.each<[name: string, source: string, frozen: number | undefined]>([
    ["tagged and baselined", BUDGET_TAG + functionOf(CAP + 1) + BASELINED_HOTSPOT, 1],
    ["untagged although the baseline covers its hotspot", functionOf(CAP + 1), 1],
    ["tagged without a baseline comparison", BUDGET_TAG + functionOf(CAP + 1), undefined],
  ])("a function above the cap fails: %s", (_name, source, frozen) => {
    expect(analyseSource(source, { frozen })).toEqual(overCap("packages/a/src/big.ts"));
  });

  test("a tagged, baselined function exactly at the cap passes", () => {
    const source = BUDGET_TAG + functionOf(CAP) + BASELINED_HOTSPOT;
    expect(analyseSource(source, { frozen: 1 })).toEqual([]);
  });

  test("conditional JSX in a .tsx component counts toward the cap", () => {
    const file = "packages/a/src/big-screen.tsx";
    const source = `export function BigScreen({ x }: { x: number }) {
  return (
    <div>
${linesOf(CAP, (index) => `      {x === ${index} && <span>${index}</span>}`)}
    </div>
  );
}
`;
    expect(analyseSource(source, { file })).toEqual(overCap(file));
  });
});
