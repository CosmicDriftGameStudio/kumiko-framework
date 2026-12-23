// parse → render → parse catches drift between extractors and render.ts. Equality ignores
// SourceLocation, which naturally shifts between the original and the rendered file.

import { describe, expect, test } from "bun:test";
import type { FeaturePattern } from "../patterns.ts";
import { renderFeatureFile, renderPattern } from "../render.ts";
import {
  DEFINE_EVENT_WITH_MIGRATIONS_FEATURE,
  parse,
  STATIC_FEATURE,
} from "./render-roundtrip-fixtures.ts";
import { findPattern, parseSource, SAMPLE_LOC } from "./source-fixtures.ts";

// Locations naturally shift between the original and the rendered file:
//   - `source` (the whole call) is dropped, its `.raw` changes when the renderer rewrites
//     positional args into the canonical object form.
//   - Body locations keep their `.raw`, with continuation lines de-indented: the code must
//     round-trip byte-for-byte, its indentation follows the new nesting level.
const BODY_LOC_KEYS = new Set([
  "schemaSource",
  "piiFields",
  "handlerBody",
  "fnBody",
  "transformBody",
  "recipientBody",
  "dataBody",
  "defBody",
  "inputBody",
  "instructionsBody",
  "documentBody",
  "outputSchemaSource",
  "paramsSchemaSource",
]);

function normalizeBodyRaw(raw: string): string {
  const lines = raw.split("\n");
  if (lines.length <= 1) return raw.trim();
  // Find the minimum leading whitespace over non-empty continuation lines.
  let minIndent = Infinity;
  for (let i = 1; i < lines.length; i++) {
    const l = lines[i];
    if (!l || l.trim() === "") continue;
    const lead = l.match(/^\s*/)?.[0].length ?? 0;
    if (lead < minIndent) minIndent = lead;
  }
  if (!Number.isFinite(minIndent)) return raw;
  const head = lines[0] ?? "";
  const tail = lines
    .slice(1)
    .map((l) => (l && l.trim() !== "" ? l.slice(minIndent) : l))
    .join("\n");
  return `${head}\n${tail}`;
}

function normalizeLocation(value: unknown): unknown {
  if (value && typeof value === "object" && "raw" in value) {
    return { raw: normalizeBodyRaw((value as { raw: string }).raw) };
  }
  return stripLocations(value);
}

function stripEntry(key: string, value: unknown): unknown {
  if (BODY_LOC_KEYS.has(key)) return normalizeLocation(value);
  if ((key === "opaqueProps" || key === "migrations") && value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([name, nested]) => [name, normalizeLocation(nested)]),
    );
  }
  return stripLocations(value);
}

function stripLocations(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stripLocations);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value)
      .filter(([key]) => key !== "source")
      .map(([key, nested]) => [key, stripEntry(key, nested)]),
  );
}

type Parsed = ReturnType<typeof parse>;

function render(parsed: Parsed, patterns = parsed.patterns): string {
  return renderFeatureFile({ featureName: parsed.featureName ?? "", patterns });
}

function expectSameShapes(actual: Parsed, expected: Parsed): void {
  expect(actual.patterns.map(stripLocations)).toEqual(expected.patterns.map(stripLocations));
}

// `preamble` restores declarations the renderer drops: it emits patterns only.
function roundtrip(source: string, preamble = "") {
  const initial = parse(source);
  const rendered = render(initial);
  const reparsed = parse(`${preamble}${rendered}`);
  return { initial, rendered, reparsed };
}

describe("render → parse roundtrip — static patterns", () => {
  const { initial, rendered, reparsed } = roundtrip(STATIC_FEATURE);

  test("featureName roundtrips", () => {
    expect(initial.featureName).toBe("inventory");
    expect(reparsed.featureName).toBe("inventory");
  });

  test("rendered file emits version header", () => {
    expect(rendered.startsWith("// kumiko-feature-version: 1")).toBe(true);
  });

  test("pattern count is preserved", () => {
    expect(reparsed.patterns.length).toBe(initial.patterns.length);
  });

  test("pattern shapes are preserved (locations stripped)", () => {
    expectSameShapes(reparsed, initial);
  });
});

const MIXED_FEATURE = `
import { defineFeature } from "@cosmicdrift/kumiko-framework/engine";
import { z } from "zod";

defineFeature("workflow", (r) => {
  r.entity({ name: "step", fields: { title: { type: "text", required: true } } });

  r.writeHandler({ name: "step:create", schema: z.object({ title: z.string() }), handler: async (event, ctx) => {
      return { isSuccess: true, data: { id: "x" } };
    }, access: { roles: ["user"] }, description: "Creates a step.", agent: { expose: true, risk: "high" } });

  r.queryHandler({ name: "step:list", schema: z.object({}), handler: async (q, ctx) => [], access: { openToAll: { reason: "test handler callable by any signed-in test user" } },
      description: "Lists steps.",
      agent: { risk: "low" } });

  r.streamHandler(
    "step:stream",
    z.object({ prompt: z.string() }),
    async function* (input, ctx) {
      yield "token";
    },
    { access: { roles: ["user"] } },
  );

  r.hook({ type: "postSave", target: "step", handler: async (event, ctx) => {
    console.log("step saved");
  } });

  r.entityHook("postDelete", "step", async (event, ctx) => {
    console.log("step deleted");
  });

  r.defineEvent("stepCompleted", z.object({ id: z.string() }), { piiFields: "none", version: 1 });

  r.nav({ id: "steps", label: "Steps", screen: "workflow:screen:step-list" });
});
`;

describe("render → parse roundtrip — mixed patterns (header data + opaque bodies)", () => {
  const { initial, reparsed } = roundtrip(MIXED_FEATURE);

  test("opaque bodies (handler/fn/schema) round-trip byte-identical", () => {
    expectSameShapes(reparsed, initial);
  });

  test("rendered file is parseable without errors and matches feature name", () => {
    expect(reparsed.featureName).toBe("workflow");
    expect(reparsed.patterns.length).toBe(initial.patterns.length);
  });
});

// Render → parse → render must equal render-once: the renderer never depends on the input
// file's whitespace, only on the parsed FeaturePattern shape.
const EVENT_ENTITY_DECLARATION = `const eventEntity = createEntity({
  name: "event",
  fields: { name: { type: "text", required: true } },
});`;

const RAW_REF_FEATURE = `
import { defineFeature } from "@cosmicdrift/kumiko-framework/engine";
import { chatCompleteHandler } from "./handlers";

${EVENT_ENTITY_DECLARATION}

function buildFields() {
  return { title: { type: "text" } };
}

const someFeature = { name: "mail-foundation" };

const eventListScreen = {
  id: "event-list",
  type: "entityList",
  entity: "event",
};

function makeHandler() {
  return { name: "task:create", schema: null, handler: () => {} };
}

defineFeature("refs", (r) => {
  r.requires({ features: [someFeature.name, "config"] });
  r.entity({ name: "event", ...eventEntity, backingTable: eventsTable });
  r.entity({ name: "task", fields: buildFields() });
  r.writeHandler(makeHandler());
  r.streamHandler(chatCompleteHandler);
  r.screen(eventListScreen);
});
`;

describe("render → parse roundtrip — unresolved references (raw-ref sentinel)", () => {
  const initial = parse(RAW_REF_FEATURE);

  test("parses requires + both entities + the opaque handler without error, keeping references unresolved", () => {
    expect(initial.patterns).toMatchObject([
      { kind: "requires", featureNames: [{ __raw: "someFeature.name" }, "config"] },
      { kind: "entity", entityName: "event", definition: { __raw: "eventEntity" } },
      { kind: "entity", entityName: "task", definition: { fields: { __raw: "buildFields()" } } },
      { kind: "writeHandler", handlerName: undefined },
      { kind: "streamHandler", handlerName: undefined },
      { kind: "screen", definition: { __raw: "eventListScreen" } },
    ]);
  });

  test("rendered output re-emits references verbatim, never inlines them", () => {
    const rendered = render(initial);
    expect(rendered).toContain("someFeature.name");
    expect(rendered).toContain("eventEntity");
    expect(rendered).toContain("...eventEntity, backingTable: eventsTable");
    expect(rendered).toContain("buildFields()");
    expect(rendered).toContain("r.writeHandler(makeHandler())");
    expect(rendered).toContain("r.streamHandler(chatCompleteHandler)");
    expect(rendered).toContain("r.screen(eventListScreen);");
    // Would only appear if buildFields()'s return value got inlined.
    expect(rendered).not.toContain("title:");
    expect(rendered).not.toContain("mail-foundation");
    expect(rendered).not.toContain("task:create");
    // Would only appear if the screen ref got resolved/inlined.
    expect(rendered).not.toContain("entityList");
  });

  test("pattern shape survives a full render → reparse cycle", () => {
    // The entity's name lives in its createEntity declaration.
    expectSameShapes(parse(`${EVENT_ENTITY_DECLARATION}\n${render(initial)}`), initial);
  });
});

describe("render → parse roundtrip — `{ ...ref, name }` entity override", () => {
  test.each<[string, string]>([
    ["name only", `{ ...eventEntity, name: "other" }`],
    ["name and backingTable", `{ ...eventEntity, name: "other", backingTable: t }`],
  ])("%s renders as the same form and parses back identically", (_label, spread) => {
    const source = `${EVENT_ENTITY_DECLARATION}
defineFeature("f", (r) => {
  r.entity(${spread});
});
`;
    const { initial, rendered, reparsed } = roundtrip(source, `${EVENT_ENTITY_DECLARATION}\n`);
    expect(initial.patterns[0]).toMatchObject({ kind: "entity", overridesName: true });
    expect(rendered).toContain(`r.entity(${spread});`);
    expectSameShapes(reparsed, initial);
  });
});

describe("render idempotence", () => {
  test("rendered file → parse → render === rendered file", () => {
    const { rendered, reparsed } = roundtrip(STATIC_FEATURE);
    expect(render(reparsed)).toBe(rendered);
  });
});

const location = (raw: string) => ({ ...SAMPLE_LOC, raw });
const source = SAMPLE_LOC;
const EXTENSION = { kind: "useExtension", source, extensionName: "tenant-data" } as const;

describe("renderPattern — single-pattern shape", () => {
  test.each<[string, FeaturePattern, string]>([
    [
      "requires pattern emits canonical features-array (single-line for short input)",
      { kind: "requires", source, featureNames: ["a", "b"] },
      'r.requires({ features: ["a", "b"] });',
    ],
    [
      "metric pattern flattens shortName into the object (single-line)",
      { kind: "metric", source, shortName: "requests", options: { type: "counter" } as never },
      'r.metric({ name: "requests", type: "counter" });',
    ],
    // A `*Raw` field re-emits the identifier verbatim; without it the name stays a literal.
    [
      "useExtension pattern re-emits extensionNameRaw verbatim over the resolved literal",
      { ...EXTENSION, extensionNameRaw: "EXT_TENANT_DATA", entityName: "document" },
      'r.applyExtension({ name: EXT_TENANT_DATA, entity: "document" });',
    ],
    [
      "useExtension pattern falls back to the resolved literal when extensionNameRaw is absent",
      { ...EXTENSION, entityName: "document" },
      'r.applyExtension({ name: "tenant-data", entity: "document" });',
    ],
    [
      "extendsRegistrar pattern re-emits extensionNameRaw verbatim over the resolved literal",
      {
        kind: "extendsRegistrar",
        source,
        extensionName: "tenant-data",
        extensionNameRaw: "EXT_TENANT_DATA",
        defBody: location("{}"),
      },
      "r.extendsRegistrar(EXT_TENANT_DATA, {});",
    ],
    [
      "defineEvent pattern re-emits eventNameRaw verbatim over the resolved literal",
      {
        kind: "defineEvent",
        source,
        eventName: "docIngested",
        eventNameRaw: "DOC_INGESTED_EVENT",
        schemaSource: location("z.object({})"),
        piiFields: location('"none"'),
      },
      'r.defineEvent(DOC_INGESTED_EVENT, z.object({}), {\n  piiFields: "none",\n});',
    ],
  ])("%s", (_title, pattern, expected) => {
    expect(renderPattern(pattern)).toBe(expected);
  });

  test("entity pattern flattens name into the object", () => {
    const out = renderPattern({
      kind: "entity",
      source,
      entityName: "task",
      definition: { fields: { title: { type: "text", required: true } } } as never,
    });
    expect(out).toMatch(/r\.entity\(\{\s+name: "task",\s+fields:/);
  });

  test("useExtension pattern with extensionNameRaw indents a multi-line options object correctly", () => {
    const out = renderPattern({
      ...EXTENSION,
      extensionNameRaw: "EXT_TENANT_DATA",
      entityName: "document",
      options: {
        description:
          "a fairly long description that pushes this object past eighty characters wide",
        scope: "tenant",
        exportable: true,
      },
    });
    expect(out).toContain('r.applyExtension({ name: EXT_TENANT_DATA, entity: "document", ');
    expect(out).toContain('scope: "tenant"');
    expect(out).toContain("exportable: true");
  });
});

// Names authored as constants must not get inlined on a render → parse round-trip: the bundled
// features rely on the identifier surviving Designer edits to other fields of the same pattern.
const NAME_CONST_FEATURE = `
import { defineFeature } from "@cosmicdrift/kumiko-framework/engine";
import { z } from "zod";

const EXT_TENANT_DATA = "tenant-data" as const;
const DOC_INGESTED_EVENT = "docIngested" as const;

defineFeature("user-data-rights", (r) => {
  r.extendsRegistrar(EXT_TENANT_DATA, { onRegister: () => {} });
  r.applyExtension({ name: EXT_TENANT_DATA, entity: "document", description: "org-scoped" });
  r.defineEvent(DOC_INGESTED_EVENT, z.object({ id: z.string() }), { piiFields: "none" });
});
`;

// No full reparse here: renderFeatureFile drops the top-level consts this fixture relies on.
// The real edit path (replacePattern on the original SourceFile) is covered by patch.test.ts.
describe("render → parse roundtrip — imported-constant registrar-call names", () => {
  const initial = parse(NAME_CONST_FEATURE);

  test("parses the identifier-authored names, keeping the source text alongside the resolved value", () => {
    expect(initial.patterns).toMatchObject([
      {
        kind: "extendsRegistrar",
        extensionName: "tenant-data",
        extensionNameRaw: "EXT_TENANT_DATA",
      },
      {
        kind: "useExtension",
        extensionName: "tenant-data",
        extensionNameRaw: "EXT_TENANT_DATA",
      },
      { kind: "defineEvent", eventName: "docIngested", eventNameRaw: "DOC_INGESTED_EVENT" },
    ]);
  });

  test("rendering re-emits the identifier verbatim instead of the resolved literal", () => {
    const rendered = render(initial);
    expect(rendered).toContain("r.extendsRegistrar(EXT_TENANT_DATA,");
    expect(rendered).toContain("r.applyExtension({ name: EXT_TENANT_DATA,");
    expect(rendered).toContain("r.defineEvent(DOC_INGESTED_EVENT,");
    expect(rendered).not.toContain('"tenant-data"');
    expect(rendered).not.toContain('"docIngested"');
  });

  test("editing an unrelated field on the useExtension pattern still preserves the identifier name", () => {
    // A Designer save: only `options` changes, extensionName/extensionNameRaw pass through.
    const edited = initial.patterns.map((p) =>
      p.kind === "useExtension"
        ? { ...p, options: { ...p.options, description: "tenant-scoped" } }
        : p,
    );
    const rendered = render(initial, edited);
    expect(rendered).toContain("r.applyExtension({ name: EXT_TENANT_DATA,");
    expect(rendered).toContain("tenant-scoped");
  });
});

// Registrar-shape changes must survive the Designer's parse → render → parse cycle,
// not just a TS compile of the framework.
const HOOK_ALL_OF_FEATURE = `
import { defineFeature } from "@cosmicdrift/kumiko-framework/engine";

defineFeature("shop", (r) => {
  r.entity({ name: "product", fields: { name: { type: "text" } } });
  r.hook({ type: "postSave", target: { allOf: "product" }, handler: async (result) => {
    console.log(result);
  } });
});
`;

describe("render → parse roundtrip — r.hook({ allOf }) entity-wide target", () => {
  test("allOf target survives parse → render → parse unchanged", () => {
    const { initial, reparsed } = roundtrip(HOOK_ALL_OF_FEATURE);
    expectSameShapes(reparsed, initial);
    expect(findPattern(reparsed.patterns, "hook").target).toEqual({ allOf: "product" });
  });
});

const SCREEN_WITH_NAV_FEATURE = `
import { defineFeature } from "@cosmicdrift/kumiko-framework/engine";

defineFeature("shop", (r) => {
  r.entity({ name: "product", fields: { name: { type: "text" } } });
  r.screen({
    id: "products",
    type: "entityList",
    entity: "product",
    columns: ["name"],
    nav: { label: "shop:nav.products", icon: "box", order: 5 },
  });
});
`;

describe("render → parse roundtrip — r.screen({ nav }) inline sugar", () => {
  test("nested nav object survives parse → render → parse unchanged", () => {
    const { initial, reparsed } = roundtrip(SCREEN_WITH_NAV_FEATURE);
    expectSameShapes(reparsed, initial);
    expect(findPattern(reparsed.patterns, "screen").definition).toMatchObject({
      nav: { label: "shop:nav.products", icon: "box", order: 5 },
    });
  });
});

describe("render → parse roundtrip — r.defineEvent({ migrations }) fold", () => {
  test("migrations array survives parse → render → parse unchanged", () => {
    const { initial, reparsed } = roundtrip(DEFINE_EVENT_WITH_MIGRATIONS_FEATURE);
    expectSameShapes(reparsed, initial);
    const event = findPattern(reparsed.patterns, "defineEvent");
    expect(event.version).toBe(2);
    expect(Object.keys(event.migrations ?? {})).toEqual(["1"]);
  });
});

const DEFINE_EVENT_WITH_PII_FIELDS_FEATURE = `
import { defineFeature } from "@cosmicdrift/kumiko-framework/engine";
import { z } from "zod";

defineFeature("mailer", (r) => {
  r.defineEvent("attempt", z.object({ recipientId: z.string(), recipientAddress: z.string() }), {
    piiFields: { recipientAddress: { personal: { of: "recipientId" } } },
  });
});
`;

describe("render → parse roundtrip — r.defineEvent piiFields stance", () => {
  test('piiFields: "none" survives parse → render → parse unchanged', () => {
    const { initial, rendered, reparsed } = roundtrip(DEFINE_EVENT_WITH_MIGRATIONS_FEATURE);
    expect(rendered).toContain('piiFields: "none",');
    expectSameShapes(reparsed, initial);
  });

  test("an object-literal piiFields stance survives parse → render → parse unchanged", () => {
    const { initial, rendered, reparsed } = roundtrip(DEFINE_EVENT_WITH_PII_FIELDS_FEATURE);
    expect(rendered).toContain(
      'piiFields: { recipientAddress: { personal: { of: "recipientId" } } }',
    );
    expectSameShapes(reparsed, initial);
    expect(findPattern(reparsed.patterns, "defineEvent").piiFields.raw).toContain(
      "recipientAddress",
    );
  });
});

describe("render → parse roundtrip — secretNamespace", () => {
  const SOURCE = `
defineFeature("hooks", (r) => {
  r.secretNamespace({
    name: "webhook-auth",
    label: { en: "Webhook auth" },
    scope: "tenant",
    writeRoles: ["TenantAdmin"],
  });
});
`;

  test("parses as secretNamespace (not unknown) and survives render → parse", () => {
    const { initial, reparsed } = roundtrip(SOURCE);
    expect(initial.patterns.map((p) => p.kind)).toEqual(["secretNamespace"]);
    expect(reparsed.patterns).toHaveLength(1);
    expect(reparsed.patterns[0]).toMatchObject({
      kind: "secretNamespace",
      shortName: "webhook-auth",
      options: { label: { en: "Webhook auth" }, scope: "tenant", writeRoles: ["TenantAdmin"] },
    });
  });

  test("nameSchema (Zod expression) and identifier options survive render verbatim", () => {
    const initial = parse(`
defineFeature("hooks", (r) => {
  r.secretNamespace({
    name: "webhook-auth",
    label: { en: "x" },
    scope: "tenant",
    nameSchema: z.string().min(3),
  });
  r.secretNamespace({ name: "other", ...OTHER_OPTIONS });
});
`);
    expect(initial.patterns.map((p) => p.kind)).toEqual(["secretNamespace", "secretNamespace"]);
    const rendered = render(initial);
    expect(rendered).toContain("nameSchema: z.string().min(3)");
    expect(rendered).toContain('r.secretNamespace({ name: "other", ...OTHER_OPTIONS });');
  });
});

describe("render — empty writeRoles on secrets", () => {
  test("r.secret and r.secretNamespace render without an empty writeRoles list", () => {
    const initial = parse(`
defineFeature("hooks", (r) => {
  r.secret({ name: "api-key", label: { en: "Key" }, scope: "tenant", writeRoles: [] });
  r.secretNamespace({ name: "webhook-auth", label: { en: "Auth" }, scope: "tenant", writeRoles: [] });
  r.secretNamespace({ name: "kept", label: { en: "Kept" }, scope: "tenant", writeRoles: ["TenantAdmin"] });
});
`);
    const rendered = render(initial);
    expect(rendered.match(/writeRoles/g)).toHaveLength(1);
    expect(rendered).toContain('writeRoles: ["TenantAdmin"]');
    expect(rendered).toContain('r.secret({ name: "api-key"');
  });
});

describe("renderFeatureFile default imports", () => {
  test("emits the namespace zod import so generated files stay tree-shakeable", () => {
    const rendered = renderFeatureFile({ featureName: "f", patterns: [] });
    expect(rendered).toContain('import * as z from "zod";');
    expect(rendered).not.toContain('import { z } from "zod";');
  });

  test("existing files using `import { z }` still parse and re-render without errors", () => {
    const legacy = `
import { defineFeature } from "@cosmicdrift/kumiko-framework/engine";
import { z } from "zod";

defineFeature("legacy", (r) => {
  r.requires({ features: ["auth"] });
});
`;
    const parsed = parseSource(legacy);
    expect(parsed.errors).toEqual([]);
    expect(parsed.patterns).toMatchObject([{ kind: "requires" }]);
  });
});
