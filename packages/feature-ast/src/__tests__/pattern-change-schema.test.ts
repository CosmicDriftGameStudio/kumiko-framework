// Runtime-validator tests for parsePatternChanges.
// The round-trip guard is the load-bearing test: every FeaturePattern the
// real-feature/recipe corpus produces must survive an add-change parse
// byte-for-byte, or the schema has drifted from patterns.ts.

import { describe, expect, test } from "bun:test";
import { resolve } from "node:path";
import { Project } from "ts-morph";
import type * as z from "zod";
import { parseFeatureFile } from "../parse.ts";
import { applyChanges, type PatternId } from "../patch.ts";
import { parsePatternChanges } from "../pattern-change-schema.ts";
import { PATTERN_ID_SCHEMAS_BY_KIND, patternIdSchema } from "../pattern-id-schema.ts";
import { PATTERN_SCHEMAS_BY_KIND, patternSchema } from "../pattern-schema.ts";
import type { FeaturePattern, FeaturePatternKind } from "../patterns.ts";
import { featureSource, findPattern, parseSource, sourceFile } from "./source-fixtures.ts";

// Compile-time guard (AC5): every pattern/patternId schema's z.output must
// have exactly the same keys as, and be assignable to, the domain type it
// stands for. `keyof` ignores readonly, so readonly fields on FeaturePattern
// are not an obstacle here; only tsc checks this (bun strips types at
// runtime). A mapped type computes its value per key independently; a plain
// value-level assignment to `Record<Kind, true>` then forces tsc to report
// the exact offending kind if any value there is `false` (wrapping this in a
// generic `Expect<T extends true>` check instead loses per-key narrowing and
// only ever reports "boolean is not assignable to true" with no key name).
type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;

type PatternSchemaKeysMatch = {
  [K in FeaturePatternKind]: Equal<
    keyof z.output<(typeof PATTERN_SCHEMAS_BY_KIND)[K]>,
    keyof Extract<FeaturePattern, { kind: K }>
  >;
};
type PatternSchemaAssignable = {
  [K in FeaturePatternKind]: z.output<(typeof PATTERN_SCHEMAS_BY_KIND)[K]> extends Extract<
    FeaturePattern,
    { kind: K }
  >
    ? true
    : false;
};
export const _patternSchemaKeysMatch: Record<FeaturePatternKind, true> =
  null as unknown as PatternSchemaKeysMatch;
export const _patternSchemaAssignable: Record<FeaturePatternKind, true> =
  null as unknown as PatternSchemaAssignable;

type PatternIdSchemaKeysMatch = {
  [K in PatternId["kind"]]: Equal<
    keyof z.output<(typeof PATTERN_ID_SCHEMAS_BY_KIND)[K]>,
    keyof Extract<PatternId, { kind: K }>
  >;
};
type PatternIdSchemaAssignable = {
  [K in PatternId["kind"]]: z.output<(typeof PATTERN_ID_SCHEMAS_BY_KIND)[K]> extends Extract<
    PatternId,
    { kind: K }
  >
    ? true
    : false;
};
export const _patternIdSchemaKeysMatch: Record<PatternId["kind"], true> =
  null as unknown as PatternIdSchemaKeysMatch;
export const _patternIdSchemaAssignable: Record<PatternId["kind"], true> =
  null as unknown as PatternIdSchemaAssignable;

const REPO_ROOT = resolve(__dirname, "../../../..");

const REAL_FEATURE_PATHS: readonly string[] = [
  "packages/bundled-features/src/tenant/feature.ts",
  "packages/bundled-features/src/audit/feature.ts",
  "packages/bundled-features/src/sessions/feature.ts",
  "packages/bundled-features/src/auth-email-password/feature.ts",
];

function collectRecipeFeaturePaths(): readonly string[] {
  const project = new Project({ skipAddingFilesFromTsConfig: true });
  return project
    .addSourceFilesAtPaths(resolve(REPO_ROOT, "samples/recipes/**/src/feature.ts"))
    .map((sf) => sf.getFilePath());
}

function accepted(input: unknown) {
  const result = parsePatternChanges(input);
  if (!result.ok) {
    throw new Error(`rejected: ${JSON.stringify(result.issues)}\ninput: ${JSON.stringify(input)}`);
  }
  return result.changes;
}

function rejected(input: unknown) {
  const result = parsePatternChanges(input);
  expect(result.ok).toBe(false);
  if (result.ok) throw new Error("expected an error result");
  return result.issues;
}

describe("parsePatternChanges — round-trip guard against real features", () => {
  const relativePaths = [...REAL_FEATURE_PATHS, ...collectRecipeFeaturePaths()].map((path) =>
    resolve(REPO_ROOT, path).replace(`${REPO_ROOT}/`, ""),
  );

  test.each(relativePaths)("every parsed pattern in %s round-trips", (path) => {
    for (const pattern of parseFeatureFile(resolve(REPO_ROOT, path)).patterns) {
      const changes = [{ op: "add", pattern }];
      expect<unknown>(accepted(changes)).toEqual(changes);
    }
  });
});

const BODIES = { schemaSource: "z.object({})", handlerBody: "async () => {}" };
const WRITE_X = { kind: "writeHandler", handlerName: "x", ...BODIES };
const ID_X = { kind: "writeHandler", handlerName: "x" };
const DELETE_ID = { kind: "writeHandler", handlerName: "customer:delete" };
const TENANT_ADMIN = { roles: ["TenantAdmin"] };

function add(pattern: object) {
  return { op: "add", pattern };
}

function update(changes: { set?: object; unset?: string[] }, id: object = ID_X) {
  return { op: "update", id, ...changes };
}

describe("parsePatternChanges — exact issue list", () => {
  const CASES: ReadonlyArray<[string, unknown, object[]]> = [
    [
      "non-array input is rejected with path 'changes'",
      { not: "an array" },
      [{ path: "changes", message: "must be an array" }],
    ],
    [
      "a stray `definition.access` on a kind without top-level access is a plain unexpected key",
      [
        add({
          kind: "hook",
          hookType: "postSave",
          target: "customer:create",
          fnBody: "async () => {}",
          definition: { access: TENANT_ADMIN },
        }),
      ],
      [{ path: "changes[0].pattern.definition", message: "unexpected key" }],
    ],
  ];

  test.each(CASES)("%s", (_title, input, issues) => {
    expect<unknown>(rejected(input)).toEqual(issues);
  });
});

describe("parsePatternChanges — rejected at an exact path", () => {
  const CASES: ReadonlyArray<[string, object, Array<{ path: string; message?: string }>]> = [
    [
      "nested access under a stray `definition` key names the contract path",
      {
        op: "replace",
        id: DELETE_ID,
        pattern: { ...DELETE_ID, ...BODIES, definition: { access: TENANT_ADMIN } },
      },
      [
        {
          path: "changes[0].pattern.definition.access",
          message: "unexpected key; access belongs at top level of the pattern",
        },
      ],
    ],
    [
      "F11-form partial replace (access only, no schema/handler body) fails at both paths",
      { op: "replace", id: DELETE_ID, pattern: { ...DELETE_ID, access: TENANT_ADMIN } },
      [{ path: "changes[0].pattern.schemaSource" }, { path: "changes[0].pattern.handlerBody" }],
    ],
    [
      "a whitespace-only openToAll reason",
      add({ ...WRITE_X, access: { openToAll: { reason: "  " } } }),
      [{ path: "changes[0].pattern.access.openToAll.reason" }],
    ],
    [
      "an unknown entity field type",
      add({
        kind: "entity",
        entityName: "invoice",
        definition: { fields: { payload: { type: "json" } } },
      }),
      [{ path: "changes[0].pattern.definition.fields.payload.type" }],
    ],
    [
      "an opaque handler reference with a set header key (header would be silently dropped)",
      add({ kind: "writeHandler", source: "someRef", access: { roles: ["Admin"] } }),
      [{ path: "changes[0].pattern.access" }],
    ],
    [
      "id.kind / pattern.kind mismatch",
      {
        op: "replace",
        id: { kind: "metric", shortName: "created_total" },
        pattern: { kind: "secret", shortName: "created_total", options: {} },
      },
      [{ path: "changes[0].pattern.kind" }],
    ],
    [
      "update: set.handlerBody / set.schemaSource are not header fields",
      update({ set: BODIES }),
      [{ path: "changes[0].set.handlerBody" }, { path: "changes[0].set.schemaSource" }],
    ],
    [
      "update: id.kind not writeHandler/queryHandler/streamHandler",
      update({ set: { access: {} } }, { kind: "entity", entityName: "item" }),
      [{ path: "changes[0].id.kind" }],
    ],
    [
      "update: overlap between set and unset",
      update({ set: { description: "new" }, unset: ["description"] }),
      [{ path: "changes[0].unset[0]", message: "key is also in set" }],
    ],
    ["update: empty set and unset", update({}), [{ path: "changes[0].set" }]],
    [
      'update: unset ["access"], access is required',
      update({ unset: ["access"] }),
      [{ path: "changes[0].unset[0]", message: "access is required and cannot be unset" }],
    ],
    [
      "update: streamHandler has no description header field",
      update({ set: { description: "not allowed" } }, { kind: "streamHandler", handlerName: "x" }),
      [{ path: "changes[0].set.description" }],
    ],
    [
      "add: a whitespace-only escapeHatch reason",
      add({ ...WRITE_X, escapeHatch: { reason: "   ", grants: ["systemIdentity"] } }),
      [{ path: "changes[0].pattern.escapeHatch.reason" }],
    ],
    [
      "replace: a whitespace-only escapeHatch reason",
      {
        op: "replace",
        id: ID_X,
        pattern: { ...WRITE_X, escapeHatch: { reason: "\t", grants: ["systemIdentity"] } },
      },
      [{ path: "changes[0].pattern.escapeHatch.reason" }],
    ],
  ];

  test.each(CASES)("%s", (_title, change, expected) => {
    const issues = rejected([change]);
    for (const issue of expected) {
      expect(issues).toContainEqual(expect.objectContaining(issue));
    }
  });
});

// The issue may sit below the prefix: zod 4.4 reports a failed union at `access`,
// zod >=4.6 the stray key below it.
describe("parsePatternChanges — rejected somewhere under a path", () => {
  const CASES: ReadonlyArray<[string, object, string]> = [
    [
      "access.roles of the wrong type",
      add({ ...WRITE_X, access: { roles: "Admin" } }),
      "changes[0].pattern.access",
    ],
    [
      "an extra key in access",
      add({ ...WRITE_X, access: { roles: ["Admin"], extra: true } }),
      "changes[0].pattern.access",
    ],
    [
      "update: an invalid access value",
      update({ set: { access: { roles: "Admin" } } }),
      "changes[0].set.access",
    ],
    // update.set stays as strict as the extractor's structured output: a
    // Designer/AI-authored value must be a literal, never a raw reference or
    // a header shape that only ever comes from parsed source.
    [
      "update: set.access as a raw sentinel",
      update({ set: { access: { __raw: "ADMIN" } } }),
      "changes[0].set.access",
    ],
    [
      "update: set.rateLimit as a disabled shape",
      update({ set: { rateLimit: { disabled: true, reason: "x" } } }),
      "changes[0].set.rateLimit",
    ],
    [
      "update: a whitespace-only escapeHatch reason",
      update({ set: { escapeHatch: { reason: "  ", grants: ["systemIdentity"] } } }),
      "changes[0].set.escapeHatch",
    ],
  ];

  test.each(CASES)("%s", (_title, change, prefix) => {
    expect(rejected([change]).some((issue) => issue.path.startsWith(prefix))).toBe(true);
  });
});

describe("parsePatternChanges — rejected", () => {
  const WRITE = { kind: "writeHandler", handlerName: "task:create", ...BODIES };
  const CASES: ReadonlyArray<[string, object]> = [
    ["unknown op", { op: "upsert", pattern: { kind: "systemScope" } }],
    ["uiHints without a non-empty source.raw", add({ kind: "uiHints", source: "" })],
    [
      "unknown pattern without a non-empty source.raw",
      add({ kind: "unknown", methodName: "r.somethingNew", source: "" }),
    ],
    ["a raw sentinel with an extra key", add({ ...WRITE, access: { __raw: "X", extra: 1 } })],
    ["a rateLimit disabled shape without reason", add({ ...WRITE, rateLimit: { disabled: true } })],
    [
      "a rateLimit disabled shape with an empty reason",
      add({ ...WRITE, rateLimit: { disabled: true, reason: "  " } }),
    ],
  ];

  test.each(CASES)("%s", (_title, change) => {
    rejected([change]);
  });
});

describe("parsePatternChanges — accepted", () => {
  test("secretNamespace add and remove changes are accepted", () => {
    const changes = accepted([
      add({
        kind: "secretNamespace",
        shortName: "webhook-auth",
        options: { label: { en: "x" }, scope: "tenant" },
      }),
      { op: "remove", id: { kind: "secretNamespace", shortName: "webhook-auth" } },
    ]);
    expect(changes.map((c) => c.op)).toEqual(["add", "remove"]);
  });

  test("a multiStreamProjection keeps irreversibleWithoutEntryHandler", () => {
    const body = `  r.multiStreamProjection({
    name: "audit-log",
    apply: { "task.created": async () => {} },
    irreversibleWithoutEntryHandler: "rebuildable-derived-data",
  });`;
    const [pattern] = parseSource(featureSource(body)).patterns;
    expect(pattern).toMatchObject({ irreversibleWithoutEntryHandler: "rebuildable-derived-data" });
    const changes = [{ op: "add", pattern }];
    expect<unknown>(accepted(changes)).toEqual(changes);
  });

  test("rationale is accepted on the wire and dropped from the parsed output", () => {
    const changes = accepted([
      { op: "add", rationale: "operator asked for this", pattern: { kind: "systemScope" } },
    ]);
    expect<unknown>(changes[0]).toEqual({
      op: "add",
      pattern: { kind: "systemScope", source: expect.any(Object) },
    });
    expect(changes[0]).not.toHaveProperty("rationale");
  });
});

describe("parsePatternChanges — extractEntity uses the same field-type catalogue", () => {
  function entityError(fieldType: string, preamble = "") {
    const body = `  r.entity({ name: "invoice", fields: { payload: { type: ${fieldType} } } });`;
    const result = parseSource(featureSource(body, { name: "billing", preamble }));
    const error = result.errors.find((e) => e.methodName === "entity");
    return { result, error };
  }

  test("unknown field type produces a ParseError with the expected message", () => {
    const { error } = entityError('"json"');
    expect(error).toBeDefined();
    expect(error?.reason).toContain('definition.fields.payload.type: unknown field type "json"');
  });

  test("a real field type (jsonb) does not error", () => {
    expect(entityError('"jsonb"').error).toBeUndefined();
  });

  test("an unresolvable identifier field-type sentinel still extracts the entity", () => {
    const { result, error } = entityError(
      "SOME_TYPE",
      'import { SOME_TYPE } from "./somewhere";\n',
    );
    expect(error).toBeUndefined();
    expect(findPattern(result.patterns, "entity").entityName).toBe("invoice");
  });
});

describe("parsePatternChanges — applyChanges integration for opaque bodies", () => {
  const SCHEMA = "z.object({ title: z.string() })";
  const HANDLER = "async (event, ctx) => { return { ok: true }; }";
  const ID_SCHEMA = "z.object({ id: z.string() })";
  const CASES: ReadonlyArray<[string, string, object, unknown, unknown, string]> = [
    ["string-form", "task:create", { roles: ["Admin"] }, SCHEMA, HANDLER, SCHEMA],
    [
      "{raw} object-form",
      "task:archive",
      { openToAll: { reason: "internal tool" } },
      { raw: ID_SCHEMA },
      { raw: HANDLER },
      ID_SCHEMA,
    ],
  ];

  test.each(CASES)(
    "%s bodies re-parse with identical handlerName/access/raw text",
    (_form, handlerName, access, schemaSource, handlerBody, schemaText) => {
      const changes = accepted([
        add({ kind: "writeHandler", handlerName, access, schemaSource, handlerBody }),
      ]);
      const sf = sourceFile(featureSource("", { name: "inventory" }));
      applyChanges(sf, changes);

      const handler = findPattern(parseSource(sf.getFullText()).patterns, "writeHandler");
      expect(handler.handlerName).toBe(handlerName);
      expect<unknown>(handler.access).toEqual(access);
      expect(handler.schemaSource?.raw).toBe(schemaText);
      expect(handler.handlerBody?.raw).toBe(HANDLER);
    },
  );
});

describe('parsePatternChanges — op: "update"', () => {
  test("F11-form: set access only, no schema/handler body", () => {
    const changes = [update({ set: { access: TENANT_ADMIN } })];
    expect<unknown>(accepted(changes)).toEqual(changes);
  });

  test("end-to-end: parsePatternChanges → applyChanges → re-parse", () => {
    const id = { kind: "writeHandler", handlerName: "item:create" };
    const changes = accepted([update({ set: { access: TENANT_ADMIN } }, id)]);
    const sf = sourceFile(
      featureSource(
        `  r.writeHandler({
    name: "item:create",
    schema: z.object({}),
    handler: async () => {},
    access: { openToAll: { reason: "test" } },
  });`,
        { name: "inventory" },
      ),
    );
    applyChanges(sf, changes);

    const reparsed = parseSource(sf.getFullText());
    expect(reparsed.errors).toEqual([]);
    expect(findPattern(reparsed.patterns, "writeHandler")).toMatchObject({ access: TENANT_ADMIN });
  });
});

describe("round-trip guard: handler headers authored as references", () => {
  const SOURCE = featureSource(
    `  r.writeHandler({
    name: "x",
    schema: z.object({}),
    handler: async () => {},
    access: ADMIN,
    rateLimit: { disabled: true, reason: "x" },
  });

  r.queryHandler({
    name: "y",
    schema: z.object({}),
    handler: async () => ({}),
    access: { roles: [ROLE_X] },
    escapeHatch: { reason: REASON },
  });

  r.streamHandler({
    name: "z",
    schema: z.object({}),
    handler: async function* () { yield "token"; },
    access: LOCAL,
    escapeHatch: { reason: "r", grants: ["systemIdentity"] },
  });

  r.hook({ type: "postSave", target: "z", handler: async (event, ctx) => {}, escapeHatch: { reason: REASON } });`,
    {
      preamble: `import { z } from "zod";
import { ADMIN } from "./access-consts";
import { ROLE_X } from "./roles";
import { REASON } from "./reasons";

const LOCAL = { roles: ["Admin"] };
`,
    },
  );

  test("every handler pattern round-trips through parsePatternChanges", () => {
    const result = parseSource(SOURCE);
    expect(result.errors).toEqual([]);
    const handlers = result.patterns.filter(
      (p) =>
        p.kind === "writeHandler" ||
        p.kind === "queryHandler" ||
        p.kind === "streamHandler" ||
        p.kind === "hook",
    );
    expect(handlers).toHaveLength(4);
    for (const pattern of handlers) {
      const changes = [{ op: "add", pattern }];
      expect<unknown>(accepted(changes)).toEqual(changes);
    }
  });

  test("an opaque handler pattern (top-level spread) round-trips", () => {
    const result = parseSource(
      featureSource(
        `  r.writeHandler({
    ...BASE,
    name: "x",
    schema: z.object({}),
    handler: async () => {},
    access: { roles: ["Admin"] },
  });`,
        { preamble: 'import { z } from "zod";\n\nconst BASE = { description: "shared" };\n' },
      ),
    );
    expect(result.errors).toEqual([]);
    const pattern = findPattern(result.patterns, "writeHandler");
    expect(pattern.handlerName).toBeUndefined();
    const changes = [{ op: "add", pattern }];
    expect<unknown>(accepted(changes)).toEqual(changes);
  });
});

describe("discriminatedUnion members mirror the per-kind schema records", () => {
  function unionKinds(union: { options: readonly z.ZodObject<z.ZodRawShape>[] }): string[] {
    return union.options.map((option) => String((option.shape["kind"] as z.ZodLiteral).value));
  }

  test("patternSchema carries a member for every PATTERN_SCHEMAS_BY_KIND key and nothing else", () => {
    expect(unionKinds(patternSchema).sort()).toEqual(Object.keys(PATTERN_SCHEMAS_BY_KIND).sort());
  });

  test("patternIdSchema carries a member for every PATTERN_ID_SCHEMAS_BY_KIND key and nothing else", () => {
    expect(unionKinds(patternIdSchema).sort()).toEqual(
      Object.keys(PATTERN_ID_SCHEMAS_BY_KIND).sort(),
    );
  });
});
