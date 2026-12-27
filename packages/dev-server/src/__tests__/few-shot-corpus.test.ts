// buildFewShotCorpus over small made-up repos, and a floor over the framework's own features. The
// drift check against the checked-in corpus lives in kumiko-enterprise (packages/ai-foundation).

import { describe, expect, test } from "bun:test";
import { resolve } from "node:path";
import { buildFewShotCorpus, pathToId } from "@cosmicdrift/kumiko-dev-server";
import { devServers } from "./dev-server-stage.ts";

const { folder } = devServers();

/** A feature the parser reads completely: entity, writeHandler and nav. */
const canonicalFeature = (name: string) => `// kumiko-feature-version: 1
import { defineFeature } from "@cosmicdrift/kumiko-framework/engine";
import { z } from "zod";

defineFeature("${name}", (r) => {
  r.entity({
    name: "task",
    fields: {
      title: { type: "text", required: true },
      done: { type: "boolean", default: false },
    },
  });

  r.writeHandler({
    name: "task:create",
    schema: z.object({ title: z.string() }),
    handler: async (_event, _ctx) => {
      return { isSuccess: true, data: { id: "x" } };
    },
    access: { roles: ["user"] },
  });

  r.nav({
    id: "tasks",
    label: "Tasks",
    screen: "${name}:screen:task-list",
  });
});
`;

/** The parser cannot read a handler object passed by reference, which makes the entry "legacy". */
const legacyFeature = (name: string) => `
import { defineFeature } from "@cosmicdrift/kumiko-framework/engine";

const itemCreateHandler = { name: "item:create" };

defineFeature("${name}", (r) => {
  r.writeHandler(itemCreateHandler);
});
`;

/** The files of a package with one feature, described as "Demo.". */
const packageAt = (path: string, featureSource: string) => ({
  [`${path}/package.json`]: { name: "@cosmicdrift/kumiko-sample-demo", description: "Demo." },
  [`${path}/src/feature.ts`]: featureSource,
});

describe("buildFewShotCorpus", () => {
  test("counts canonical and legacy features, one entry each", () => {
    const repoRoot = folder({
      ...packageAt("samples/recipes/canonical-demo", canonicalFeature("canonicalDemo")),
      ...packageAt("samples/recipes/legacy-demo", legacyFeature("legacyDemo")),
    });
    const corpus = buildFewShotCorpus({ repoRoot });
    expect(corpus.entries).toHaveLength(2);
    expect(corpus.totals).toMatchObject({ all: 2, canonical: 1, legacy: 1 });
    expect(corpus.warnings).toEqual([]);
  });

  test("an entry has its id, repo-relative paths, description, tags and count per kind", () => {
    const repoRoot = folder(packageAt("samples/recipes/demo", canonicalFeature("demo")));
    const entry = buildFewShotCorpus({ repoRoot }).entries[0];
    expect(entry).toMatchObject({
      id: "recipes/demo",
      sourcePath: "samples/recipes/demo/src/feature.ts",
      packageJsonPath: "samples/recipes/demo/package.json",
      packageName: "@cosmicdrift/kumiko-sample-demo",
      description: "Demo.",
      featureName: "demo",
      authoringStyle: "canonical",
      patternsByKind: { entity: 1, writeHandler: 1, nav: 1 },
    });
    expect(entry?.parseErrors).toEqual([]);
    // The tags are categories of the pattern library, which may gain more.
    expect(entry?.tags.length).toBeGreaterThanOrEqual(2);
    expect(entry?.patterns).not.toHaveLength(0);
    expect(JSON.stringify(entry?.patterns)).not.toContain(repoRoot);
  });

  test("ignores .ts files that are no feature file", () => {
    const repoRoot = folder({
      ...packageAt("samples/recipes/demo", canonicalFeature("demo")),
      "samples/recipes/demo/src/helpers.ts": "export const x = 1;\n",
      "samples/recipes/demo/src/feature.test.ts": "// not a feature\n",
    });
    const { entries } = buildFewShotCorpus({ repoRoot });
    expect(entries.map((entry) => entry.sourcePath)).toEqual([
      "samples/recipes/demo/src/feature.ts",
    ]);
  });

  // Otherwise the second entry would silently replace the first in a Map<id, entry>.
  test("warns when two feature files lead to the same id", () => {
    const repoRoot = folder({
      ...packageAt("samples/recipes/foo", canonicalFeature("fooA")),
      "samples/recipes/foo/feature.ts": canonicalFeature("fooB"),
    });
    const corpus = buildFewShotCorpus({ repoRoot });
    expect(corpus.entries).toHaveLength(1);
    expect(corpus.warnings).toHaveLength(1);
    expect(corpus.warnings[0]?.message).toMatch(/^duplicate-id:/);
  });

  // The parser may throw or return a legacy entry; the file must not disappear either way.
  test("a file that is no TypeScript ends up as an entry or a warning", () => {
    const repoRoot = folder(packageAt("samples/recipes/broken", "this is not typescript {{{"));
    const { entries, warnings } = buildFewShotCorpus({ repoRoot });
    const handled =
      entries.length === 1 || warnings.some((warning) => warning.sourcePath.endsWith("feature.ts"));
    expect(handled).toBe(true);
  });
});

describe("pathToId", () => {
  test.each([
    ["samples/recipes/basic-entity/src/feature.ts", "recipes/basic-entity"],
    [
      "packages/bundled-features/src/auth-email-password/feature.ts",
      "bundled-features/src/auth-email-password",
    ],
    ["samples/apps/showcase/src/features/demos/feature.ts", "apps/showcase/src/features/demos"],
    ["misc/random.ts", "misc/random.ts"],
    // Only the first prefix goes.
    ["packages/samples/foo/feature.ts", "samples/foo"],
  ])("%s -> %s", (path, id) => {
    expect(pathToId(path)).toBe(id);
  });
});

// Without a floor the corpus drift check goes green after every regeneration, even when a parser
// regression turns canonical features into legacy ones. Only ever raise the minimum and lower the
// maximum.
describe("the framework's own features", () => {
  const MIN_CANONICAL_COUNT = 111;
  // One of them is by design too: the ai-agent-basic recipe registers its mails in a loop.
  const MAX_PARSE_ERROR_COUNT = 61;
  // Rejected by design (runtime factory or closure arguments), so no parser regression.
  const UNREADABLE_BY_DESIGN = new Set(["storeTable", "bootCheck", "startCheck"]);
  const corpus = buildFewShotCorpus({ repoRoot: resolve(import.meta.dir, "../../../..") });

  test("canonical feature count does not fall below the floor", () => {
    expect(corpus.totals.canonical).toBeGreaterThanOrEqual(MIN_CANONICAL_COUNT);
  });

  test("total parse errors do not exceed the ceiling", () => {
    const parseErrors = corpus.entries
      .flatMap((entry) => entry.parseErrors)
      .filter((error) => !UNREADABLE_BY_DESIGN.has(error.methodName));
    expect(parseErrors.length).toBeLessThanOrEqual(MAX_PARSE_ERROR_COUNT);
  });
});
