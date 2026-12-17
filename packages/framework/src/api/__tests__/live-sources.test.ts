import { describe, expect, test } from "bun:test";
import type { AccessRule } from "@cosmicdrift/kumiko-types/handlers";
import * as z from "zod";
import { table as pgTable, text as pgText, uuid as pgUuid } from "../../db/dialect.ts";
import { defineUnmanagedTable } from "../../db/entity-table-meta.ts";
import { defineFeature } from "../../engine/define-feature.ts";
import { createEntity, createTextField } from "../../engine/factories.ts";
import { projectQueryLiveEntities } from "../../engine/project-query-live-entities.ts";
import { createRegistry } from "../../engine/registry.ts";
import { collectAnonymousLiveEntities } from "../anonymous-live-entities.ts";
import {
  collectEntityQueryAccess,
  collectEntityReadAccess,
  collectEntityRowReadMaps,
} from "../entity-read-access.ts";

const summaryTable = pgTable("read_live_sources_summary", {
  id: pgUuid("id").primaryKey(),
  label: pgText("label").notNull(),
});

const thingEntity = createEntity({
  name: "thing",
  table: "live_sources_things",
  fields: { name: createTextField({ personal: false, reason: "test_fixture" }) },
});

type QueryDeclaration = {
  readonly name: string;
  readonly access: AccessRule;
  readonly liveSources?: readonly string[];
  readonly liveIfMounted?: readonly string[];
  readonly dispatchOnly?: true;
};

// The registered MSP name is the qualified one; read it back from the registry once built.
const SUMMARY_SOURCE = "demo:projection:summary";

function registryWith(queries: readonly QueryDeclaration[]) {
  const feature = defineFeature("demo", (r) => {
    r.entity(thingEntity);
    r.multiStreamProjection({
      name: "summary",
      table: summaryTable,
      apply: { "thing.created": async () => {} },
    });
    for (const query of queries) {
      r.queryHandler({
        name: query.name,
        schema: z.object({}),
        handler: async () => ({}),
        access: query.access,
        ...(query.liveSources && { liveSources: query.liveSources }),
        ...(query.liveIfMounted && { liveIfMounted: query.liveIfMounted }),
        ...(query.dispatchOnly && { dispatchOnly: true }),
      });
    }
  });
  return createRegistry([feature]);
}

describe("liveSources boot validation", () => {
  test("the registered multi-stream projection name is the one the registry knows", () => {
    const registry = registryWith([]);
    expect([...registry.getAllMultiStreamProjections().keys()]).toContain(SUMMARY_SOURCE);
  });

  test("a registered multi-stream projection name is accepted", () => {
    expect(() =>
      registryWith([
        { name: "total", access: { roles: ["Admin"] }, liveSources: [SUMMARY_SOURCE] },
      ]),
    ).not.toThrow();
  });

  test("boot fails when liveSources names nothing registered", () => {
    expect(() =>
      registryWith([
        { name: "total", access: { roles: ["Admin"] }, liveSources: ["summary-typo"] },
      ]),
    ).toThrow(/demo:query:total.*liveSources "summary-typo"/);
  });

  test("liveIfMounted counts registered names and skips the ones of a feature left out", () => {
    const registry = registryWith([
      {
        name: "total",
        access: { roles: ["Admin"] },
        liveIfMounted: ["thing", SUMMARY_SOURCE, "ticket-of-another-feature"],
      },
    ]);
    expect(projectQueryLiveEntities(registry, "demo")).toEqual({
      "demo:query:total": ["thing", SUMMARY_SOURCE],
    });
    expect(collectEntityReadAccess(registry).get(SUMMARY_SOURCE)).toEqual([{ roles: ["Admin"] }]);
  });

  test("a stream without an entity that feeds an inline projection counts as a source", () => {
    const feature = defineFeature("demo", (r) => {
      const started = r.defineEvent("subscription-started", z.object({}), { piiFields: "none" });
      r.projection({
        name: "plan",
        source: "subscription",
        table: summaryTable,
        apply: { [started.name]: async () => {} },
      });
      r.queryHandler({
        name: "plan",
        schema: z.object({}),
        handler: async () => ({}),
        access: { roles: ["Admin"] },
        liveIfMounted: ["subscription", "payment"],
      });
    });
    const registry = createRegistry([feature]);
    expect(projectQueryLiveEntities(registry, "demo")).toEqual({
      "demo:query:plan": ["subscription"],
    });
    expect(collectEntityReadAccess(registry).get("subscription")).toEqual([{ roles: ["Admin"] }]);
    // No row rule exists for the stream, so no role counts as reading every row of it.
    expect(collectEntityRowReadMaps(registry).get("subscription")).toEqual({});
  });

  test("boot fails when a source name equals an entity name", () => {
    const clashingTable = defineUnmanagedTable({
      tableName: "thing",
      tenancy: "global",
      columns: [{ name: "id", pgType: "uuid", notNull: true, primaryKey: true }],
    });
    const feature = defineFeature("demo", (r) => {
      r.entity(thingEntity);
      r.storeTable(clashingTable, {
        reason: "collision fixture: store table named like an entity",
      });
      r.queryHandler({
        name: "total",
        schema: z.object({}),
        handler: async () => ({}),
        access: { roles: ["Admin"] },
        liveSources: ["thing"],
      });
    });
    expect(() => collectEntityReadAccess(createRegistry([feature]))).toThrow(
      /Live source "thing" collides/,
    );
  });
});

describe("liveSources access collection", () => {
  test("a source name opens the declaring query's access under that exact name", () => {
    const registry = registryWith([
      { name: "total", access: { roles: ["Admin"] }, liveSources: [SUMMARY_SOURCE] },
    ]);
    expect(collectEntityReadAccess(registry).get(SUMMARY_SOURCE)).toEqual([{ roles: ["Admin"] }]);
  });

  test("a dispatchOnly query opens no source signal", () => {
    const registry = registryWith([
      {
        name: "total",
        access: { roles: ["Admin"] },
        liveSources: [SUMMARY_SOURCE],
        dispatchOnly: true,
      },
    ]);
    expect(collectEntityReadAccess(registry).has(SUMMARY_SOURCE)).toBe(false);
  });

  test("sources never count as entity query access", () => {
    const registry = registryWith([
      { name: "total", access: { roles: ["Admin"] }, liveSources: [SUMMARY_SOURCE] },
    ]);
    expect(collectEntityQueryAccess(registry).has(SUMMARY_SOURCE)).toBe(false);
  });

  test("an anonymously callable query opens its source to anonymous connections", () => {
    const registry = registryWith([
      { name: "total", access: { roles: ["anonymous"] }, liveSources: [SUMMARY_SOURCE] },
    ]);
    expect([...collectAnonymousLiveEntities(registry)]).toContain(SUMMARY_SOURCE);
  });

  test("a signed-in only query does not open its source to anonymous connections", () => {
    const registry = registryWith([
      { name: "total", access: { roles: ["Admin"] }, liveSources: [SUMMARY_SOURCE] },
    ]);
    expect(collectAnonymousLiveEntities(registry).has(SUMMARY_SOURCE)).toBe(false);
  });

  test("the schema projection lists the source next to the live entities", () => {
    const registry = registryWith([
      { name: "total", access: { roles: ["Admin"] }, liveSources: [SUMMARY_SOURCE] },
    ]);
    expect(projectQueryLiveEntities(registry, "demo")["demo:query:total"]).toEqual([
      SUMMARY_SOURCE,
    ]);
  });
});
