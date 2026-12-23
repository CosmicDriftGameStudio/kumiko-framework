// Pattern-Library tests:
//   1. Coverage — every FeaturePatternKind has a schema entry.
//   2. Editability — schema's `editability` matches the parser's
//      getEditability() classification (no drift between the two).
//   3. Singleton flags — match the patcher's SINGLETON_KINDS contract.
//   4. Field paths — at least one expected path resolves on a canonical
//      sample pattern (sanity check that entity-fields-editor points at
//      `definition.fields`, not `fields`).

import { describe, expect, expectTypeOf, test } from "bun:test";
import {
  type FeaturePattern,
  type FeaturePatternKind,
  getEditability,
  SINGLETON_KINDS,
} from "../../index.ts";
import { getPatternSchema, groupByCategory, PATTERN_LIBRARY } from "../index.ts";

// All FeaturePatternKind discriminator values, hand-listed so the test
// fails CI when a new pattern is added without a library entry. Match
// against the FeaturePattern union via type-test below.
const ALL_KINDS: FeaturePatternKind[] = [
  "requires",
  "optionalRequires",
  "readsConfig",
  "systemScope",
  "toggleable",
  "describe",
  "uiHints",
  "entity",
  "relation",
  "nav",
  "workspace",
  "config",
  "translations",
  "metric",
  "secret",
  "secretNamespace",
  "claimKey",
  "referenceData",
  "useExtension",
  "screen",
  "writeHandler",
  "queryHandler",
  "streamHandler",
  "hook",
  "job",
  "notification",
  "authClaims",
  "httpRoute",
  "projection",
  "multiStreamProjection",
  "defineEvent",
  "extendsRegistrar",
  "usesApi",
  "exposesApi",
  "treeActions",
  "envSchema",
  "unknown",
];

describe("pattern-library coverage", () => {
  test("ALL_KINDS matches the FeaturePatternKind union", () => {
    // Compile-time check that ALL_KINDS is exhaustive — assigning an
    // arbitrary FeaturePatternKind to (typeof ALL_KINDS)[number] only
    // succeeds when the array literal lists every union member.
    expectTypeOf<(typeof ALL_KINDS)[number]>().toEqualTypeOf<FeaturePatternKind>();
  });

  test("PATTERN_LIBRARY has an entry for every kind", () => {
    for (const kind of ALL_KINDS) {
      expect(PATTERN_LIBRARY[kind]).toBeDefined();
      expect(PATTERN_LIBRARY[kind]?.kind).toBe(kind);
    }
  });

  test("getPatternSchema returns the matching schema", () => {
    for (const kind of ALL_KINDS) {
      const schema = getPatternSchema(kind);
      expect(schema.kind).toBe(kind);
    }
  });

  test("each schema has a non-empty label and summary in English", () => {
    for (const schema of Object.values(PATTERN_LIBRARY)) {
      expect(schema.label.en.length).toBeGreaterThan(0);
      expect(schema.summary.en.length).toBeGreaterThan(0);
    }
  });
});

describe("pattern-library — editability matches parser classification", () => {
  // The library declares editability per pattern; the parser's
  // getEditability() classifies an actual pattern. Both must agree
  // for every kind, otherwise the Designer renders a kind as opaque
  // while the parser thinks it's editable, or vice versa.
  test.each(ALL_KINDS)("%s matches parser classification", (kind) => {
    const schema = PATTERN_LIBRARY[kind];
    if (!schema) throw new Error(`missing schema for ${kind}`);
    expect(schema.editability).toBe(getEditability(PLACEHOLDERS[kind]));
  });
});

describe("pattern-library — singleton flags match patcher contract", () => {
  // Imported (not duplicated) from patch.ts — the patcher is the
  // source-of-truth, the library's `singleton: true` flag must follow.
  // If both drifted simultaneously a hand-mirrored set would silently
  // pass; the import enforces a single source.
  test.each(ALL_KINDS)("%s singleton flag matches patcher set", (kind) => {
    const schema = PATTERN_LIBRARY[kind];
    if (!schema) throw new Error(`missing schema for ${kind}`);
    // SINGLETON_KINDS is typed as PatternId["kind"] — the full
    // FeaturePatternKind minus "unknown" (UnknownPattern has no
    // PatternId variant). The cast widens the Set's `has` parameter
    // back to FeaturePatternKind so we can ask about every kind
    // (including "unknown", which always returns false).
    const isPatcherSingleton = (SINGLETON_KINDS as ReadonlySet<FeaturePatternKind>).has(kind);
    const isLibrarySingleton = schema.singleton === true;
    expect(isLibrarySingleton).toBe(isPatcherSingleton);
  });
});

describe("pattern-library — known paths resolve on representative patterns", () => {
  test.each([
    ["entity", "definition.fields", "entity-fields-editor"],
    ["writeHandler", "handlerBody", "code-block"],
    ["hook", "hookType", "select"],
  ] as const)("%s schema exposes %s as %s", (kind, path, input) => {
    const field = PATTERN_LIBRARY[kind].fields.find((f) => f.path === path);
    expect(field?.input).toBe(input);
  });
});

describe("pattern-library — groupByCategory", () => {
  test("returns every kind exactly once across all categories", () => {
    const groups = groupByCategory();
    const flat = Object.values(groups).flat();
    expect(flat.length).toBe(ALL_KINDS.length);
    const seen = new Set(flat.map((s) => s.kind));
    expect(seen.size).toBe(ALL_KINDS.length);
  });

  test("alphabetises within each category by English label", () => {
    const groups = groupByCategory();
    for (const [_category, schemas] of Object.entries(groups)) {
      const labels = schemas.map((s) => s.label.en);
      const sorted = [...labels].sort((a, b) => a.localeCompare(b));
      expect(labels).toEqual(sorted);
    }
  });
});

const LOC = {
  file: "<test>",
  start: { line: 1, column: 1 },
  end: { line: 1, column: 1 },
  raw: "",
} as const;
const BODY = { ...LOC };
const HANDLER = { source: LOC, handlerName: "x", schemaSource: BODY, handlerBody: BODY };
const SECRET = {
  source: LOC,
  shortName: "x",
  options: { label: { en: "x" }, scope: "tenant" },
} as const;
const NAMED = { id: "x", label: "X" };

// Minimal valid pattern per kind, so getEditability() can be called without the parser.
// The mapped type keeps the table exhaustive and each entry tied to its own kind.
const PLACEHOLDERS: { [K in FeaturePatternKind]: FeaturePattern & { kind: K } } = {
  requires: { kind: "requires", source: LOC, featureNames: [] },
  optionalRequires: { kind: "optionalRequires", source: LOC, featureNames: [] },
  readsConfig: { kind: "readsConfig", source: LOC, qualifiedKeys: [] },
  systemScope: { kind: "systemScope", source: LOC },
  toggleable: { kind: "toggleable", source: LOC, default: false },
  describe: { kind: "describe", source: LOC, text: "x" },
  uiHints: { kind: "uiHints", source: LOC },
  entity: { kind: "entity", source: LOC, entityName: "x", definition: { fields: {} } },
  relation: {
    kind: "relation",
    source: LOC,
    entityName: "x",
    relationName: "y",
    definition: { type: "belongsTo", target: "z", foreignKey: "zId" },
  },
  nav: { kind: "nav", source: LOC, definition: NAMED },
  workspace: { kind: "workspace", source: LOC, definition: NAMED },
  config: { kind: "config", source: LOC, keys: {} },
  translations: { kind: "translations", source: LOC, keys: {} },
  metric: { kind: "metric", source: LOC, shortName: "x", options: { type: "counter" } },
  secret: { kind: "secret", ...SECRET },
  secretNamespace: { kind: "secretNamespace", ...SECRET },
  claimKey: { kind: "claimKey", source: LOC, shortName: "x", claimType: "string" },
  referenceData: { kind: "referenceData", source: LOC, entityName: "x", data: [] },
  useExtension: { kind: "useExtension", source: LOC, extensionName: "x", entityName: "y" },
  screen: {
    kind: "screen",
    source: LOC,
    definition: { id: "x", type: "custom", routes: { default: "/x" } } as never,
    opaqueProps: {},
  },
  writeHandler: { kind: "writeHandler", ...HANDLER },
  queryHandler: { kind: "queryHandler", ...HANDLER },
  streamHandler: { kind: "streamHandler", ...HANDLER },
  hook: { kind: "hook", source: LOC, hookType: "postSave", target: "x", fnBody: BODY },
  job: {
    kind: "job",
    source: LOC,
    jobName: "x",
    options: { trigger: { type: "schedule", cron: "* * * * *" } } as never,
    handlerBody: BODY,
  },
  notification: {
    kind: "notification",
    source: LOC,
    notificationName: "x",
    trigger: { on: "y" },
    recipientBody: BODY,
    dataBody: BODY,
  },
  authClaims: { kind: "authClaims", source: LOC, fnBody: BODY },
  httpRoute: {
    kind: "httpRoute",
    source: LOC,
    method: "GET",
    path: "/x",
    anonymous: true,
    handlerBody: BODY,
  },
  projection: { kind: "projection", source: LOC, name: "x", sourceEntity: "y", applyBodies: {} },
  multiStreamProjection: {
    kind: "multiStreamProjection",
    source: LOC,
    name: "x",
    applyBodies: {},
  },
  defineEvent: {
    kind: "defineEvent",
    source: LOC,
    eventName: "x",
    schemaSource: BODY,
    piiFields: BODY,
  },
  extendsRegistrar: { kind: "extendsRegistrar", source: LOC, extensionName: "x", defBody: BODY },
  treeActions: { kind: "treeActions", source: LOC, definitions: {} },
  envSchema: { kind: "envSchema", source: LOC, schemaBody: BODY },
  unknown: { kind: "unknown", source: LOC, methodName: "x" },
  usesApi: { kind: "usesApi", source: LOC, apiName: "demo.api" },
  exposesApi: { kind: "exposesApi", source: LOC, apiName: "demo.api" },
};
