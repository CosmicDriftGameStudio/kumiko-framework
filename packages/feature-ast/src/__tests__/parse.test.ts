// Tests for the feature-ast parser. Two layers:
//
//   1. Structural contract — defineFeature discovery, walker, dynamic
//      registrar param name, source-order, SourceLocation. Every
//      extractor relies on these.
//   2. Per-extractor coverage — one focused test per concrete
//      extractor as it lands.
//
// Methods without an extractor yet still get caught by the dispatcher
// and surfaced as UnknownPattern with the correct methodName, so the
// Designer/AI know the call exists.

import { describe, expect, test } from "bun:test";
import { resolve } from "node:path";
import { isRawRefSentinel, readDataLiteralNode } from "../extractors/shared.ts";
import { parseFeatureFile, parseSourceFile } from "../parse.ts";
import { renderFeatureFile } from "../render.ts";
import { memoryProject, parseSource, sourceFile } from "./source-fixtures.ts";

function feature(body: string, preamble = ""): string {
  return `${preamble}\ndefineFeature("f", (r) => {\n  ${body}\n});\n`;
}

function parseBody(body: string, preamble = "") {
  return parseSource(feature(body, preamble));
}

function prop(pattern: unknown, key: string): Record<string, unknown> {
  return (pattern as Record<string, Record<string, unknown> | undefined> | undefined)?.[key] ?? {};
}

// [title, source, expected first pattern]
function itParses(cases: ReadonlyArray<[string, string, object]>): void {
  test.each(cases)("%s", (_title, source, expected) => {
    const result = parseSource(source);
    expect(result.errors).toEqual([]);
    expect(result.patterns[0]).toMatchObject(expected);
  });
}

function itRejects(methodName: string, cases: ReadonlyArray<[string, string]>): void {
  test.each(cases)("emits a ParseError: %s", (_title, source) => {
    const result = parseSource(source);
    expect(result.patterns).toEqual([]);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]?.methodName).toBe(methodName);
  });
}

// [title, source, substring of the reason]
function itRejectsBecause(methodName: string, cases: ReadonlyArray<[string, string, string]>) {
  test.each(cases)("emits a ParseError with a reason: %s", (_title, source, reason) => {
    const result = parseSource(source);
    expect(result.patterns).toEqual([]);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]?.methodName).toBe(methodName);
    expect(result.errors[0]?.reason).toContain(reason);
  });
}

describe("parseSourceFile", () => {
  test("extracts featureName from defineFeature(name, setup)", () => {
    const result = parseSource(`
import { defineFeature } from "@cosmicdrift/kumiko-framework/engine";
defineFeature("myFeature", (r) => {
  r.entity({ name: "task", fields: { name: { type: "text" } } });
});
`);
    expect(result.featureName).toBe("myFeature");
  });

  test("returns one pattern per r.* call, in source order", () => {
    const result = parseBody(
      'r.entity({ name: "task", fields: {} });\n  r.requires("auth");\n  r.systemScope();',
    );
    expect(result.patterns).toHaveLength(3);
    expect(result.patterns.map((p) => p.kind)).toEqual(["entity", "requires", "systemScope"]);
  });

  test("follows the setup callback's parameter name (NOT hardcoded 'r')", () => {
    const result = parseSource(`
defineFeature("alt", (registrar) => {
  registrar.entity({ name: "task", fields: {} });
  registrar.requires("auth");
});
`);
    expect(result.patterns.map((p) => p.kind)).toEqual(["entity", "requires"]);
  });

  test("ignores method calls on receivers that aren't the registrar", () => {
    const result = parseBody(`const helper = { entity: () => {} };
  helper.entity(); // must not be reported
  console.log("noise"); // must not be reported
  r.entity({ name: "task", fields: {} });`);
    expect(result.patterns).toHaveLength(1);
    expect(result.patterns[0]).toMatchObject({ kind: "entity", entityName: "task" });
  });

  test("returns empty result when no defineFeature is present", () => {
    const result = parseSource("export const x = 1;");
    expect(result.featureName).toBeUndefined();
    expect(result.patterns).toEqual([]);
    expect(result.errors).toEqual([]);
  });

  test("attaches a 1-based SourceLocation pointing at the call", () => {
    const result = parseSource(`defineFeature("loc", (r) => {
  r.entity({ name: "task", fields: {} });
});
`);
    expect(result.patterns).toHaveLength(1);
    const source = result.patterns[0]?.source;
    expect(source).toBeDefined();
    expect(source?.start.line).toBe(2);
    expect(source?.raw).toContain("r.entity");
  });

  test("falls back to UnknownPattern when defineFeature is missing the setup callback", () => {
    const result = parseSource(`defineFeature("nameOnly");`);
    expect(result.featureName).toBe("nameOnly");
    expect(result.patterns).toEqual([]);
  });

  const WRAPPERS: ReadonlyArray<[string, string, object[]]> = [
    [
      "recurses into a locally declared registrar-wrapper function",
      feature(
        "r.systemScope();\n  registerTaskScreens(r);",
        `function registerTaskScreens(registrar) {
  registrar.entity({ name: "task", fields: {} });
  registrar.requires("auth");
}`,
      ),
      [{ kind: "entity" }, { kind: "requires" }, { kind: "systemScope" }],
    ],
    [
      "recurses into a registrar-wrapper declared as a const arrow function",
      feature(
        "registerTaskScreens(r);",
        `const registerTaskScreens = (registrar) => {
  registrar.entity({ name: "task", fields: {} });
};`,
      ),
      [{ kind: "entity", entityName: "task" }],
    ],
    [
      "ignores a bare call that does not receive the registrar as an argument",
      feature("unrelated();\n  r.systemScope();", "function unrelated() {\n  return 1;\n}"),
      [{ kind: "systemScope" }],
    ],
    [
      "does not infinite-loop on a registrar-wrapper cycle",
      feature(
        "a(r);",
        `function a(registrar) {
  registrar.systemScope();
  b(registrar);
}
function b(registrar) {
  a(registrar);
}`,
      ),
      [{ kind: "systemScope" }],
    ],
  ];

  test.each(WRAPPERS)("%s", (_title, source, patterns) => {
    const result = parseSource(source);
    expect(result.errors).toEqual([]);
    expect(result.patterns).toMatchObject(patterns);
  });
});

describe("readDataLiteralNode — raw-ref sentinel", () => {
  function readExpression(source: string) {
    const decl = sourceFile(`const __probe__ = (${source});`).getVariableDeclarationOrThrow(
      "__probe__",
    );
    return readDataLiteralNode(decl.getInitializerOrThrow());
  }

  test.each<[string, string]>([
    ["Identifier reference", "eventEntity"],
    ["zero-arg call expression", "createInviteBrandingQuery()"],
    ["member access", "config.timeout"],
  ])("%s resolves to a raw-ref sentinel with the exact source text", (_title, source) => {
    const value = readExpression(source);
    expect(isRawRefSentinel(value)).toBe(true);
    expect(value).toEqual({ __raw: source });
  });

  test("a single unresolvable property no longer bubbles the whole object to undefined", () => {
    const value = readExpression("{ timeout: 30, query: createQuery() }");
    expect(isRawRefSentinel(value)).toBe(false);
    expect(value).toEqual({ timeout: 30, query: { __raw: "createQuery()" } });
  });
});

describe("extractRequires / extractOptionalRequires", () => {
  itParses([
    [
      "captures every string-literal argument as featureNames",
      feature('r.requires("auth", "tenant");'),
      { kind: "requires", featureNames: ["auth", "tenant"] },
    ],
    [
      "resolves a local const identifier arg via the raw-ref sentinel",
      feature("r.requires(dep);", 'const dep = "auth";'),
      { kind: "requires", featureNames: [{ __raw: "dep" }] },
    ],
    [
      "optionalRequires captures featureNames analogous to requires",
      feature('r.optionalRequires("billing");'),
      { kind: "optionalRequires", featureNames: ["billing"] },
    ],
    [
      "optionalRequires keeps a computed feature-name arg as a raw-ref sentinel",
      feature("r.optionalRequires(someFeature.name);", 'const someFeature = { name: "billing" };'),
      { kind: "optionalRequires", featureNames: [{ __raw: "someFeature.name" }] },
    ],
  ]);

  itRejects("requires", [["an argument cannot be resolved at all", feature("r.requires(5);")]]);
});

describe("extractReadsConfig / extractSystemScope / extractToggleable", () => {
  itParses([
    [
      "readsConfig captures qualifiedKeys",
      feature('r.readsConfig("auth:config:jwt-ttl", "tenant:config:locale");'),
      { kind: "readsConfig", qualifiedKeys: ["auth:config:jwt-ttl", "tenant:config:locale"] },
    ],
    [
      "readsConfig keeps a computed key arg as a raw-ref sentinel",
      feature(
        'r.readsConfig(cfg.key, "tenant:config:locale");',
        'const cfg = { key: "auth:config:jwt-ttl" };',
      ),
      { kind: "readsConfig", qualifiedKeys: [{ __raw: "cfg.key" }, "tenant:config:locale"] },
    ],
    ["systemScope has no payload", feature("r.systemScope();"), { kind: "systemScope" }],
    [
      "toggleable reads the default flag from a literal object",
      feature("r.toggleable({ default: true });"),
      { kind: "toggleable", default: true },
    ],
  ]);

  itRejects("toggleable", [
    ["the argument is missing", feature("r.toggleable();")],
    [
      "default is not a literal boolean",
      feature("r.toggleable({ default: flag });", "const flag = true;"),
    ],
  ]);
});

describe("extractEntity", () => {
  const TEXT_TITLE = { fields: { title: { type: "text" } } };

  itParses([
    [
      "captures entityName + plain-data definition",
      feature(`r.entity({
    name: "task",
    fields: {
      title: { type: "text", required: true },
      done: { type: "boolean", default: false },
    },
  });`),
      {
        kind: "entity",
        entityName: "task",
        definition: {
          fields: {
            title: { type: "text", required: true },
            done: { type: "boolean", default: false },
          },
        },
      },
    ],
    [
      "keeps an unresolved const reference as a raw-ref sentinel",
      feature(
        "r.entity(eventEntity);",
        'const eventEntity = createEntity({ name: "event", fields: { name: { type: "text" } } });',
      ),
      { kind: "entity", entityName: "event", definition: { __raw: "eventEntity" } },
    ],
    [
      "reads `{ name, ...ref, backingTable }` as a raw-ref definition and keeps the table wiring",
      feature(
        'r.entity({ name: "event", ...eventEntity, backingTable: eventsTable });',
        'const eventEntity = { fields: { name: { type: "text" } } };',
      ),
      {
        kind: "entity",
        entityName: "event",
        definition: { __raw: "eventEntity" },
        backingTable: { __raw: "eventsTable" },
      },
    ],
    [
      "reads `{ ...ref, name }` as a raw-ref definition that overrides the referenced name",
      feature(
        'r.entity({ ...helpEntity, name: "helpdesk-request" });',
        'const helpEntity = createEntity({ name: "help", fields: {} });',
      ),
      {
        kind: "entity",
        entityName: "helpdesk-request",
        definition: { __raw: "helpEntity" },
        overridesName: true,
      },
    ],
    [
      "reads the name of an inline createEntity call when it is a const",
      feature("r.entity(createEntity({ name: NOTE, fields: {} }));", 'const NOTE = "note";'),
      { kind: "entity", entityName: "note" },
    ],
    [
      "keeps a factory call reference inside a nested property as a raw-ref sentinel",
      feature(
        'r.entity({ name: "task", fields: buildFields() });',
        'function buildFields() {\n  return { name: { type: "text" } };\n}',
      ),
      { kind: "entity", entityName: "task", definition: { fields: { __raw: "buildFields()" } } },
    ],
    [
      "walks through `as const` and `satisfies` wrappers",
      feature('r.entity({ name: "task", fields: { name: { type: "text" as const } } });'),
      { kind: "entity", definition: { fields: { name: { type: "text" } } } },
    ],
    [
      "object form captures name + definition",
      feature('r.entity({ name: "task", fields: { title: { type: "text" } } });'),
      { kind: "entity", entityName: "task", definition: TEXT_TITLE },
    ],
  ]);

  itRejects("entity", [
    [
      "the definition contains a function value",
      feature(`r.entity({
    name: "task",
    fields: {
      title: { type: "text", default: () => "untitled" },
    },
  });`),
    ],
    ["called with no arguments", feature("r.entity();")],
    ["object form is missing the name property", feature("r.entity({ fields: {} });")],
    [
      "object form definition contains a function value",
      feature(
        'r.entity({ name: "task", fields: { title: { type: "text", default: () => "x" } } });',
      ),
    ],
    ["the positional definition argument is missing", feature('r.entity("task");')],
  ]);
});

describe("extractRelation", () => {
  const OWNER = { kind: "belongsTo", to: "user" };

  itParses([
    [
      "reads entity ref + relation name + plain-data definition",
      feature('r.relation("task", "owner", { kind: "belongsTo", to: "user" });'),
      { kind: "relation", entityName: "task", relationName: "owner", definition: OWNER },
    ],
    [
      "accepts inline { name: '...' } literal as entity ref",
      feature('r.relation({ name: "task" }, "owner", { kind: "belongsTo", to: "user" });'),
      { kind: "relation", entityName: "task", relationName: "owner" },
    ],
    [
      "object form captures entity, name and definition",
      feature('r.relation({ entity: "task", name: "owner", kind: "belongsTo", to: "user" });'),
      { kind: "relation", entityName: "task", relationName: "owner", definition: OWNER },
    ],
  ]);

  itRejects("relation", [
    [
      "entity ref is an unresolvable identifier",
      feature(
        'r.relation(taskRef, "owner", { kind: "belongsTo", to: "user" });',
        'const taskRef = { name: "task" };',
      ),
    ],
    ["called with no arguments", feature("r.relation();")],
    [
      "object form is missing the entity property",
      feature('r.relation({ name: "owner", kind: "belongsTo" });'),
    ],
    [
      "object form is missing the name property",
      feature('r.relation({ entity: "task", kind: "belongsTo" });'),
    ],
    [
      "the relation name is not a string literal",
      feature('r.relation("task", REL, { kind: "belongsTo" });'),
    ],
    ["the positional definition argument is missing", feature('r.relation("task", "owner");')],
  ]);
});

describe("extractNav / extractWorkspace", () => {
  itParses([
    [
      "captures the NavDefinition",
      feature('r.nav({ id: "tasks", label: "Tasks", screen: "tasks:screen:list" });'),
      { kind: "nav", definition: { id: "tasks", label: "Tasks", screen: "tasks:screen:list" } },
    ],
    [
      "captures the WorkspaceDefinition",
      feature('r.workspace({ id: "admin", label: "Admin" });'),
      { kind: "workspace", definition: { id: "admin", label: "Admin" } },
    ],
  ]);

  itRejects("nav", [
    ["called with no arguments", feature("r.nav();")],
    ["the definition is not a plain object", feature("r.nav(() => {});")],
  ]);
  itRejects("workspace", [["called with no arguments", feature("r.workspace();")]]);
});

describe("extractConfig / extractTranslations", () => {
  const CONFIG_KEYS = {
    jwtTtl: { type: "number", default: 3600 },
    locale: { type: "string", default: "en" },
  };

  itParses([
    [
      "config captures keys map",
      feature(`r.config({
    keys: {
      jwtTtl: { type: "number", default: 3600 },
      locale: { type: "string", default: "en" },
    },
  });`),
      { kind: "config", keys: CONFIG_KEYS },
    ],
    [
      "translations captures the locale tree",
      feature(
        'r.translations({ keys: { en: { greeting: "hello" }, de: { greeting: "hallo" } } });',
      ),
      { kind: "translations", keys: { en: { greeting: "hello" }, de: { greeting: "hallo" } } },
    ],
  ]);

  itRejects("config", [
    ["keys property is missing", feature("r.config({});")],
    ["called with no arguments", feature("r.config();")],
    ["the argument is not a plain object", feature("r.config(() => {});")],
  ]);
  itRejects("translations", [
    ["called with no arguments", feature("r.translations();")],
    ["keys property is missing", feature("r.translations({});")],
  ]);
});

describe("extractMetric / extractSecret / extractClaimKey", () => {
  itParses([
    [
      "metric object form captures shortName + options",
      feature('r.metric({ name: "requests", type: "counter", description: "API requests" });'),
      {
        kind: "metric",
        shortName: "requests",
        options: { type: "counter", description: "API requests" },
      },
    ],
    [
      "secret object form captures shortName + options",
      feature('r.secret({ name: "apiKey", description: "Stripe API key" });'),
      { kind: "secret", shortName: "apiKey", options: { description: "Stripe API key" } },
    ],
    [
      "claimKey object form captures shortName + claim type",
      feature('r.claimKey({ name: "teamId", type: "string" });'),
      { kind: "claimKey", shortName: "teamId", claimType: "string" },
    ],
  ]);

  itRejects("metric", [
    ["called with no arguments", feature("r.metric();")],
    ["object form is missing the name property", feature('r.metric({ type: "counter" });')],
    ["the name is not a string literal", feature('r.metric(NAME, { type: "counter" });')],
    ["the options argument is missing", feature('r.metric("requests");')],
    ["options is not a plain object", feature('r.metric("requests", () => {});')],
  ]);
  itRejects("secret", [["called with no arguments", feature("r.secret();")]]);
  itRejects("claimKey", [
    ["invalid claim type", feature('r.claimKey({ name: "teamId", type: "bigint" });')],
    ["called with no arguments", feature("r.claimKey();")],
  ]);
});

describe("extractReferenceData", () => {
  const STATUSES = [
    { id: "open", label: "Open" },
    { id: "closed", label: "Closed" },
  ];

  itParses([
    [
      "captures entity name + data array",
      feature(`r.referenceData({
    entity: "status",
    data: [
      { id: "open", label: "Open" },
      { id: "closed", label: "Closed" },
    ],
  });`),
      { kind: "referenceData", entityName: "status", data: STATUSES },
    ],
    [
      "captures the optional upsertKey",
      feature('r.referenceData({ entity: "status", data: [{ id: "open" }], upsertKey: "id" });'),
      { kind: "referenceData", entityName: "status", upsertKey: "id" },
    ],
    [
      "object form captures entity, data and upsertKey",
      feature(`r.referenceData({
    entity: "status",
    data: [{ id: "open" }, { id: "closed" }],
    upsertKey: "id",
  });`),
      {
        kind: "referenceData",
        entityName: "status",
        data: [{ id: "open" }, { id: "closed" }],
        upsertKey: "id",
      },
    ],
    [
      "accepts an inline { name: '...' } entity ref",
      feature('r.referenceData({ entity: { name: "status" }, data: [{ id: "open" }] });'),
      { kind: "referenceData", entityName: "status" },
    ],
  ]);

  itRejects("referenceData", [
    ["called with no arguments", feature("r.referenceData();")],
    ["object form is missing the data property", feature('r.referenceData({ entity: "status" });')],
    [
      "object form is missing the entity property",
      feature('r.referenceData({ data: [{ id: "open" }] });'),
    ],
    [
      "object form's data is not an array of plain objects",
      feature('r.referenceData({ entity: "status", data: "not-an-array" });'),
    ],
    ["the positional data argument is missing", feature('r.referenceData("status");')],
    [
      "positional upsertKey option is not a string",
      feature('r.referenceData("status", [{ id: "open" }], { upsertKey: 123 });'),
    ],
    [
      "object form entity ref is unresolvable",
      feature(
        'r.referenceData({ entity: ent, data: [{ id: "open" }] });',
        'const ent = { name: "status" };',
      ),
    ],
    [
      "positional data is not an array of plain objects",
      feature('r.referenceData("status", "not-an-array");'),
    ],
    [
      "positional options is not a plain object",
      feature('r.referenceData("status", [{ id: "open" }], () => {});'),
    ],
  ]);
});

describe("extractUseExtension", () => {
  itParses([
    [
      "captures extension name + entity ref",
      feature('r.applyExtension({ name: "audit", entity: "task" });'),
      { kind: "useExtension", extensionName: "audit", entityName: "task" },
    ],
    [
      "captures the inline options",
      feature('r.applyExtension({ name: "audit", entity: "task", mode: "verbose" });'),
      {
        kind: "useExtension",
        extensionName: "audit",
        entityName: "task",
        options: { mode: "verbose" },
      },
    ],
    [
      "keeps a single spread as a raw reference",
      feature('r.applyExtension({ name: "audit", entity: "task", ...auditOptions });'),
      { kind: "useExtension", options: { __raw: "auditOptions" } },
    ],
    [
      "accepts an inline { name: '...' } entity ref",
      feature('r.applyExtension({ name: "audit", entity: { name: "task" } });'),
      { kind: "useExtension", entityName: "task" },
    ],
  ]);

  itRejects("useExtension", [
    ["called with no arguments", feature("r.applyExtension();")],
    ["the entity property is missing", feature('r.applyExtension({ name: "audit" });')],
    ["the name property is missing", feature('r.applyExtension({ entity: "task" });')],
    [
      "the extension name is unresolvable",
      feature('r.applyExtension({ name: EXT, entity: "task" });'),
    ],
    [
      "the entity ref is unresolvable",
      feature('r.applyExtension({ name: "audit", entity: ent });', 'const ent = { name: "task" };'),
    ],
    ["called positionally", feature('r.applyExtension("audit", "task");')],
  ]);
});

describe("extractHook", () => {
  const ESCAPE = { reason: "reindexes via SYSTEM", grants: ["systemIdentity"] };

  itParses([
    [
      "extracts a postQuery hook",
      feature('r.hook("postQuery", "task:list", async ({ rows }) => ({ rows }));'),
      { kind: "hook", hookType: "postQuery", target: "task:list" },
    ],
    [
      "captures the optional phase from the options object",
      feature('r.hook("postSave", "task", (event, ctx) => {}, { phase: "afterCommit" });'),
      { kind: "hook", phase: "afterCommit" },
    ],
    [
      "captures the optional escapeHatch from the options object (positional form)",
      feature(
        'r.hook("postSave", "task", (event, ctx) => {}, { escapeHatch: { reason: "reindexes via SYSTEM", grants: ["systemIdentity"] } });',
      ),
      { kind: "hook", escapeHatch: ESCAPE },
    ],
    [
      "captures the optional escapeHatch from the object form",
      feature(`r.hook({
    type: "postSave",
    target: "task",
    handler: (event, ctx) => {},
    escapeHatch: { reason: "reindexes via SYSTEM", grants: ["systemIdentity"] },
  });`),
      { kind: "hook", escapeHatch: ESCAPE },
    ],
    [
      "object form captures type, target and handler",
      feature('r.hook({ type: "preSave", target: "task", handler: (event, ctx) => {} });'),
      { kind: "hook", hookType: "preSave", target: "task" },
    ],
    [
      "captures a multi-entity target array",
      feature('r.hook("postSave", ["task", "note"], () => {});'),
      { kind: "hook", target: ["task", "note"] },
    ],
    [
      "captures hookType and the allOf entity from positional form",
      feature('r.hook("postSave", { allOf: "task" }, (event, ctx) => {});'),
      { kind: "hook", hookType: "postSave", target: { allOf: "task" } },
    ],
    [
      "captures hookType and the allOf entity from object form",
      feature('r.hook({ type: "postDelete", target: { allOf: "task" }, handler: () => {} });'),
      { kind: "hook", hookType: "postDelete", target: { allOf: "task" } },
    ],
  ]);

  test("captures hookType, target and the function body", () => {
    const result = parseBody(
      'r.hook("postSave", "task", (event, ctx) => { console.log(event); });',
    );
    expect(result.patterns[0]).toMatchObject({ kind: "hook", hookType: "postSave" });
    expect(result.patterns[0]).toMatchObject({ target: "task" });
    expect(prop(result.patterns[0], "fnBody")["raw"]).toContain("(event, ctx)");
  });

  itRejects("hook", [
    ["unknown hook type", feature('r.hook("postCommit", "task", () => {});')],
    [
      "object form has an unknown hook type",
      feature('r.hook({ type: "postCommit", target: "task", handler: () => {} });'),
    ],
    [
      "object form is missing the handler property",
      feature('r.hook({ type: "postSave", target: "task" });'),
    ],
    [
      "object form handler is not an inline function",
      feature('r.hook({ type: "postSave", target: "task", handler: handlerRef });'),
    ],
    ["called with no arguments", feature("r.hook();")],
    [
      "object form is missing the type property",
      feature('r.hook({ target: "task", handler: () => {} });'),
    ],
    [
      "object form is missing the target property",
      feature('r.hook({ type: "postSave", handler: () => {} });'),
    ],
    ["the handler is not an inline function", feature('r.hook("postSave", "task", handlerRef);')],
    ["the hook type is not a string literal", feature('r.hook(TYPE, "task", () => {});')],
    ["the target argument is missing", feature('r.hook("postSave");')],
    [
      "object form target is not a valid ref",
      feature('r.hook({ type: "postSave", target: 123, handler: () => {} });'),
    ],
    ["the hook function argument is missing", feature('r.hook("postSave", "task");')],
    [
      "a malformed allOf value (not a string/ref)",
      feature('r.hook("postSave", { allOf: 123 }, () => {});'),
    ],
  ]);
});

describe("extractAuthClaims", () => {
  itParses([
    [
      "captures the function body as a SourceLocation",
      feature('r.authClaims(async (user, ctx) => ({ teamId: "t1" }));'),
      { kind: "authClaims" },
    ],
  ]);

  itRejects("authClaims", [
    ["called with no arguments", feature("r.authClaims();")],
    ["the argument is not an inline function", feature("r.authClaims(handlerRef);")],
  ]);
});

const SIGNED_IN = { openToAll: { reason: "test handler callable by any signed-in test user" } };
const REINDEX = {
  reason: "bulk reindex writes via db.global()",
  grants: ["systemIdentity"],
};
const OK_HANDLER = "async (event, ctx) => ({ isSuccess: true, data: {} })";
const INLINE_WRITE = `z.object({ title: z.string() }), async (event, ctx) => {
    return { isSuccess: true, data: {} };
  }`;

function approve(extra: string): string {
  return feature(`r.writeHandler({
    name: "task:approve",
    schema: z.object({ id: z.string() }),
    handler: ${OK_HANDLER},
    ${extra}
  });`);
}

describe("extractWriteHandler", () => {
  itParses([
    [
      "inline form: name, schema, handler, options",
      feature(`r.writeHandler("task:create", ${INLINE_WRITE}, { access: { roles: ["admin"] } });`),
      { kind: "writeHandler", handlerName: "task:create", access: { roles: ["admin"] } },
    ],
    [
      "object form: defineWriteHandler shape",
      approve(
        'access: { openToAll: { reason: "test handler callable by any signed-in test user" } },',
      ),
      { kind: "writeHandler", handlerName: "task:approve", access: SIGNED_IN },
    ],
    [
      "object form: description + agent hints are extracted",
      approve(
        'description: "Approves a pending task.",\n    agent: { expose: true, risk: "high" },',
      ),
      {
        kind: "writeHandler",
        handlerName: "task:approve",
        description: "Approves a pending task.",
        agent: { expose: true, risk: "high" },
      },
    ],
    [
      "4-argument form: description + agent hints are read from the options object",
      feature(
        `r.writeHandler("task:create", ${INLINE_WRITE}, { description: "Creates a task.", agent: { risk: "mid" } });`,
      ),
      {
        kind: "writeHandler",
        handlerName: "task:create",
        description: "Creates a task.",
        agent: { risk: "mid" },
      },
    ],
    [
      "resolves a same-file identifier arg to its object-literal form",
      feature(
        "r.writeHandler(h);",
        `const h = {
  name: "task:archive",
  schema: z.object({ id: z.string() }),
  handler: ${OK_HANDLER},
};`,
      ),
      { kind: "writeHandler", handlerName: "task:archive" },
    ],
    [
      "keeps an unresolvable ref (import, factory call) as an opaque pattern",
      feature("r.writeHandler(eventCreateHandler);"),
      {
        kind: "writeHandler",
        handlerName: undefined,
        source: { raw: "r.writeHandler(eventCreateHandler)" },
      },
    ],
    [
      "object form: escapeHatch is extracted",
      feature(`r.writeHandler({
    name: "task:reindex",
    schema: z.object({}),
    handler: ${OK_HANDLER},
    access: { roles: ["Admin"] },
    escapeHatch: { reason: "bulk reindex writes via db.global()", grants: ["systemIdentity"] },
  });`),
      { kind: "writeHandler", handlerName: "task:reindex", escapeHatch: REINDEX },
    ],
    [
      "4-argument form: escapeHatch is read from the options object",
      feature(`r.writeHandler("task:reindex", z.object({}), async (event, ctx) => {
    return { isSuccess: true, data: {} };
  }, { access: { roles: ["Admin"] }, escapeHatch: { reason: "bulk reindex writes via db.global()", grants: ["systemIdentity"] } });`),
      { kind: "writeHandler", handlerName: "task:reindex", escapeHatch: REINDEX },
    ],
  ]);

  test("object form: an unknown agent.risk value is dropped, not passed through", () => {
    const result = parseSource(approve('agent: { expose: true, risk: "bogus" },'));
    expect(result.patterns[0]).toMatchObject({ kind: "writeHandler", agent: { expose: true } });
    expect(prop(result.patterns[0], "agent")["risk"]).toBeUndefined();
  });
});

describe("extractQueryHandler", () => {
  itParses([
    [
      "inline form returns kind=queryHandler",
      feature('r.queryHandler("task:list", z.object({}), async (q, ctx) => []);'),
      { kind: "queryHandler", handlerName: "task:list" },
    ],
    [
      "object form: description + agent hints are extracted",
      feature(`r.queryHandler({
    name: "task:list",
    schema: z.object({}),
    handler: async (q, ctx) => [],
    description: "Lists tasks.",
    agent: { risk: "low" },
  });`),
      {
        kind: "queryHandler",
        handlerName: "task:list",
        description: "Lists tasks.",
        agent: { risk: "low" },
      },
    ],
    [
      "object form: escapeHatch is extracted (query handlers may switch to SYSTEM via ctx.queryAs)",
      feature(`r.queryHandler({
    name: "task:audit-list",
    schema: z.object({}),
    handler: async (q, ctx) => [],
    access: { roles: ["Admin"] },
    escapeHatch: { reason: "reads across tenants via ctx.queryAs(SYSTEM, ...)", grants: ["systemIdentity"] },
  });`),
      {
        kind: "queryHandler",
        handlerName: "task:audit-list",
        escapeHatch: {
          reason: "reads across tenants via ctx.queryAs(SYSTEM, ...)",
          grants: ["systemIdentity"],
        },
      },
    ],
  ]);
});

describe("extractStreamHandler", () => {
  function chat(extra: string): string {
    return feature(`r.streamHandler({
    name: "chat:complete",
    schema: z.object({ prompt: z.string() }),
    handler: async function* (input, ctx) { yield "token"; },
    ${extra}
  });`);
  }

  itParses([
    [
      "inline form: name, schema, handler, options",
      feature(`r.streamHandler("chat:complete", z.object({ prompt: z.string() }), async function* (input, ctx) {
    yield "token";
  }, { access: { roles: ["User"] } });`),
      { kind: "streamHandler", handlerName: "chat:complete", access: { roles: ["User"] } },
    ],
    [
      "object form: name, schema, handler",
      chat(
        'access: { openToAll: { reason: "test handler callable by any signed-in test user" } },',
      ),
      { kind: "streamHandler", handlerName: "chat:complete", access: SIGNED_IN },
    ],
    [
      "keeps an unresolvable ref as an opaque pattern",
      feature("r.streamHandler(chatCompleteHandler);"),
      {
        kind: "streamHandler",
        handlerName: undefined,
        source: { raw: "r.streamHandler(chatCompleteHandler)" },
      },
    ],
    [
      "escapeHatch is kept on StreamHandlerPattern (StreamHandlerDef carries it)",
      chat('escapeHatch: { reason: "Kept for streamHandler.", grants: ["systemIdentity"] },'),
      { escapeHatch: { reason: "Kept for streamHandler.", grants: ["systemIdentity"] } },
    ],
  ]);

  test("description/agent are NOT part of StreamHandlerPattern's runtime shape", () => {
    const result = parseSource(
      chat('description: "Should be ignored for streamHandler.",\n    agent: { risk: "high" },'),
    );
    expect(result.patterns[0]).not.toHaveProperty("description");
    expect(result.patterns[0]).not.toHaveProperty("agent");
  });
});

describe("extractJob", () => {
  const CRON = '{ trigger: { cron: "0 3 * * *" } }';

  itParses([
    [
      "captures jobName, options and handler body",
      feature(`r.job("daily-cleanup", ${CRON}, async (ctx) => {});`),
      { kind: "job", jobName: "daily-cleanup" },
    ],
    [
      "captures the maintenance trigger as a literal option",
      feature('r.job("sweep", { trigger: { maintenance: true } }, async (ctx) => {});'),
      { kind: "job", jobName: "sweep", options: { trigger: { maintenance: true } } },
    ],
    [
      "object form captures name, handler and extra options",
      feature(`r.job({
    name: "daily-cleanup",
    trigger: { cron: "0 3 * * *" },
    handler: async (ctx) => {},
  });`),
      { kind: "job", jobName: "daily-cleanup", options: { trigger: { cron: "0 3 * * *" } } },
    ],
  ]);

  itRejects("job", [
    ["called with no arguments", feature("r.job();")],
    ["object form is missing the name property", feature("r.job({ handler: async () => {} });")],
    [
      "object form is missing the handler property",
      feature('r.job({ name: "daily-cleanup", trigger: { cron: "0 3 * * *" } });'),
    ],
    [
      "object form option value is not readable",
      feature('r.job({ name: "daily-cleanup", handler: async () => {}, onComplete: () => {} });'),
    ],
    [
      "object form handler is not an inline function",
      feature('r.job({ name: "daily-cleanup", handler: handlerRef });'),
    ],
    ["the job name is not a string literal", feature("r.job(NAME, {}, async () => {});")],
    ["the options argument is missing", feature('r.job("daily-cleanup");')],
    ["the handler argument is missing", feature(`r.job("daily-cleanup", ${CRON});`)],
    ["options is not a plain object", feature('r.job("daily-cleanup", () => {}, async () => {});')],
    [
      "the positional handler is not an inline function",
      feature(`r.job("daily-cleanup", ${CRON}, handlerRef);`),
    ],
  ]);
});

describe("extractHttpRoute", () => {
  function route(props: string, preamble = ""): string {
    return feature(`r.httpRoute({ ${props} });`, preamble);
  }
  const GET_FEED = 'method: "GET", path: "/feed.xml"';
  const HANDLER = "handler: async () => {}";

  itParses([
    [
      "captures method, path, anonymous, handler",
      route(`${GET_FEED}, anonymous: true, handler: async (c) => new Response("ok")`),
      { kind: "httpRoute", method: "GET", path: "/feed.xml", anonymous: true },
    ],
    [
      "a legacy httpRoute without anonymous still parses as anonymous: false",
      route(`${GET_FEED}, ${HANDLER}`),
      { kind: "httpRoute", anonymous: false },
    ],
  ]);

  itRejectsBecause("httpRoute", [
    [
      "anonymous is a non-literal expression (no silent rewrite to false)",
      route(`${GET_FEED}, anonymous: isPublic, ${HANDLER}`, "const isPublic = true;"),
      "anonymous must be a boolean literal",
    ],
  ]);

  itRejects("httpRoute", [
    ["the argument is not an inline object", feature('r.httpRoute("GET", "/feed.xml");')],
    ["method is missing", route(`path: "/feed.xml", ${HANDLER}`)],
    ["method is not a valid HTTP verb", route(`method: "FETCH", path: "/feed.xml", ${HANDLER}`)],
    ["path is missing", route(`method: "GET", ${HANDLER}`)],
    ["handler is missing", route(GET_FEED)],
    ["handler is not an inline function", route(`${GET_FEED}, handler: handlerRef`)],
  ]);
});

const EVENT = '"incidentOpened", z.object({ id: z.string() })';

describe("extractDefineEvent", () => {
  const OPENED_V2 = {
    kind: "defineEvent",
    eventName: "incidentOpened",
    version: 2,
  };

  function eventObject(migrations: string): string {
    return feature(`r.defineEvent({
    name: "incidentOpened",
    schema: z.object({ id: z.string() }),
    piiFields: "none",
    version: 2,
    migrations: ${migrations},
  });`);
  }

  itParses([
    [
      "captures eventName + version",
      feature(`r.defineEvent(${EVENT}, { piiFields: "none", version: 2 });`),
      OPENED_V2,
    ],
    [
      "accepts a shorthand piiFields stance",
      feature(`const piiFields = "none" as const;\n  r.defineEvent(${EVENT}, { piiFields });`),
      { kind: "defineEvent", eventName: "incidentOpened" },
    ],
  ]);

  // expect.anything() is rebuilt per case: Bun's toMatchObject writes into the matched object.
  const MIGRATED: ReadonlyArray<[string, string]> = [
    [
      "object form captures name, schema, version and migrations",
      eventObject('{ "1": (payload) => payload }'),
    ],
    [
      "positional-form migrations array captures the fromVersion→transform step",
      feature(`r.defineEvent(${EVENT}, {
    piiFields: "none",
    version: 2,
    migrations: [
      { fromVersion: 1, toVersion: 2, transform: (payload) => ({ ...payload, severity: "low" }) },
    ],
  });`),
    ],
    [
      "object-form migrations map captures the fromVersion→transform step",
      eventObject('{\n      "1": (payload) => ({ ...payload, severity: "low" }),\n    }'),
    ],
  ];

  test.each(MIGRATED)("%s", (_title, source) => {
    const result = parseSource(source);
    expect(result.errors).toEqual([]);
    expect(result.patterns[0]).toMatchObject({
      ...OPENED_V2,
      migrations: { "1": expect.anything() },
    });
  });

  test("skips malformed migration array entries instead of failing the whole extract", () => {
    const result = parseBody(`r.defineEvent(${EVENT}, {
    piiFields: "none",
    migrations: [
      "skip-me",
      { fromVersion: "bad", transform: (payload) => payload },
      { fromVersion: 1, transform: (payload) => ({ ...payload, ok: true }) },
    ],
  });`);
    expect(result.errors).toEqual([]);
    expect(result.patterns[0]).toMatchObject({
      kind: "defineEvent",
      migrations: { "1": expect.anything() },
    });
  });

  itRejectsBecause("defineEvent", [
    [
      "a non-literal options argument gets its own error",
      feature(`const opts = { piiFields: "none" as const };\n  r.defineEvent(${EVENT}, opts);`),
      "options must be an object literal",
    ],
    [
      "object form is missing the piiFields property",
      feature(`r.defineEvent({ name: "incidentOpened", schema: z.object({ id: z.string() }) });`),
      "piiFields",
    ],
    [
      "positional form is missing the piiFields option",
      feature(`r.defineEvent(${EVENT}, { version: 2 });`),
      "piiFields",
    ],
  ]);

  itRejects("defineEvent", [
    ["called with no arguments", feature("r.defineEvent();")],
    [
      "object form is missing the name property",
      feature("r.defineEvent({ schema: z.object({ id: z.string() }) });"),
    ],
    [
      "object form is missing the schema property",
      feature('r.defineEvent({ name: "incidentOpened" });'),
    ],
    ["the event name is not a string literal", feature("r.defineEvent(EVENT, z.object({}));")],
    ["the schema argument is missing", feature('r.defineEvent("incidentOpened");')],
  ]);
});

describe("extractNotification", () => {
  const BODIES = "recipient: () => ({}), data: () => ({})";
  const CREATE = 'trigger: { on: "incident:create" }';

  function notify(definition: string): string {
    return feature(`r.notification("incidentOpened", { ${definition} });`);
  }

  itParses([
    [
      "captures trigger + recipient + data bodies",
      notify(
        `${CREATE}, recipient: (event) => ({ tenant: event.tenantId }), data: (event) => ({})`,
      ),
      {
        kind: "notification",
        notificationName: "incidentOpened",
        trigger: { on: "incident:create" },
      },
    ],
    [
      "object form captures name + trigger/recipient/data",
      feature(`r.notification({
    name: "incidentOpened",
    trigger: { on: "incident:create" },
    recipient: (event) => ({ tenant: event.tenantId }),
    data: (event) => ({ id: event.id }),
  });`),
      { kind: "notification", notificationName: "incidentOpened" },
    ],
  ]);

  test("captures optional template bodies", () => {
    const templates =
      "templates: { email: (payload) => payload.subject, inApp: (payload) => payload.title }";
    const result = parseSource(notify(`${CREATE}, ${BODIES}, ${templates}`));
    expect(Object.keys(prop(result.patterns[0], "templates"))).toEqual(["email", "inApp"]);
  });

  itRejects("notification", [
    ["called with no arguments", feature("r.notification();")],
    [
      "object form is missing the name property",
      feature(`r.notification({ trigger: { on: "x" }, ${BODIES} });`),
    ],
    [
      "the notification name is not a string literal",
      feature(`r.notification(NAME, { trigger: { on: "x" }, ${BODIES} });`),
    ],
    ["the definition object is missing", feature('r.notification("incidentOpened");')],
    ["recipient/data are declared without a trigger", notify(BODIES)],
    ["trigger.on is not a string/ref", notify(`trigger: { on: 123 }, ${BODIES}`)],
    [
      "recipient is not an inline function",
      notify(`${CREATE}, recipient: recipientRef, data: () => ({})`),
    ],
    ["data is not an inline function", notify(`${CREATE}, recipient: () => ({}), data: dataRef`)],
  ]);
});

describe("extractProjection", () => {
  test("captures name, sourceEntity, applyBodies map", () => {
    const result = parseBody(`r.projection({
    name: "task-counter",
    source: "task",
    table: taskCounter,
    apply: {
      "task.created": async (event, tx) => {},
      "task.updated": async (event, tx) => {},
    },
  });`);
    expect(result.patterns[0]).toMatchObject({
      kind: "projection",
      name: "task-counter",
      sourceEntity: "task",
    });
    expect(Object.keys(prop(result.patterns[0], "applyBodies"))).toEqual([
      "task.created",
      "task.updated",
    ]);
  });
});

describe("extractMultiStreamProjection", () => {
  test("captures name + applyBodies + delivery", () => {
    const result = parseBody(`r.multiStreamProjection({
    name: "audit-log",
    apply: {
      "task.created": async (event, tx, ctx) => {},
    },
    delivery: "shared",
    irreversibleWithoutEntryHandler: "rebuildable-derived-data",
  });`);
    expect(result.errors).toEqual([]);
    expect(result.patterns[0]).toMatchObject({
      kind: "multiStreamProjection",
      name: "audit-log",
      delivery: "shared",
      irreversibleWithoutEntryHandler: "rebuildable-derived-data",
    });
    expect(renderFeatureFile({ featureName: "demo", patterns: result.patterns })).toContain(
      '  irreversibleWithoutEntryHandler: "rebuildable-derived-data",',
    );
  });

  function irreversible(value: string): string {
    return feature(
      `r.multiStreamProjection({
    name: "audit-log",
    apply: { "task.created": async (event, tx, ctx) => {} },
    irreversibleWithoutEntryHandler: ${value},
  });`,
      'const CASE = "rebuildable-derived-data";',
    );
  }
  const MUST_BE = "irreversibleWithoutEntryHandler must be one of";

  itRejectsBecause("multiStreamProjection", [
    ["irreversibleWithoutEntryHandler with unknown case", irreversible(`"not-a-case"`), MUST_BE],
    ["irreversibleWithoutEntryHandler with constant reference", irreversible("CASE"), MUST_BE],
  ]);
});

describe("extractScreen / extractExtendsRegistrar", () => {
  test("captures static layout and reports closure props as opaque", () => {
    const result = parseBody(`r.screen({
    id: "task-list",
    type: "entityList",
    entity: "task",
    columns: ["title", "status"],
    rowActions: [
      {
        id: "edit",
        label: "Edit",
        handler: "task:update",
        visible: (row) => row.status !== "done",
      },
    ],
  });`);
    expect(result.patterns[0]).toMatchObject({ kind: "screen" });
    expect(Object.keys(prop(result.patterns[0], "opaqueProps"))).toContain("rowActions.0.visible");
  });

  itParses([
    [
      "captures extension name + opaque def body",
      feature('r.extendsRegistrar("audit", { hooks: { postSave: () => {} } });'),
      { kind: "extendsRegistrar", extensionName: "audit" },
    ],
  ]);
});

// Mirrors the real-world idioms from show-pony/src/features/show-pony/feature.ts, inline so
// the test doesn't depend on the show-pony checkout being present in this repo's CI.
describe("show-pony-shaped feature", () => {
  const result = parseSource(`
import { defineFeature } from "@cosmicdrift/kumiko-framework/engine";
import { eventCreateHandler } from "./handlers/event-create.write";
import { createInviteBrandingQuery } from "./handlers/invite-branding.query";
import { registerShowPonyScreens } from "./register/screens";

const someFeature = { name: "mail-foundation" };
const eventEntity = createEntity({ name: "event", fields: {} });

defineFeature("showpony", (r) => {
  r.requires(someFeature.name, "config");
  r.entity(eventEntity);
  r.writeHandler(eventCreateHandler);
  r.queryHandler(createInviteBrandingQuery());
  registerShowPonyScreens(r);
});
`);

  test("requires()'s computed name and entity's imported const resolve via the raw-ref sentinel", () => {
    expect(result.patterns[0]).toMatchObject({
      kind: "requires",
      featureNames: [{ __raw: "someFeature.name" }, "config"],
    });
    expect(result.patterns[1]).toMatchObject({
      kind: "entity",
      entityName: "event",
      definition: { __raw: "eventEntity" },
    });
  });

  test("writeHandler/queryHandler(handlerRef) resolve as opaque patterns", () => {
    expect(result.patterns).toMatchObject([
      { kind: "requires" },
      { kind: "entity" },
      { kind: "writeHandler", handlerName: undefined },
      { kind: "queryHandler", handlerName: undefined },
    ]);
    expect(result.errors).toEqual([]);
  });

  test("an imported registrar-wrapper stays invisible when its file can't be resolved", () => {
    // In-memory project: "./register/screens" isn't a real file, so the wrapper is skipped like
    // any other unresolvable call. On-disk resolution is covered by the fixture tests below.
    expect(result.patterns.some((p) => p.kind === "screen" || p.kind === "nav")).toBe(false);
  });
});

describe("cross-file registrar-wrapper resolution against a real filesystem Project", () => {
  const fixture = resolve(__dirname, "fixtures/cross-file-registrar/feature.ts");
  const result = parseFeatureFile(fixture);

  test("resolves the imported wrapper and recognises the nav pattern it registers", () => {
    expect(result.errors).toEqual([]);
    expect(result.patterns.map((p) => p.kind)).toEqual(["requires", "nav"]);
  });

  test("the resolved pattern's source points at the imported file, not the entry file", () => {
    const navPattern = result.patterns.find((p) => p.kind === "nav");
    expect(navPattern?.source.file).toBe(
      resolve(__dirname, "fixtures/cross-file-registrar/screens.ts"),
    );
    expect(navPattern?.source.file).not.toBe(fixture);
  });
});

describe("r.entity(importedEntity) reads the entity name from the imported file", () => {
  const result = parseFeatureFile(resolve(__dirname, "fixtures/cross-file-entity-name/feature.ts"));

  test("entityName comes from the createEntity declaration in the other file", () => {
    expect(result.errors).toEqual([]);
    expect(result.patterns.find((p) => p.kind === "entity")).toMatchObject({
      kind: "entity",
      entityName: "task",
      definition: { __raw: "taskEntity" },
    });
  });
});

// `r.applyExtension({ name: EXT_TENANT_DATA, ... })` is the dominant style across the
// framework's own bundled-features and previously ParseErrored on every such call.
describe("cross-file imported-constant name resolution against a real filesystem Project", () => {
  const result = parseFeatureFile(resolve(__dirname, "fixtures/cross-file-name-const/feature.ts"));

  test("resolves the identifier to the imported const's string value", () => {
    expect(result.errors).toEqual([]);
    expect(result.patterns).toMatchObject([{ kind: "extendsRegistrar", extensionName: "audit" }]);
  });
});

describe("cross-file pattern order does not depend on the checkout location", () => {
  function kindsFor(root: string): string[] {
    const project = memoryProject();
    project.createSourceFile(
      `${root}/lib/wrap.ts`,
      'export function registerFooScreens(r: any) { r.nav({ id: "foo", label: "Foo" }); }',
    );
    const entry = project.createSourceFile(
      `${root}/app/feature.ts`,
      `import { registerFooScreens } from "../lib/wrap";
defineFeature("f", (r) => {
  r.requires("config");
  registerFooScreens(r);
});`,
    );
    const result = parseSourceFile(entry);
    expect(result.errors).toEqual([]);
    return result.patterns.map((p) => p.kind);
  }

  test("two checkout roots yield the same order", () => {
    const first = kindsFor("/zz-checkout-a");
    const second = kindsFor("/Aa Checkout.b/nested");
    expect(first).toEqual(["nav", "requires"]);
    expect(second).toEqual(first);
  });
});
