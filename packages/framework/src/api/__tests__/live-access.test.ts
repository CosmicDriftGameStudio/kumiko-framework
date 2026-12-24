import { describe, expect, test } from "bun:test";
import type { AccessRule } from "@cosmicdrift/kumiko-types/handlers";
import * as z from "zod";
import { table as pgTable, text as pgText, uuid as pgUuid } from "../../db/dialect.ts";
import { defineUnmanagedTable } from "../../db/entity-table-meta.ts";
import { hasAccess } from "../../engine/access.ts";
import { defineFeature } from "../../engine/define-feature.ts";
import { hostRoleAllowsRead } from "../../engine/entity-list-runtime-options.ts";
import { createEntity, createTextField } from "../../engine/factories.ts";
import type { FeatureRegistrar, Registry } from "../../engine/index.ts";
import { projectQueryLiveEntities } from "../../engine/project-query-live-entities.ts";
import { createRegistry } from "../../engine/registry.ts";
import { createTestUser } from "../../seeding/seed-users.ts";
import { collectAnonymousLiveEntities } from "../anonymous-live-entities.ts";
import {
  collectEntityDetailAccess,
  collectEntityQueryAccess,
  collectEntityReadAccess,
  collectEntityRowReadMaps,
} from "../entity-read-access.ts";

type Query = {
  readonly name: string;
  readonly access: AccessRule;
  readonly liveEntities?: readonly string[];
  readonly liveSources?: readonly string[];
  readonly liveIfMounted?: readonly string[];
  readonly dispatchOnly?: true;
};

const text = createTextField({ personal: false, reason: "test_fixture" });
const entity = (name: string, fields: Record<string, typeof text> = { name: text }) =>
  createEntity({ name, table: `live_access_${name.replace(/\W/g, "_").toLowerCase()}`, fields });
const summaryTable = pgTable("read_live_access_summary", {
  id: pgUuid("id").primaryKey(),
  label: pgText("label").notNull(),
});

const registryOf = (
  queries: readonly Query[],
  declare: (r: FeatureRegistrar<"demo">) => void = () => {},
) =>
  createRegistry([
    defineFeature("demo", (r) => {
      declare(r);
      for (const query of queries) {
        r.queryHandler({ ...query, schema: z.object({}), handler: async () => ({}) });
      }
    }),
  ]);

// The projection is registered as "summary"; the registry knows it by its qualified name.
const SUMMARY = "demo:projection:summary";
const demoRegistry = (...queries: readonly Query[]) =>
  registryOf(queries, (r) => {
    r.entity(entity("thing"));
    r.entity(entity("secret"));
    r.multiStreamProjection({
      name: "summary",
      table: summaryTable,
      apply: { "thing.created": async () => {} },
    });
  });

const liveEntitiesOf = (registry: Registry) => projectQueryLiveEntities(registry, "demo");

const ANONYMOUS = { roles: ["anonymous"] };
const ADMIN = { roles: ["Admin"] };
const publicCurrent: Query = { name: "current", access: ANONYMOUS };
const adminTotal: Query = { name: "total", access: ADMIN, liveSources: [SUMMARY] };
const publicTotal: Query = { ...adminTotal, access: ANONYMOUS };

describe("signals an anonymous connection receives", () => {
  test.each<[string, Query[], string[]]>([
    [
      "liveEntities of an anonymously callable query",
      [{ name: "current", access: { roles: ["anonymous", "Admin"] }, liveEntities: ["thing"] }],
      ["thing"],
    ],
    [
      "nothing from an entity name in the query name alone",
      [{ ...publicCurrent, name: "thing:list" }, publicCurrent],
      [],
    ],
    [
      "nothing from openToAll and from non-anonymous roles",
      [
        { name: "secret:list", access: { openToAll: { reason: "signed-in users only" } } },
        { name: "secret:detail", access: ADMIN },
        { name: "current", access: ADMIN, liveEntities: ["secret"] },
      ],
      [],
    ],
    ["the source of an anonymously callable query", [publicTotal], [SUMMARY]],
    ["no source of a signed-in only query", [adminTotal], []],
  ])("%s", (_label, queries, entities) => {
    expect([...collectAnonymousLiveEntities(demoRegistry(...queries))]).toEqual(entities);
  });
});

describe("live declarations at boot", () => {
  test("names that nothing registered are refused, a registered projection is accepted", () => {
    const liveEntities = ["Thing"];
    expect(() => demoRegistry({ ...publicCurrent, liveEntities })).toThrow(
      /demo:query:current.*liveEntities "Thing"/,
    );
    expect(() => demoRegistry({ ...adminTotal, liveSources: ["summary-typo"] })).toThrow(
      /demo:query:total.*liveSources "summary-typo"/,
    );
    expect([...demoRegistry(adminTotal).getAllMultiStreamProjections().keys()]).toEqual([SUMMARY]);
  });

  test("liveIfMounted counts registered names and skips the ones of a feature left out", () => {
    const liveIfMounted = ["thing", SUMMARY, "ticket-of-another-feature"];
    const registry = demoRegistry({ name: "total", access: ADMIN, liveIfMounted });
    expect(liveEntitiesOf(registry)).toEqual({ "demo:query:total": ["thing", SUMMARY] });
    expect(collectEntityReadAccess(registry).get(SUMMARY)).toEqual([ADMIN]);
  });

  test("a stream without an entity that feeds an inline projection counts as a source", () => {
    const liveIfMounted = ["subscription", "payment"];
    const registry = registryOf([{ name: "plan", access: ADMIN, liveIfMounted }], (r) => {
      const started = r.defineEvent("subscription-started", z.object({}), { piiFields: "none" });
      r.projection({
        name: "plan",
        source: "subscription",
        table: summaryTable,
        apply: { [started.name]: async () => {} },
      });
    });
    expect(liveEntitiesOf(registry)).toEqual({ "demo:query:plan": ["subscription"] });
    expect(collectEntityReadAccess(registry).get("subscription")).toEqual([ADMIN]);
    // No row rule exists for the stream, so no role counts as reading every row of it.
    expect(collectEntityRowReadMaps(registry).get("subscription")).toEqual({});
  });

  test("a source name that equals an entity name is refused", () => {
    const clashingTable = defineUnmanagedTable({
      tableName: "thing",
      tenancy: "global",
      columns: [{ name: "id", pgType: "uuid", notNull: true, primaryKey: true }],
    });
    const registry = registryOf([{ ...adminTotal, liveSources: ["thing"] }], (r) => {
      r.entity(entity("thing"));
      r.storeTable(clashingTable, {
        reason: "collision fixture: store table named like an entity",
      });
    });
    expect(() => collectEntityReadAccess(registry)).toThrow(/Live source "thing" collides/);
  });
});

describe("the access rules a live source opens", () => {
  test("those of the declaring query under the exact source name, listed in the schema", () => {
    const registry = demoRegistry(adminTotal);
    expect(collectEntityReadAccess(registry).get(SUMMARY)).toEqual([ADMIN]);
    expect(collectEntityQueryAccess(registry).has(SUMMARY)).toBe(false);
    expect(liveEntitiesOf(registry)["demo:query:total"]).toEqual([SUMMARY]);
  });

  test("none for a dispatchOnly query", () => {
    const registry = demoRegistry({ ...adminTotal, dispatchOnly: true });
    expect(collectEntityReadAccess(registry).has(SUMMARY)).toBe(false);
  });
});

describe("entity names that fold to one aggregate type", () => {
  // One entity per feature: inside a feature the registry already rejects folded duplicates through
  // the implicit projection name, across features it does not.
  const acrossFeatures = (...names: readonly string[]) =>
    createRegistry(
      names.map((name, index) => defineFeature(`collide${index}`, (r) => r.entity(entity(name)))),
    );

  test("fail loudly, distinct names pass, also when one is camelCase", () => {
    const folded = acrossFeatures("billing.period", "billingPeriod");
    const message = /"billing.period" and "billingPeriod".*"billing-period"/;
    expect(() => collectEntityReadAccess(folded)).toThrow(message);
    expect(() => collectEntityRowReadMaps(folded)).toThrow(message);

    const distinct = acrossFeatures("billingPeriod", "billingRun");
    expect(() => collectEntityReadAccess(distinct)).not.toThrow();
    expect(() => collectEntityRowReadMaps(distinct)).not.toThrow();
  });
});

test("no role counts as reading every row of a host record's children, so signals name no ids", () => {
  const registry = registryOf([], (r) => {
    r.entity(entity("host"));
    r.entity({
      ...entity("hostRemark", { entityType: text, entityId: text }),
      parentRef: {
        entityTypeField: "entityType",
        entityIdField: "entityId",
        allowedTypes: ["host"],
      },
    });
  });
  const maps = collectEntityRowReadMaps(registry);
  expect(maps.get("hostRemark")).toEqual({});
  expect(maps.get("host-remark")).toEqual({});
  expect(maps.has("host")).toBe(false);
});

describe("a dispatchOnly query's access rule grants the row gates but no live signals", () => {
  const auditor = createTestUser({ id: 3, roles: ["Auditor"] });
  const member = createTestUser({ id: 4, roles: ["User"] });
  const lookup: Query = {
    name: "thing:lookup",
    access: { roles: ["Auditor"] },
    dispatchOnly: true,
  };

  test("its roles read the entity, a role named by no query does not", () => {
    const registry = demoRegistry(lookup);
    expect(hostRoleAllowsRead(registry, "thing", auditor)).toBe(true);
    expect(hostRoleAllowsRead(registry, "thing", member)).toBe(false);
  });

  test("its roles open no live signals, a regular query's roles do", () => {
    expect(collectEntityReadAccess(demoRegistry(lookup)).get("thing")).toBeUndefined();
    const withRegular = demoRegistry({ name: "thing:list", access: { roles: ["User"] } }, lookup);
    const signalRules = collectEntityReadAccess(withRegular).get("thing") ?? [];
    expect(signalRules.some((rule) => hasAccess(member, rule))).toBe(true);
    expect(signalRules.some((rule) => hasAccess(auditor, rule))).toBe(false);
  });

  test("a dispatchOnly detail query opens the record for its roles only", () => {
    const registry = demoRegistry({ ...lookup, name: "thing:detail" });
    const detailRule = collectEntityDetailAccess(registry).get("thing");
    expect(detailRule).toBeDefined();
    expect(hasAccess(auditor, detailRule)).toBe(true);
    expect(hasAccess(member, detailRule)).toBe(false);
  });
});
