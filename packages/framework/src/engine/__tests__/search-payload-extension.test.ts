import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { consoleCallsMentioning } from "@cosmicdrift/kumiko-testing/helpers";
import type { SearchPayloadContributorFn } from "@cosmicdrift/kumiko-types/hooks";
import type { DbRunner } from "../../db/connection.ts";
import { createTenantDb } from "../../db/tenant-db.ts";
import { buildSearchDocument } from "../../pipeline/search-document.ts";
import { testTenantId } from "../../seeding/seed-users.ts";
import { createEntity, createRegistry, createTextField, defineFeature } from "../index.ts";

function fakeRunner(): DbRunner {
  return {
    unsafe: async () => {
      throw new Error("search-payload-extension tests must not reach the DB");
    },
    begin: async () => {
      throw new Error("search-payload-extension tests must not reach the DB");
    },
  } as unknown as DbRunner;
}

const searchDb = createTenantDb({ db: fakeRunner(), tenantId: testTenantId(1) });

const noop: SearchPayloadContributorFn = () => ({});

type Fields = Parameters<typeof createEntity>[0]["fields"];

const thing = (name = "thing", table = "things", fields: Fields = {}) =>
  createEntity({ name, table, fields });
const TITLE: Fields = {
  title: createTextField({ searchable: true, personal: false, reason: "test_fixture" }),
};

function featureWith(entity: ReturnType<typeof thing>, ...fns: SearchPayloadContributorFn[]) {
  return defineFeature("test", (r) => {
    const ref = r.entity(entity);
    for (const fn of fns) r.searchPayloadExtension(ref, fn);
  });
}

const registryFor = (entity: ReturnType<typeof thing>, ...fns: SearchPayloadContributorFn[]) =>
  createRegistry([featureWith(entity, ...fns)]);

const buildThing = (registry: ReturnType<typeof createRegistry>, name = "thing") =>
  buildSearchDocument({
    registry,
    db: searchDb,
    entityName: name,
    entityId: "t1",
    state: { title: "real-value" },
  });

describe("searchPayloadExtension registration", () => {
  test("r.searchPayloadExtension(entity, fn) lands in feature.searchPayloadExtensions", () => {
    expect(featureWith(thing(), noop).searchPayloadExtensions!["thing"]).toHaveLength(1);
  });

  test("multiple contributors on same entity stack additively", () => {
    const feature = featureWith(
      thing(),
      () => ({ a: 1 }),
      () => ({ b: 2 }),
    );
    expect(feature.searchPayloadExtensions!["thing"]).toHaveLength(2);
  });
});

describe("Registry getter", () => {
  test("getSearchPayloadExtensions returns contributors", () => {
    const fn: SearchPayloadContributorFn = ({ state }) => ({ extra: state["id"] });
    const extensions = registryFor(thing(), fn).getSearchPayloadExtensions("thing");
    expect(extensions).toHaveLength(1);
    expect(extensions[0]).toBe(fn);
  });

  test("getSearchPayloadExtensions empty for unknown entity", () => {
    expect(registryFor(thing()).getSearchPayloadExtensions("unknown")).toEqual([]);
  });
});

describe("Contributor-Function-Signature", () => {
  test("contributor receives entityName + entityId + state, returns extras to merge", async () => {
    const contributor: SearchPayloadContributorFn = ({ entityName, entityId, state }) => ({
      _entityName: entityName,
      _entityId: entityId,
      flatTags: Array.isArray(state["tags"]) ? (state["tags"] as string[]).join(",") : "",
    });
    const extensions = registryFor(thing(), contributor).getSearchPayloadExtensions("thing");
    const result = await extensions[0]?.({
      entityName: "thing",
      entityId: "t1",
      state: { id: "t1", tags: ["a", "b"] },
      db: searchDb,
    });
    expect(result).toEqual({ _entityName: "thing", _entityId: "t1", flatTags: "a,b" });
  });
});

describe("effectiveFeatures filtering", () => {
  test("getSearchPayloadExtensions filters contributors of feature-toggle-disabled bundles", () => {
    const fnA: SearchPayloadContributorFn = () => ({ a: 1 });
    const featureA = defineFeature("bundleA", (r) => {
      r.entity(thing());
      r.searchPayloadExtension("thing", fnA);
    });
    const featureB = defineFeature("bundleB", (r) => {
      r.searchPayloadExtension("thing", () => ({ b: 2 }));
    });
    const registry = createRegistry([featureA, featureB]);

    expect(registry.getSearchPayloadExtensions("thing")).toHaveLength(2);

    const onlyA = registry.getSearchPayloadExtensions("thing", new Set(["bundleA"]));
    expect(onlyA).toHaveLength(1);
    expect(onlyA[0]).toBe(fnA);
  });
});

describe("buildSearchDocument — contributor precedence (base fields win)", () => {
  // A describe-body spy is installed at collection time and never removed; under
  // `--no-isolate` it outlives this file and later files inherit its call count.
  let warnSpy: ReturnType<typeof spyOn<typeof console, "warn">>;
  beforeEach(() => {
    warnSpy = spyOn(console, "warn").mockImplementation(() => {});
  });
  afterEach(() => warnSpy.mockRestore());

  const warnings = () => consoleCallsMentioning(warnSpy, "[kumiko:search] searchPayloadExtension");
  const registryWith = (...fns: SearchPayloadContributorFn[]) =>
    registryFor(thing("thing", "things", TITLE), ...fns);
  const overwriting = () => ({ title: "from-contributor" });

  test("a contributor cannot overwrite an indexed Stammfield value", async () => {
    const doc = await buildThing(registryWith(overwriting));
    expect(doc?.fields["title"]).toBe("real-value");
    expect(warnings()).toHaveLength(1);
  });

  test("contributor receives the tenant-scoped db of the document's tenant", async () => {
    let seenTenantId: unknown;
    await buildThing(
      registryWith((args) => {
        seenTenantId = args.db.tenantId;
        return {};
      }),
    );
    expect(seenTenantId).toBe(testTenantId(1));
  });

  test("a non-colliding contributor key is still merged in", async () => {
    const doc = await buildThing(registryWith(() => ({ flatTags: "a,b" })));
    expect(doc?.fields).toMatchObject({ title: "real-value", flatTags: "a,b" });
    expect(warnings()).toHaveLength(0);
  });

  test("collision dedup — same collision warns exactly once across calls", async () => {
    const registry = registryFor(thing("thing-dedup", "things_dedup", TITLE), overwriting);
    await buildThing(registry, "thing-dedup");
    await buildThing(registry, "thing-dedup");
    expect(warnings()).toHaveLength(1);
  });

  // A module-global dedup Set would silence the second registry and leak across tests.
  test("collision dedup is scoped per registry — separate registries each warn", async () => {
    const first = registryWith(overwriting);
    const second = registryWith(overwriting);
    await buildThing(first);
    await buildThing(second);
    expect(warnings()).toHaveLength(2);
  });

  test("contributor-vs-contributor collision warns with the right message", async () => {
    const registry = registryWith(
      () => ({ overlap: "first" }),
      () => ({ overlap: "second" }),
    );
    const doc = await buildThing(registry);
    expect(doc?.fields["title"]).toBe("real-value");
    expect(doc?.fields["overlap"]).toBe("first");
    expect(warnings()).toHaveLength(1);
    expect(warnings()[0]?.[0]).toContain("earlier contributor key");
  });
});

describe("buildSearchDocument — searchable embedded sub-fields", () => {
  const description = {
    type: "text",
    allowPlaintext: "test fixture value, not personal data",
    searchable: true,
  } as const;

  async function indexedLines(multiple: boolean, lines: unknown) {
    const invoice = createEntity({
      name: "invoice",
      table: "invoices",
      fields: {
        lines: {
          type: "embedded",
          ...(multiple ? { multiple: true } : {}),
          schema: { description },
        },
      },
    });
    const registry = createRegistry([defineFeature("test", (r) => void r.entity(invoice))]);
    const doc = await buildSearchDocument({
      registry,
      db: searchDb,
      entityName: "invoice",
      entityId: "i1",
      state: { lines },
    });
    return doc?.fields["lines_description"];
  }

  test("a list-embedded sub-field indexes one value per row", async () => {
    const rows = [{ description: "Kaltmiete" }, { description: "Stellplatz" }];
    expect(await indexedLines(true, rows)).toEqual(["Kaltmiete", "Stellplatz"]);
  });

  test("an empty list contributes no indexed value", async () => {
    expect(await indexedLines(true, [])).toBeUndefined();
  });

  test("a single-embedded sub-field still indexes the scalar", async () => {
    expect(await indexedLines(false, { description: "Kaltmiete" })).toBe("Kaltmiete");
  });
});

describe("Boot-Validation", () => {
  const typo = () =>
    defineFeature("test", (r) => {
      r.entity(thing());
      r.searchPayloadExtension("propery", noop);
    });

  test("rejects searchPayloadExtension on unknown entity-name (sibling to entity-hooks)", () => {
    expect(typo).not.toThrow(); // defineFeature itself doesn't validate — registry does
    expect(() => createRegistry([typo()])).toThrow(
      /searchPayloadExtension extension targets entity "propery" but no entity/,
    );
  });

  test("error message calls a searchPayloadExtension an 'extension', not a 'hook'", () => {
    const feature = typo();
    let message = "";
    try {
      createRegistry([feature]);
    } catch (err) {
      message = err instanceof Error ? err.message : String(err);
    }
    expect(message).toContain("searchPayloadExtension extension");
    expect(message).not.toContain("searchPayloadExtension hook");
  });
});
