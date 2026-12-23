import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { Project, type SourceFile } from "ts-morph";
import { guard } from "../guard-cross-feature-imports";

// The guard resolves feature boundaries against `path.relative(process.cwd(),
// absPath)`. ts-morph's in-memory filesystem anchors bare relative paths at
// "/" instead of cwd, which would produce a "../../.."-prefixed relative
// path that never matches the guard's feature-boundary regexes — so every
// in-memory path here is joined onto process.cwd() to land where the guard
// expects it.
function files(map: Record<string, string>): SourceFile[] {
  const project = new Project({
    skipAddingFilesFromTsConfig: true,
    useInMemoryFileSystem: true,
  });
  for (const [p, src] of Object.entries(map)) {
    project.createSourceFile(join(process.cwd(), p), src);
  }
  return project.getSourceFiles();
}

const featureB = {
  "packages/bundled-features/src/b/index.ts": "export const barrel = 1;",
  "packages/bundled-features/src/b/contract.ts": "export type Contract = { id: string };",
  "packages/bundled-features/src/b/schema/entity.ts": 'export const entity = { name: "b" };',
  "packages/bundled-features/src/b/feature.ts": 'export const feature = { name: "b" };',
  "packages/bundled-features/src/b/lib/sync.ts": "export function sync() {}",
};

const featureA = "packages/bundled-features/src/a/feature.ts";

function violationsFor(source: string, extra: Record<string, string> = {}) {
  return guard.run(files({ ...featureB, ...extra, [featureA]: source })).violations;
}

describe("Cross-Feature-Import Guard", () => {
  test.each<[string, string, Record<string, string>]>([
    ["the barrel import", 'import { barrel } from "../b";\nexport const a = barrel;', {}],
    [
      "the contract module (public surface)",
      'import type { Contract } from "../b/contract";\nexport const a: Contract | undefined = undefined;',
      {},
    ],
    [
      "the server-contract module (public surface)",
      'import { entity } from "../b/server-contract";\nexport const a = entity;',
      {
        "packages/bundled-features/src/b/server-contract.ts":
          'export { entity } from "./schema/entity";',
      },
    ],
    [
      "schema/entity (public surface)",
      'import { entity } from "../b/schema/entity";\nexport const a = entity;',
      {},
    ],
    [
      "the ignore tag as one entry of a comma-separated slug list",
      `// kumiko-lint-ignore raw-sql,cross-feature-import shared bootstrap
import { feature } from "../b/feature";
export const a = feature;`,
      {},
    ],
    [
      "same-feature relative imports",
      'import { helper } from "./helper";\nexport const a = helper;',
      { "packages/bundled-features/src/a/helper.ts": "export const helper = 1;" },
    ],
    ["non-relative imports", 'import { z } from "zod";\nexport const a = z;', {}],
    [
      "re-exporting the barrel and the contract",
      'export { barrel } from "../b";\nexport type { Contract } from "../b/contract";',
      {},
    ],
    [
      "the ignore tag on a re-export",
      `
// kumiko-lint-ignore cross-feature-import re-export kept for the public api
export { sync } from "../b/lib/sync";
`,
      {},
    ],
    ["a local export without a module specifier", "const x = 1; export { x };", {}],
  ])("allows %s", (_name, source, extra) => {
    expect(violationsFor(source, extra)).toHaveLength(0);
  });

  test.each<[string, string, string]>([
    [
      "the registration module (feature.ts) imported directly",
      'import { feature } from "../b/feature";\nexport const a = feature;',
      "../b/feature",
    ],
    [
      "a deep lib import",
      'import { sync } from "../b/lib/sync";\nexport const a = sync;',
      "../b/lib/sync",
    ],
    [
      "a named re-export of internals",
      'export { sync } from "../b/lib/sync";',
      'feature "a" → "b" (../b/lib/sync)',
    ],
  ])("blocks %s", (_name, source, needle) => {
    const violations = violationsFor(source);
    expect(violations).toHaveLength(1);
    expect(violations[0]?.message).toContain(needle);
  });

  test("blocks `export *` from another feature's registration module", () => {
    expect(violationsFor('export * from "../b/feature";')).toHaveLength(1);
  });
});
