// Patch-Operation tests: verify add/replace/remove on a SourceFile-in-
// memory. Strategy: build a minimal feature-file as input, apply the
// change, parse the output, assert structural equivalence to the
// expected pattern set. The test trusts parse + render (both already
// pinned by parse.test.ts + render-roundtrip.test.ts) so a failure
// here narrows the cause to patch.ts itself.

import { describe, expect, test } from "bun:test";
import { resolve } from "node:path";
import { Project, type SourceFile } from "ts-morph";
import { parseSourceFile } from "../parse.ts";
import {
  addPattern,
  applyChanges,
  type PatternId,
  removePattern,
  replacePattern,
} from "../patch.ts";
import { createFeaturePatcher } from "../patcher.ts";
import type { FeaturePattern } from "../patterns.ts";
import { featureSource, findPattern, SAMPLE_LOC, sourceFile } from "./source-fixtures.ts";

const ITEM = 'r.entity({ name: "item", fields: { name: { type: "text", required: true } } });';
const METRIC = 'r.metric({ name: "created", type: "counter" });';
const STARTER = featureSource(`  ${ITEM}\n\n  ${METRIC}`, { name: "inventory" });

function feature(name: string, ...calls: string[]): string {
  return featureSource(calls.map((call) => `  ${call}`).join("\n\n"), { name });
}

function kindsOf(sf: SourceFile): string[] {
  return parseSourceFile(sf).patterns.map((p) => p.kind);
}

function expectEmptyFeature(sf: SourceFile): void {
  const reparsed = parseSourceFile(sf);
  expect(reparsed.errors).toEqual([]);
  expect(reparsed.patterns).toEqual([]);
}

const newSecretPattern: FeaturePattern = {
  kind: "secret",
  source: SAMPLE_LOC,
  shortName: "stripeKey",
  options: { description: "Stripe API key" } as never,
};

const replacementMetric: FeaturePattern = {
  kind: "metric",
  source: SAMPLE_LOC,
  shortName: "created",
  options: { type: "histogram" } as never,
};

function entityWithFields(entityName: string, fields: object): FeaturePattern {
  return { kind: "entity", source: SAMPLE_LOC, entityName, definition: { fields } as never };
}

const NAME = { type: "text", required: true };

function expectNameAndSku(sf: SourceFile): void {
  const reparsed = parseSourceFile(sf);
  expect(reparsed.errors).toEqual([]);
  const { definition } = findPattern(reparsed.patterns, "entity");
  const fields = (definition as { fields: Record<string, unknown> }).fields;
  expect(Object.keys(fields)).toEqual(["name", "sku"]);
}

describe("addPattern — appends in canonical Object-Form", () => {
  test("appends a new r.* call at the end of the setup callback", () => {
    const sf = sourceFile(STARTER);
    addPattern(sf, newSecretPattern);

    const reparsed = parseSourceFile(sf);
    expect(reparsed.errors).toEqual([]);
    expect(reparsed.patterns.length).toBe(3);
    expect(reparsed.patterns[2]).toMatchObject({ kind: "secret", shortName: "stripeKey" });
  });

  test("appended call is in canonical Object-Form (single object arg)", () => {
    const sf = sourceFile(STARTER);
    addPattern(sf, newSecretPattern);
    expect(sf.getFullText()).toMatch(/r\.secret\(\{\s+name:\s*"stripeKey"/);
  });

  test("first add into an empty setup callback", () => {
    const sf = sourceFile(feature("blank"));
    addPattern(sf, newSecretPattern);
    expect(kindsOf(sf)).toEqual(["secret"]);
  });
});

describe("addPattern — error paths", () => {
  test("throws when no defineFeature call is present", () => {
    const sf = sourceFile("export const x = 1;");
    expect(() => addPattern(sf, newSecretPattern)).toThrow(/no defineFeature/);
  });
});

describe("replacePattern — substitutes the matching call", () => {
  test("replaces an entity by name with a new entity definition", () => {
    const sf = sourceFile(STARTER);
    const replacement = entityWithFields("item", { name: NAME, sku: { type: "text" } });
    replacePattern(sf, { kind: "entity", entityName: "item" }, replacement);
    expect(findPattern(parseSourceFile(sf).patterns, "entity").entityName).toBe("item");
    expectNameAndSku(sf);
  });

  test("replaces a metric by short name", () => {
    const sf = sourceFile(STARTER);
    replacePattern(sf, { kind: "metric", shortName: "created" }, replacementMetric);
    expect(findPattern(parseSourceFile(sf).patterns, "metric")).toMatchObject({
      shortName: "created",
      options: { type: "histogram" },
    });
  });

  test("throws when no call matches the id", () => {
    const sf = sourceFile(STARTER);
    expect(() =>
      replacePattern(sf, { kind: "entity", entityName: "doesNotExist" }, {
        ...replacementMetric,
        kind: "entity",
        entityName: "doesNotExist",
        definition: { fields: {} } as never,
      } as FeaturePattern),
    ).toThrow(/no call found/);
  });

  test("replaces an object-form hook registered with an allOf target", () => {
    const hook = 'r.hook({ type: "postSave", target: { allOf: "task" }, handler: () => {} });';
    const sf = sourceFile(feature("hooks", hook));
    replacePattern(
      sf,
      { kind: "hook", hookType: "postSave", target: { allOf: "task" } },
      {
        kind: "hook",
        source: SAMPLE_LOC,
        hookType: "postSave",
        target: { allOf: "task" },
        fnBody: { ...SAMPLE_LOC, raw: "() => { /* updated */ }" },
      },
    );
    expect(sf.getFullText()).toContain("/* updated */");
  });

  test("a name-only r.entity call is replaced with the canonical object form", () => {
    const sf = sourceFile(feature("legacy", ITEM));
    const replacement = entityWithFields("item", { name: NAME, code: { type: "text" } });
    replacePattern(sf, { kind: "entity", entityName: "item" }, replacement);
    const text = sf.getFullText();
    expect(text).toMatch(/r\.entity\(\{\s+name: "item",/);
    expect(text).not.toContain('r.entity("item"');
  });
});

describe("removePattern — deletes the matching call cleanly", () => {
  test("removes the metric call entirely", () => {
    const sf = sourceFile(STARTER);
    removePattern(sf, { kind: "metric", shortName: "created" });
    expect(parseSourceFile(sf).errors).toEqual([]);
    expect(kindsOf(sf)).toEqual(["entity"]);
  });

  test("add → remove leaves the file with the same patterns as before", () => {
    const sf = sourceFile(STARTER);
    const before = kindsOf(sf);
    addPattern(sf, newSecretPattern);
    removePattern(sf, { kind: "secret", shortName: "stripeKey" });
    expect(kindsOf(sf)).toEqual(before);
  });

  test("removing an appended pattern collapses the preceding blank line", () => {
    const sf = sourceFile(STARTER);
    addPattern(sf, newSecretPattern);
    const linesBefore = sf.getFullText().split("\n").length;
    removePattern(sf, { kind: "secret", shortName: "stripeKey" });
    expect(sf.getFullText().split("\n").length).toBeLessThan(linesBefore);
    expect(kindsOf(sf)).toEqual(["entity", "metric"]);
  });

  test.each([
    [`${METRIC} ${ITEM}`, "entity"],
    [`${ITEM} ${METRIC}`, "entity"],
  ])("keeps the other call on a shared line: %s", (line, survivor) => {
    const sf = sourceFile(feature("inline", line));
    removePattern(sf, { kind: "metric", shortName: "created" });
    expect(parseSourceFile(sf).errors).toEqual([]);
    expect(kindsOf(sf)).toEqual([survivor]);
  });

  test("throws when no call matches the id", () => {
    const sf = sourceFile(STARTER);
    expect(() => removePattern(sf, { kind: "entity", entityName: "ghost" })).toThrow(
      /no call found/,
    );
  });

  test("findCallForId throws when a singleton-kind appears twice", () => {
    const sf = sourceFile(feature("dup", "r.systemScope();", "r.systemScope();"));
    expect(() => removePattern(sf, { kind: "systemScope" })).toThrow(/singleton/);
  });
});

describe("applyChanges — bulk operations in order", () => {
  test("processes add + replace + remove in order", () => {
    const sf = sourceFile(STARTER);
    applyChanges(sf, [
      { op: "add", pattern: newSecretPattern },
      { op: "replace", id: { kind: "metric", shortName: "created" }, pattern: replacementMetric },
      { op: "remove", id: { kind: "entity", entityName: "item" } },
    ]);
    const reparsed = parseSourceFile(sf);
    expect(reparsed.errors).toEqual([]);
    expect(reparsed.patterns.map((p) => p.kind).sort()).toEqual(["metric", "secret"]);
    expect(findPattern(reparsed.patterns, "metric").options).toMatchObject({ type: "histogram" });
  });
});

describe("custom-code survival — patches don't disturb non-r.* code", () => {
  test("helpers, comments, imports between calls remain unchanged", () => {
    const sf = sourceFile(`
import { defineFeature } from "@cosmicdrift/kumiko-framework/engine";
import { z } from "zod";

const SHARED_HELPER = "computed-at-module-init";

defineFeature("inventory", (r) => {
  // Top-of-feature comment — must survive patches.
  const localConst = 42;

  ${ITEM}

  // Comment between entity and metric — must survive add operations.
  ${METRIC}
});

function unrelatedHelper() {
  return SHARED_HELPER;
}
`);
    addPattern(sf, newSecretPattern);
    const text = sf.getFullText();
    expect(text).toContain("// Top-of-feature comment");
    expect(text).toContain("const localConst = 42;");
    expect(text).toContain("// Comment between entity and metric");
    expect(text).toContain("function unrelatedHelper()");
    expect(text).toContain('SHARED_HELPER = "computed-at-module-init"');
  });
});

describe("patch coverage for the remaining pattern-kinds", () => {
  type Patcher = ReturnType<typeof createFeaturePatcher>;
  const applySources = { "todo:event:created": "async (event, ctx) => {}" };
  const add = (call: (p: Patcher) => void) => (sf: SourceFile) => call(createFeaturePatcher(sf));

  test.each<[string, (sf: SourceFile) => void, PatternId]>([
    [
      "httpRoute (method+path key)",
      add((p) =>
        p.addHttpRoute({
          method: "GET",
          path: "/health",
          handlerSource: "async (c) => c.json({ ok: true })",
          anonymous: true,
        }),
      ),
      { kind: "httpRoute", method: "GET", path: "/health" },
    ],
    [
      "projection (name key)",
      add((p) => p.addProjection({ name: "summary", sourceEntity: "item", applySources })),
      { kind: "projection", name: "summary" },
    ],
    [
      "multiStreamProjection",
      add((p) => p.addMultiStreamProjection({ name: "tenantSummary", applySources })),
      { kind: "multiStreamProjection", name: "tenantSummary" },
    ],
    [
      "useExtension (name+entity key)",
      add((p) => p.addUseExtension({ extension: "auditLog", entity: "item" })),
      { kind: "useExtension", extensionName: "auditLog", entityName: "item" },
    ],
    [
      "notification (name key)",
      add((p) =>
        p.addNotification({
          name: "itemCreated",
          trigger: { on: "item" },
          recipientSource: "async (event, ctx) => []",
          dataSource: "async (event, ctx) => ({})",
        }),
      ),
      { kind: "notification", notificationName: "itemCreated" },
    ],
    [
      "authClaims (singleton key)",
      add((p) => p.addAuthClaims({ handlerSource: 'async (user, ctx) => ({ teamId: "t1" })' })),
      { kind: "authClaims" },
    ],
    [
      "defineEvent with migrations",
      add((p) =>
        p.addDefineEvent({
          name: "itemCreated",
          schemaSource: "z.object({ id: z.string() })",
          piiFieldsSource: '"none"',
          version: 2,
          migrations: { "1": "(old) => old" },
        }),
      ),
      { kind: "defineEvent", eventName: "itemCreated" },
    ],
    [
      "nav (id key)",
      add((p) =>
        p.addNav({
          definition: { id: "items", label: "Items", screen: "inventory:screen:list" },
        }),
      ),
      { kind: "nav", id: "items" },
    ],
    [
      "workspace (id key)",
      add((p) => p.addWorkspace({ definition: { id: "admin", label: "Admin" } })),
      { kind: "workspace", id: "admin" },
    ],
    [
      "extendsRegistrar (extensionName key)",
      (sf) =>
        addPattern(sf, {
          kind: "extendsRegistrar",
          source: SAMPLE_LOC,
          extensionName: "auditLog",
          defBody: { ...SAMPLE_LOC, raw: "{ hooks: {} }" },
        }),
      { kind: "extendsRegistrar", extensionName: "auditLog" },
    ],
  ])("add + remove via PatternId for %s", (_title, addTo, id) => {
    const sf = sourceFile(STARTER);
    addTo(sf);
    expect(kindsOf(sf)).toHaveLength(3);
    expect(kindsOf(sf)).toContain(id.kind);
    removePattern(sf, id);
    expect(kindsOf(sf)).not.toContain(id.kind);
  });
});

const RELATION = 'r.relation({ entity: "task", name: "owner", kind: "belongsTo", to: "user" });';
const JOB = 'r.job({ name: "nightly", trigger: { cron: "0 0 * * *" }, handler: async () => {} });';
const NOTIFICATION = `r.notification({
    name: "taskCreated",
    trigger: { on: "task" },
    recipient: () => ({}),
    data: () => ({}),
  });`;
const RELATION_ID: PatternId = { kind: "relation", entityName: "task", relationName: "owner" };
const JOB_ID: PatternId = { kind: "job", jobName: "nightly" };
const WRITE_ID: PatternId = { kind: "writeHandler", handlerName: "task:create" };
const NOTIFICATION_ID: PatternId = { kind: "notification", notificationName: "taskCreated" };

const LEGACY = feature(
  "legacy",
  RELATION,
  'r.hook({ type: "postSave", target: "task", handler: () => {} });',
  'r.hook({ type: "preDelete", target: { allOf: "task" }, handler: () => {} });',
  JOB,
  'r.writeHandler({ name: "task:create", schema: z.object({}), handler: async () => ({}) });',
  'r.queryHandler({ name: "task:list", schema: z.object({}), handler: async () => [] });',
  NOTIFICATION,
);

const OBJECT_FORM = feature(
  "object",
  RELATION,
  JOB,
  'r.applyExtension({ name: "audit", entity: "task" });',
  `r.writeHandler({
    name: "task:create",
    schema: z.object({}),
    handler: async () => ({}),
  });`,
  NOTIFICATION,
);

describe("callMatchesId — lookups in a mixed feature", () => {
  test.each<[string, string, PatternId]>([
    ["a relation by entity+name", LEGACY, RELATION_ID],
    ["a job by name", LEGACY, JOB_ID],
    ["an object-form writeHandler by name", LEGACY, WRITE_ID],
    [
      "an object-form queryHandler by name",
      LEGACY,
      { kind: "queryHandler", handlerName: "task:list" },
    ],
    ["a notification by name", LEGACY, NOTIFICATION_ID],
    ["an object-form relation", OBJECT_FORM, RELATION_ID],
    ["an object-form job", OBJECT_FORM, JOB_ID],
    [
      "an object-form useExtension",
      OBJECT_FORM,
      { kind: "useExtension", extensionName: "audit", entityName: "task" },
    ],
    ["an object-form writeHandler", OBJECT_FORM, WRITE_ID],
    ["an object-form notification", OBJECT_FORM, NOTIFICATION_ID],
  ])("removePattern finds %s", (_title, source, id) => {
    const sf = sourceFile(source);
    removePattern(sf, id);
    expect(kindsOf(sf)).not.toContain(id.kind);
  });

  test.each<[string, PatternId]>([
    ["type+string target", { kind: "hook", hookType: "postSave", target: "task" }],
    ["an allOf target", { kind: "hook", hookType: "preDelete", target: { allOf: "task" } }],
  ])("removePattern finds an object-form hook by %s", (_title, id) => {
    const sf = sourceFile(LEGACY);
    removePattern(sf, id);
    expect(kindsOf(sf).filter((kind) => kind === "hook")).toHaveLength(1);
  });
});

const REFERENCE_DATA = feature(
  "geo",
  'r.referenceData({ entity: "country", data: [{ code: "DE" }] });',
  'r.referenceData({ entity: "currency", data: [{ code: "EUR" }] });',
);

describe("callMatchesId — hooks, referenceData and literal stepKey", () => {
  const hooks = (type: string, wrap: (name: string) => string) =>
    feature(
      "hooks",
      ...["task", "note"].map(
        (name) => `r.hook({ type: "${type}", target: ${wrap(name)}, handler: () => {} });`,
      ),
    );

  // [title, source, id, text that stays, text that must be gone]
  test.each<[string, string, PatternId, string, string]>([
    [
      "the hook whose string target matches",
      hooks("postSave", (name) => `"${name}"`),
      { kind: "hook", hookType: "postSave", target: "note" },
      'target: "task"',
      '"note"',
    ],
    [
      "the hook whose allOf target matches",
      hooks("preDelete", (name) => `{ allOf: "${name}" }`),
      { kind: "hook", hookType: "preDelete", target: { allOf: "note" } },
      'r.hook({ type: "preDelete", target: { allOf: "task" }, handler: () => {} });',
      '"note"',
    ],
    [
      "a referenceData by entity",
      REFERENCE_DATA,
      { kind: "referenceData", entityName: "country" },
      'entity: "currency"',
      '"country"',
    ],
    [
      "an object-form referenceData by entity",
      REFERENCE_DATA,
      { kind: "referenceData", entityName: "currency" },
      'entity: "country"',
      '"currency"',
    ],
  ])("removePattern picks %s", (_title, source, id, kept, gone) => {
    const sf = sourceFile(source);
    removePattern(sf, id);
    expect(sf.getFullText()).toContain(kept);
    expect(sf.getFullText()).not.toContain(gone);
  });
});

// The dominant bundled-features style authors names as imported/local constants, and the parser
// accepts inline `{ name: "..." }` refs: findCallForId has to locate calls written either way,
// same-file and cross-file via a real filesystem Project.
const SAME_FILE_CONST = featureSource(
  '  r.entity({ name: ENTITY, fields: { name: { type: "text", required: true } } });',
  { name: "inventory", preamble: 'const ENTITY = "task";\n' },
);

function loadFixture(relPath: string): SourceFile {
  const project = new Project({
    skipAddingFilesFromTsConfig: true,
    skipFileDependencyResolution: true,
  });
  return project.addSourceFileAtPath(resolve(__dirname, relPath));
}

describe("findCallForId resolves identifier-authored names and inline refs", () => {
  test.each<[string, () => SourceFile, PatternId]>([
    [
      "a call whose name arg is a same-file const identifier",
      () => sourceFile(SAME_FILE_CONST),
      { kind: "entity", entityName: "task" },
    ],
    [
      "an extendsRegistrar call authored with a cross-file imported constant",
      () => loadFixture("fixtures/cross-file-name-const/feature.ts"),
      { kind: "extendsRegistrar", extensionName: "audit" },
    ],
    [
      "a call with both names authored as cross-file imported constants",
      () => loadFixture("fixtures/cross-file-patch-const/feature.ts"),
      { kind: "useExtension", extensionName: "tenant-data", entityName: "item" },
    ],
    [
      "an object-form useExtension whose entity is an inline { name } ref",
      () =>
        sourceFile(
          feature("inventory", 'r.applyExtension({ name: "audit", entity: { name: "item" } });'),
        ),
      { kind: "useExtension", extensionName: "audit", entityName: "item" },
    ],
    [
      "an object-form hook whose target is an inline { name } ref",
      () =>
        sourceFile(
          feature(
            "hooks",
            'r.hook({ type: "postSave", target: { name: "task" }, handler: () => {} });',
          ),
        ),
      { kind: "hook", hookType: "postSave", target: "task" },
    ],
  ])("removePattern finds %s", (_title, load, id) => {
    const sf = load();
    removePattern(sf, id);
    expectEmptyFeature(sf);
  });

  test("replacePattern finds a call whose name arg is a same-file const identifier", () => {
    const sf = sourceFile(SAME_FILE_CONST);
    const replacement = entityWithFields("task", { name: NAME, sku: { type: "text" } });
    replacePattern(sf, { kind: "entity", entityName: "task" }, replacement);
    expectNameAndSku(sf);
  });

  test("does not match when the identifier resolves to a different string", () => {
    const sf = sourceFile(SAME_FILE_CONST);
    expect(() => removePattern(sf, { kind: "entity", entityName: "other" })).toThrow(
      /no call found/,
    );
  });
});
