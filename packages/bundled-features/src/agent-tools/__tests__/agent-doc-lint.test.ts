import { describe, expect, test } from "bun:test";
import {
  createRegistry,
  defineFeature,
  defineWriteHandler,
  resolveAgentExposure,
  SYSTEM_ONLY_JSON_SCHEMA_KEY,
} from "@cosmicdrift/kumiko-framework/engine";
import * as z from "zod";
import {
  AgentDocGapKinds,
  findAgentDocGaps,
  findDescriptionTranslationGaps,
  findHandlerTranslationGaps,
  formatAgentDocGap,
} from "../agent-doc-lint.ts";

const OPEN_ACCESS = {
  openToAll: { reason: "test handler callable by any signed-in test user" },
} as const;

async function noopWriteHandler() {
  return { isSuccess: true as const, data: {} };
}

async function noopQueryHandler() {
  return {};
}

type Registrar = Parameters<Parameters<typeof defineFeature>[1]>[0];
type Extra = { description?: string; agent?: { expose?: boolean; risk?: "high" } };

const writeDef = (name: string, extra: Extra = {}) => ({
  name,
  schema: z.object({}),
  handler: noopWriteHandler,
  access: OPEN_ACCESS,
  ...extra,
});
const queryDef = (name: string, extra: Extra = {}) => ({
  name,
  schema: z.object({}),
  handler: noopQueryHandler,
  access: OPEN_ACCESS,
  ...extra,
});
const customScreen = (id: string, extra: Extra = {}) => ({
  id,
  type: "custom" as const,
  renderer: { react: "stub" },
  ...extra,
});
const demo = (register: (r: Registrar) => void) => defineFeature("doc-gap-demo", register);
const qnAndKind = (feature: ReturnType<typeof demo>) =>
  findAgentDocGaps([feature]).map((g) => [g.qn, g.kind]);

const DO_A = "doc-gap-demo:write:do-a";
const EDITOR = "doc-gap-demo:screen:widget-editor";

describe("findAgentDocGaps", () => {
  test("exposed handler with a schema that has no JSON Schema form -> schema gap", () => {
    const feature = demo((r) => {
      r.writeHandler({
        ...writeDef("do-a", { description: "Does A." }),
        schema: z.object({ at: z.instanceof(Date) }),
      });
    });

    expect(qnAndKind(feature)).toEqual([[DO_A, AgentDocGapKinds.handlerSchemaNotExpressible]]);
  });

  test("R1: exactly three undescribed handlers -> exactly three gaps with the expected QNs", () => {
    const feature = demo((r) => {
      r.writeHandler(writeDef("do-a"));
      r.writeHandler(writeDef("do-b"));
      r.queryHandler(queryDef("get-c"));
    });

    expect(findAgentDocGaps([feature]).map((g) => g.qn)).toEqual([
      "doc-gap-demo:query:get-c",
      DO_A,
      "doc-gap-demo:write:do-b",
    ]);
  });

  test("R1: agent.expose:true without description -> exposed-without-description gap", () => {
    const feature = demo((r) => r.writeHandler(writeDef("do-a", { agent: { expose: true } })));
    const gaps = findAgentDocGaps([feature]);

    expect(gaps.map((g) => [g.qn, g.kind])).toEqual([
      [DO_A, AgentDocGapKinds.handlerWithoutDescription],
    ]);
    expect(gaps[0]?.message).toContain("is exposed to the AI agent");
    expect(gaps[0]?.message).not.toContain("stays invisible");
  });

  test.each<[string, Extra, string[]]>([
    ["blank description -> gap", { description: "   " }, [DO_A]],
    ["handler with description -> no gap", { description: "Does A." }, []],
    ["handler with agent.expose:false opt-out -> no gap", { agent: { expose: false } }, []],
  ])("R1: %s", (_name, extra, expectedQns) => {
    const feature = demo((r) => r.writeHandler(writeDef("do-a", extra)));

    expect(findAgentDocGaps([feature]).map((g) => g.qn)).toEqual(expectedQns);
  });

  // defineWriteHandler rebuilds its return value from an explicit field whitelist, so a slot it
  // forgets to copy is invisible here; that regression hid 37 bundled descriptions.
  test("R1: description authored through defineWriteHandler survives the def rebuild", () => {
    const feature = demo((r) => {
      r.writeHandler(defineWriteHandler(writeDef("do-a", { description: "Does A." })));
    });

    expect(findAgentDocGaps([feature])).toHaveLength(0);
  });

  test("R1: agent hints authored through defineWriteHandler reach the resolved exposure", () => {
    const optedOut = defineWriteHandler(writeDef("do-internal", { agent: { expose: false } }));
    const destructive = defineWriteHandler(
      writeDef("do-destroy", { description: "Destroys the thing.", agent: { risk: "high" } }),
    );

    expect(resolveAgentExposure(optedOut, "write").expose).toBe(false);
    expect(resolveAgentExposure(destructive, "write").risk).toBe("high");
    const feature = demo((r) => {
      r.writeHandler(optedOut);
      r.writeHandler(destructive);
    });
    expect(findAgentDocGaps([feature])).toHaveLength(0);
  });

  const missing = AgentDocGapKinds.customScreenWithoutDescription;

  test.each<[string, Extra, string[][]]>([
    ["without description -> exactly one gap", {}, [[EDITOR, missing]]],
    ["WITH description -> no gap", { description: "Edits a widget." }, []],
    ["with agent.expose:false opt-out -> no gap", { agent: { expose: false } }, []],
    [
      "with agent.expose:true but no description -> still a gap",
      { agent: { expose: true } },
      [[EDITOR, missing]],
    ],
  ])("R2: custom screen %s", (_name, extra, expected) => {
    const feature = demo((r) => r.screen(customScreen("widget-editor", extra)));

    expect(qnAndKind(feature)).toEqual(expected);
  });

  test("R2: the custom-screen gap message names both ways out", () => {
    const feature = demo((r) => r.screen(customScreen("widget-editor")));

    const gaps = findAgentDocGaps([feature]);
    expect(gaps).toHaveLength(1);
    expect(formatAgentDocGap(gaps[0]!)).toContain("agent: { expose: false }");
    expect(formatAgentDocGap(gaps[0]!)).toContain("`description`");
  });

  test("R2: non-custom screen without description -> no gap (only custom screens are linted)", () => {
    const feature = demo((r) => {
      r.entity({ name: "widget", fields: {}, description: "A widget." });
      r.screen({ id: "widget-list", type: "entityList", entity: "widget", columns: [] });
    });

    expect(findAgentDocGaps([feature])).toHaveLength(0);
  });

  const createWidget = (r: Registrar) =>
    r.writeHandler(writeDef("widget:create", { description: "Creates a widget." }));

  // Query handlers count too: handlerEntityMappings can't distinguish the namespaces.
  test.each<[string, Extra, (r: Registrar) => void, number]>([
    [
      "without description and two agent-visible handlers -> exactly one gap",
      {},
      (r) => {
        createWidget(r);
        r.writeHandler(writeDef("widget:update", { description: "Updates a widget." }));
      },
      1,
    ],
    ["WITH description -> no entity gap", { description: "A widget." }, createWidget, 0],
    [
      "whose only mapped handler opts out via agent.expose:false -> no entity gap",
      {},
      (r) => r.writeHandler(writeDef("widget:create", { agent: { expose: false } })),
      0,
    ],
    [
      "with only an agent-visible QUERY handler -> gap",
      {},
      (r) => r.queryHandler(queryDef("widget:list", { description: "Lists widgets." })),
      1,
    ],
  ])("R3: entity %s", (_name, entityExtra, register, expectedGaps) => {
    const feature = defineFeature("widgets", (r) => {
      r.entity({ name: "widget", fields: {}, ...entityExtra });
      register(r);
    });

    const gaps = findAgentDocGaps([feature]);
    expect(gaps.filter((g) => g.qn === "widgets:entity:widget")).toHaveLength(expectedGaps);
  });

  test("R3: camelCase entity name -> qn keeps the raw name, not kebab-cased", () => {
    const feature = defineFeature("document-ingest", (r) => {
      r.entity({ name: "documentExtract", fields: {} });
      r.writeHandler(
        writeDef("documentExtract:create", { description: "Creates a document extract." }),
      );
    });

    const entityGaps = findAgentDocGaps([feature]).filter(
      (g) => g.kind === AgentDocGapKinds.exposedEntityWithoutDescription,
    );
    expect(entityGaps).toHaveLength(1);
    expect(entityGaps[0]?.qn).toBe("document-ingest:entity:documentExtract");
  });

  test("clean registry (everything described) -> empty array", () => {
    const feature = defineFeature("widgets", (r) => {
      r.entity({ name: "widget", fields: {}, description: "A widget." });
      createWidget(r);
      r.screen(customScreen("widget-editor", { description: "Edits a widget." }));
    });

    expect(findAgentDocGaps([feature])).toEqual([]);
  });

  test("result is sorted by qn", () => {
    const feature = demo((r) => {
      r.queryHandler(queryDef("get-z"));
      r.writeHandler(writeDef("do-a"));
      r.screen(customScreen("widget-editor"));
    });

    const qns = findAgentDocGaps([feature]).map((g) => g.qn);
    expect(qns).toEqual([...qns].sort());
  });

  test("formatAgentDocGap includes the qn and the reason", () => {
    const [gap] = findAgentDocGaps([demo((r) => r.writeHandler(writeDef("do-a")))]);
    expect(gap).toBeDefined();
    const formatted = formatAgentDocGap(gap as NonNullable<typeof gap>);
    expect(formatted).toContain((gap as NonNullable<typeof gap>).qn);
    expect(formatted).toContain((gap as NonNullable<typeof gap>).message);
  });
});

type Keys = Record<string, { readonly en: string }>;

const labelKeys = (prefix: string): Keys => ({
  [`${prefix}:title`]: { en: "Do X" },
  [`${prefix}:field:vehicleId`]: { en: "Vehicle" },
});

describe("findAgentDocGaps — handler-without-translation", () => {
  function exposedHandlerFeature(translations: Keys, extra?: (r: Registrar) => void) {
    return defineFeature("tr-demo", (r) => {
      r.writeHandler({
        ...writeDef("do-x", { description: "Does X." }),
        schema: z.object({ vehicleId: z.string() }),
      });
      if (Object.keys(translations).length > 0) r.translations({ keys: translations });
      extra?.(r);
    });
  }

  test("exposed write handler without entity or keys -> one gap listing the missing keys", () => {
    const gaps = findHandlerTranslationGaps([exposedHandlerFeature({})]);

    expect(gaps).toHaveLength(1);
    expect(gaps[0]?.qn).toBe("tr-demo:write:do-x");
    expect(gaps[0]?.message).toContain("tr-demo:write:do-x:title");
    expect(gaps[0]?.message).toContain("tr-demo:write:do-x:field:vehicleId");
    expect(gaps[0]?.kind).toBe(AgentDocGapKinds.handlerWithoutTranslation);
  });

  test("findAgentDocGaps never reports translation gaps (agent-manifest guard contract)", () => {
    const gaps = findAgentDocGaps([exposedHandlerFeature({})]);
    expect(gaps.some((g) => g.kind === AgentDocGapKinds.handlerWithoutTranslation)).toBe(false);
  });

  test("only a missing field label is reported", () => {
    const gaps = findHandlerTranslationGaps([
      exposedHandlerFeature({ "tr-demo:write:do-x:title": { en: "Do X" } }),
    ]);
    expect(gaps).toHaveLength(1);
    expect(gaps[0]?.message).not.toContain("do-x:title");
    expect(gaps[0]?.message).toContain("do-x:field:vehicleId");
  });

  // The client resolves keys verbatim, so a local (unprefixed) key never counts.
  const full = labelKeys("tr-demo:write:do-x");
  const local = labelKeys("write:do-x");
  const open = ["tr-demo:write:do-x"];

  test.each<[string, Keys, Keys | undefined, string[]]>([
    ["fully spelled-out keys for title and all fields -> no gap", full, undefined, []],
    ["a local (unprefixed) key does not count", local, undefined, open],
    ["fully spelled-out keys from another feature close the gap", {}, full, []],
    ["unprefixed keys from another feature do not count", {}, local, open],
  ])("%s", (_name, own, fromOtherFeature, expectedQns) => {
    const others = fromOtherFeature
      ? [defineFeature("app-labels", (r) => r.translations({ keys: fromOtherFeature }))]
      : [];
    const gaps = findHandlerTranslationGaps([exposedHandlerFeature(own), ...others]);

    expect(gaps.map((gap) => gap.qn)).toEqual(expectedQns);
  });

  test("system-only input fields need no label", () => {
    const feature = defineFeature("tr-demo", (r) => {
      r.writeHandler({
        ...writeDef("do-x", { description: "Does X." }),
        schema: z.object({
          tenantIdOverride: z.string().meta({ [SYSTEM_ONLY_JSON_SCHEMA_KEY]: true }),
        }),
      });
      r.translations({ keys: { "tr-demo:write:do-x:title": { en: "Do X" } } });
    });
    expect(findHandlerTranslationGaps([feature])).toEqual([]);
  });

  test("handler mapped to an entity -> no gap", () => {
    const feature = defineFeature("tr-demo", (r) => {
      r.entity({
        name: "vehicle",
        fields: {
          name: {
            type: "text",
            allowPlaintext: "test fixture value, not personal data",
            required: true,
          },
        },
      });
      r.writeHandler(writeDef("vehicle:do-x", { description: "Does X." }));
    });
    expect(feature.handlerEntityMappings?.["vehicle:do-x"]).toBeDefined();
    expect(findHandlerTranslationGaps([feature])).toEqual([]);
  });

  test("handler used by an actionForm screen -> no gap", () => {
    const feature = exposedHandlerFeature({}, (r) => {
      r.screen({
        id: "do-x-form",
        type: "actionForm",
        handler: "tr-demo:write:do-x",
        fields: {} as never,
        layout: { sections: [] } as never,
      });
    });
    expect(findHandlerTranslationGaps([feature])).toEqual([]);
  });

  test("handler not exposed to the agent -> no gap", () => {
    const feature = defineFeature("tr-demo", (r) => {
      r.writeHandler({
        ...writeDef("do-x", { description: "Does X.", agent: { expose: false } }),
        schema: z.object({ a: z.string() }),
      });
    });
    expect(findHandlerTranslationGaps([feature])).toEqual([]);
  });
});

describe("findDescriptionTranslationGaps", () => {
  function registryWith(translations: Record<string, Record<string, string>>) {
    return createRegistry([
      defineFeature("desc-demo", (r) => {
        r.writeHandler(writeDef("do-x", { description: "Does X." }));
        if (Object.keys(translations).length > 0) r.translations({ keys: translations });
      }),
    ]);
  }

  const options = { handlerQns: ["desc-demo:write:do-x"], locales: ["en", "de"] };

  test("de translation present -> no gap", () => {
    const registry = registryWith({ "desc-demo:write:do-x:description": { en: "X", de: "X de" } });
    expect(findDescriptionTranslationGaps(registry, options)).toEqual([]);
  });

  test("de translation missing -> exactly one gap with kind, qn and locale; en never", () => {
    const gaps = findDescriptionTranslationGaps(registryWith({}), options);
    expect(gaps).toHaveLength(1);
    expect(gaps[0]).toMatchObject({
      kind: AgentDocGapKinds.handlerWithoutDescriptionTranslation,
      qn: "desc-demo:write:do-x",
      locale: "de",
    });
  });
});
