// Boot guard for the tenant-handover transfer graph. The shapes
// checked here would otherwise leave rows behind in the source tenant at
// handover time, which is the silent partial move this prevents.
// Scoped to `transferable: true`, so a consumer that has the shape but never
// hands the entity over keeps booting.

import { describe, expect, test } from "bun:test";
import type { FeatureRegistrar } from "@cosmicdrift/kumiko-types/feature-registrar";
import type { EntityDefinition } from "@cosmicdrift/kumiko-types/fields";
import { AGGREGATE_TRANSFERRED_EVENT_TYPE } from "../../../crypto/system-event-pii.ts";
import { buildEntityTable } from "../../../db/table-builder.ts";
import { defineFeature } from "../../define-feature.ts";
import { createEntity, createTextField } from "../../factories.ts";
import type { FeatureDefinition } from "../../types/index.ts";

import { MAX_TRANSFER_DEPTH, validateTransferGraph } from "../transfer-graph.ts";

const textField = () => createTextField({ personal: false, reason: "technical_reference" });

function entity(opts: {
  readonly references?: Readonly<
    Record<string, { entity: string; multiple?: true; handover?: "stay" }>
  >;
  readonly parentRefTo?: readonly string[];
  readonly transferable?: boolean;
}): EntityDefinition {
  const references = Object.fromEntries(
    Object.entries(opts.references ?? {}).map(([field, ref]) => [
      field,
      {
        type: "reference" as const,
        entity: ref.entity,
        ...(ref.multiple && { multiple: true }),
        ...(ref.handover && { handover: ref.handover }),
      },
    ]),
  );
  return createEntity({
    table: "graph_rows",
    ...(opts.transferable !== false && { transferable: true }),
    ...(opts.parentRefTo && {
      parentRef: {
        entityTypeField: "hostType",
        entityIdField: "hostId",
        allowedTypes: opts.parentRefTo,
      },
    }),
    fields: {
      ...references,
      ...(opts.parentRefTo && { hostType: textField(), hostId: textField() }),
      label: textField(),
    },
    name: "run",
  });
}

function validate(entities: Readonly<Record<string, EntityDefinition>>): void {
  const feature = defineFeature("graph", (r) => {
    for (const [name, def] of Object.entries(entities)) r.entity({ ...def, name });
  });
  const featureMap: ReadonlyMap<string, FeatureDefinition> = new Map([[feature.name, feature]]);
  validateTransferGraph(feature, featureMap);
}

// e0 <- e1 <- ... <- e<edges>, each referencing the one before it.
function chainOf(
  edges: number,
  rest: (i: number) => { readonly transferable?: boolean; readonly handover?: "stay" } = () => ({}),
  prefix = "",
): Record<string, EntityDefinition> {
  const chain: Record<string, EntityDefinition> = { e0: entity({}) };
  for (let i = 1; i <= edges; i++) {
    const { handover, transferable } = rest(i);
    chain[`e${i}`] = entity({
      references: {
        parentId: { entity: `${prefix}e${i - 1}`, ...(handover && { handover }) },
      },
      ...(transferable === false && { transferable }),
    });
  }
  return chain;
}

const run = () => entity({});
const bulk = (ref: { handover?: "stay" } = {}, transferable?: false) =>
  entity({
    references: { runIds: { entity: "run", multiple: true, ...ref } },
    ...(transferable === false && { transferable }),
  });
const DEPTH_ERROR = /deeper than the 5-level limit.*e0 -> e1/s;

describe("validateTransferGraph", () => {
  // Multiple references are only rejected where a handover would hit them: boot-rejecting every
  // one would break consumers who never hand that entity over. The mover runs MAX_TRANSFER_DEPTH
  // rounds of one hop each, so exactly that many edges must still boot.
  test.each<[string, Record<string, EntityDefinition>]>([
    [
      "a nested reference chain within the depth limit",
      {
        run: run(),
        campaign: entity({ references: { runId: { entity: "run" } } }),
        channelText: entity({ references: { campaignId: { entity: "campaign" } } }),
      },
    ],
    [
      "a multiple reference when the entity is not transferable",
      { run: run(), bulk: bulk({}, false) },
    ],
    [
      "a multiple reference to a non-transferable lookup",
      {
        tag: entity({ transferable: false }),
        campaign: entity({ references: { tagIds: { entity: "tag", multiple: true } } }),
      },
    ],
    ["a chain of exactly the maximum depth", chainOf(MAX_TRANSFER_DEPTH)],
    [
      "a long chain broken by a reference marked handover: stay",
      chainOf(7, (i) => (i === 3 ? { handover: "stay" } : {})),
    ],
    [
      "a multiple reference marked handover: stay",
      { run: run(), bulk: bulk({ handover: "stay" }) },
    ],
    [
      "a reference cycle, without reporting false depth",
      {
        a: entity({ references: { bId: { entity: "b" } } }),
        b: entity({ references: { aId: { entity: "a" } } }),
      },
    ],
  ])("accepts %s", (_case, entities) => {
    expect(() => validate(entities)).not.toThrow();
  });

  test("rejects a multiple reference on a transferable entity", () => {
    expect(() => validate({ run: run(), bulk: bulk() })).toThrow(
      /multiple reference field "runIds"/,
    );
  });

  // Feature-prefixed targets ("<feature>:<entity>") must resolve like unprefixed ones, or a
  // prefixed chain would silently never trip the limit.
  test.each<[string, Record<string, EntityDefinition>]>([
    ["one edge past the limit", chainOf(MAX_TRANSFER_DEPTH + 1)],
    ["far deeper than the limit", chainOf(7)],
    [
      "of feature-prefixed reference targets past the limit",
      chainOf(MAX_TRANSFER_DEPTH + 1, undefined, "graph:"),
    ],
  ])("rejects a chain %s and names the path", (_case, entities) => {
    expect(() => validate(entities)).toThrow(DEPTH_ERROR);
  });

  // The mover hops through a non-transferable entity before it fails the claim,
  // so the boot limit has to count it too: both measure the same graph.
  test("counts a non-transferable intermediate node and a parentRef leaf into the chain", () => {
    const chain = chainOf(MAX_TRANSFER_DEPTH - 1, (i) => ({ transferable: i !== 3 }));
    chain["photo"] = entity({ parentRefTo: [`e${MAX_TRANSFER_DEPTH - 1}`] });
    expect(() => validate(chain)).not.toThrow();

    chain["extra"] = entity({ references: { parentId: { entity: `e${MAX_TRANSFER_DEPTH - 1}` } } });
    chain["photo"] = entity({ parentRefTo: ["extra"] });
    expect(() => validate(chain)).toThrow(/deeper than the 5-level limit.*e0 -> e1 -> e2 -> e3/s);
  });
});

const labelled = (name: string, table: string) =>
  createEntity({ name, table, fields: { label: textField() } });

function validateGraph(setup: (r: FeatureRegistrar<"graph">) => void): void {
  const feature = defineFeature("graph", setup);
  validateTransferGraph(feature, new Map([[feature.name, feature]]));
}

describe("validateTransferGraph: projections fed by a transferable entity", () => {
  function validateProjection(sourceTransferable: boolean, onEntityTable: boolean): void {
    const source = entity({ transferable: sourceTransferable });
    const summary = labelled("runSummary", "run_summaries");
    validateGraph((r) => {
      r.entity(source);
      r.projection({
        name: "run-summary",
        source: "run",
        table: buildEntityTable(onEntityTable ? source : summary),
        apply: { "run.created": async () => {} },
      });
    });
  }

  test("rejects a projection that writes a transferable entity's events into another table", () => {
    expect(() => validateProjection(true, false)).toThrow(
      /transferable entity "run" but writes into "run_summaries"/,
    );
  });

  test.each<[string, boolean, boolean]>([
    ["a projection on the transferable entity's own table", true, true],
    ["a side projection of an entity that is not transferable", false, false],
  ])("accepts %s", (_case, sourceTransferable, onEntityTable) => {
    expect(() => validateProjection(sourceTransferable, onEntityTable)).not.toThrow();
  });
});

describe("validateTransferGraph: multi-stream projections fed by a transferable entity", () => {
  type MultiStream = {
    readonly sourceTransferable: boolean;
    readonly withTable: boolean;
    readonly crossTenant?: { readonly withTransferredApply: boolean };
  };

  function validateMultiStream(opts: MultiStream): void {
    const rollup = labelled("runRollup", "run_rollups");
    validateGraph((r) => {
      r.entity(entity({ transferable: opts.sourceTransferable }));
      r.multiStreamProjection({
        name: "run-rollup",
        ...(opts.withTable && { table: buildEntityTable(rollup) }),
        ...(opts.crossTenant && {
          crossTenant: {
            targetTenant: "00000000-0000-4000-8000-0000000000f0",
            reason: "operator figures per tenant",
          },
        }),
        apply: {
          "run.created": async () => {},
          ...(opts.crossTenant?.withTransferredApply && {
            [AGGREGATE_TRANSFERRED_EVENT_TYPE]: async () => {},
          }),
        },
      });
    });
  }

  test.each<[string, MultiStream]>([
    [
      "a crossTenant projection that applies the aggregate-transferred event",
      { sourceTransferable: true, withTable: true, crossTenant: { withTransferredApply: true } },
    ],
    ["a multi-stream projection without a table", { sourceTransferable: true, withTable: false }],
    [
      "a table-backed multi-stream projection of an entity that is not transferable",
      { sourceTransferable: false, withTable: true },
    ],
  ])("accepts %s", (_case, opts) => {
    expect(() => validateMultiStream(opts)).not.toThrow();
  });

  test.each<[string, MultiStream, RegExp]>([
    [
      "a crossTenant projection of a transferable entity without a transferred apply",
      { sourceTransferable: true, withTable: true, crossTenant: { withTransferredApply: false } },
      /declares crossTenant.*no apply for "kumiko:system:aggregate.transferred"/,
    ],
    [
      "a table-backed multi-stream projection of a transferable entity",
      { sourceTransferable: true, withTable: true },
      /multi-stream projection "run-rollup".*transferable entity "run"/,
    ],
  ])("rejects %s", (_case, opts, message) => {
    expect(() => validateMultiStream(opts)).toThrow(message);
  });
});

describe("validateTransferGraph: tenant-keyed personal fields", () => {
  type Field = ReturnType<typeof createTextField>;
  const validateWith = (field: Field, transferable: boolean) =>
    validateGraph((r) => {
      r.entity(
        createEntity({
          name: "run",
          table: "pii_runs",
          ...(transferable && { transferable: true }),
          fields: { contact: field },
        }),
      );
    });
  const tenantField = () => createTextField({ personal: "tenant", find: "none" });

  test.each<[string, Field, RegExp]>([
    ['personal "tenant"', tenantField(), /field "contact" is encrypted under the tenant key/],
    [
      'an owner reference with whenAbsent "tenant"',
      createTextField({ personal: { of: "ownerId", whenAbsent: "tenant" }, find: "none" }),
      /transfer|tenant key/,
    ],
  ])("rejects %s on a transferable entity", (_case, field, message) => {
    expect(() => validateWith(field, true)).toThrow(message);
  });

  test.each<[string, Field, boolean]>([
    ['"self" on a transferable entity', createTextField({ personal: "self", find: "none" }), true],
    ['"tenant" on an entity that is not transferable', tenantField(), false],
  ])("accepts personal %s", (_case, field, transferable) => {
    expect(() => validateWith(field, transferable)).not.toThrow();
  });
});
