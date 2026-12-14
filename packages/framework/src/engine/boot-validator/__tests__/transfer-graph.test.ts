// Boot guard for the tenant-handover transfer graph. The shapes
// checked here would otherwise leave rows behind in the source tenant at
// handover time, which is the silent partial move this prevents.
// Scoped to `transferable: true`, so a consumer that has the shape but never
// hands the entity over keeps booting.

import { describe, expect, test } from "bun:test";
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

describe("validateTransferGraph", () => {
  test("accepts a nested reference chain within the depth limit", () => {
    expect(() =>
      validate({
        run: entity({}),
        campaign: entity({ references: { runId: { entity: "run" } } }),
        channelText: entity({ references: { campaignId: { entity: "campaign" } } }),
      }),
    ).not.toThrow();
  });

  test("rejects a multiple reference on a transferable entity", () => {
    expect(() =>
      validate({
        run: entity({}),
        bulk: entity({ references: { runIds: { entity: "run", multiple: true } } }),
      }),
    ).toThrow(/multiple reference field "runIds"/);
  });

  // The narrow scope is the point: boot-rejecting every multiple reference
  // would break consumers who never hand that entity over.
  test("leaves a multiple reference alone when the entity is not transferable", () => {
    expect(() =>
      validate({
        run: entity({}),
        bulk: entity({
          references: { runIds: { entity: "run", multiple: true } },
          transferable: false,
        }),
      }),
    ).not.toThrow();
  });

  test("leaves a multiple reference to a non-transferable lookup alone", () => {
    expect(() =>
      validate({
        tag: entity({ transferable: false }),
        campaign: entity({ references: { tagIds: { entity: "tag", multiple: true } } }),
      }),
    ).not.toThrow();
  });

  // The boundary the mover actually draws: it runs MAX_TRANSFER_DEPTH rounds of
  // one hop each, so 5 edges (6 entities) still move as one graph and the
  // validator must not reject them. Off by one here and a supported schema
  // stops booting.
  test("accepts a chain of exactly the maximum depth", () => {
    const chain: Record<string, EntityDefinition> = { e0: entity({}) };
    for (let i = 1; i <= MAX_TRANSFER_DEPTH; i++) {
      chain[`e${i}`] = entity({ references: { parentId: { entity: `e${i - 1}` } } });
    }

    expect(() => validate(chain)).not.toThrow();
  });

  test("rejects a chain one edge past the limit and names the path", () => {
    const chain: Record<string, EntityDefinition> = { e0: entity({}) };
    for (let i = 1; i <= MAX_TRANSFER_DEPTH + 1; i++) {
      chain[`e${i}`] = entity({ references: { parentId: { entity: `e${i - 1}` } } });
    }

    expect(() => validate(chain)).toThrow(/deeper than the 5-level limit.*e0 -> e1/s);
  });

  test("rejects a chain far deeper than the limit and names the path", () => {
    const chain: Record<string, EntityDefinition> = { e0: entity({}) };
    for (let i = 1; i <= 7; i++) {
      chain[`e${i}`] = entity({ references: { parentId: { entity: `e${i - 1}` } } });
    }

    expect(() => validate(chain)).toThrow(/deeper than the 5-level limit.*e0 -> e1/s);
  });

  // The mover hops through a non-transferable entity before it fails the claim,
  // so the boot limit has to count it too: both measure the same graph.
  test("counts a non-transferable intermediate node and a parentRef leaf into the chain", () => {
    const chain: Record<string, EntityDefinition> = { e0: entity({}) };
    for (let i = 1; i <= MAX_TRANSFER_DEPTH - 1; i++) {
      chain[`e${i}`] = entity({
        references: { parentId: { entity: `e${i - 1}` } },
        ...(i === 3 && { transferable: false }),
      });
    }
    chain["photo"] = entity({ parentRefTo: [`e${MAX_TRANSFER_DEPTH - 1}`] });
    expect(() => validate(chain)).not.toThrow();

    chain["extra"] = entity({ references: { parentId: { entity: `e${MAX_TRANSFER_DEPTH - 1}` } } });
    chain["photo"] = entity({ parentRefTo: ["extra"] });
    expect(() => validate(chain)).toThrow(/deeper than the 5-level limit.*e0 -> e1 -> e2 -> e3/s);
  });

  test("does not walk a reference marked handover: stay", () => {
    const chain: Record<string, EntityDefinition> = { e0: entity({}) };
    for (let i = 1; i <= 7; i++) {
      chain[`e${i}`] = entity({
        references: {
          parentId: { entity: `e${i - 1}`, ...(i === 3 && { handover: "stay" as const }) },
        },
      });
    }

    expect(() => validate(chain)).not.toThrow();
  });

  test("leaves a multiple reference marked handover: stay alone", () => {
    expect(() =>
      validate({
        run: entity({}),
        bulk: entity({
          references: { runIds: { entity: "run", multiple: true, handover: "stay" } },
        }),
      }),
    ).not.toThrow();
  });

  // A feature-prefixed reference target ("<feature>:<entity>") must resolve
  // to the same entity name as an unprefixed one, or a chain built entirely
  // out of prefixed refs would silently never trip the depth limit.
  test("counts a chain of feature-prefixed reference targets into the depth limit", () => {
    const chain: Record<string, EntityDefinition> = { e0: entity({}) };
    for (let i = 1; i <= MAX_TRANSFER_DEPTH + 1; i++) {
      chain[`e${i}`] = entity({ references: { parentId: { entity: `graph:e${i - 1}` } } });
    }

    expect(() => validate(chain)).toThrow(/deeper than the 5-level limit.*e0 -> e1/s);
  });

  test("terminates on a reference cycle instead of reporting false depth", () => {
    expect(() =>
      validate({
        a: entity({ references: { bId: { entity: "b" } } }),
        b: entity({ references: { aId: { entity: "a" } } }),
      }),
    ).not.toThrow();
  });
});

describe("validateTransferGraph: projections fed by a transferable entity", () => {
  function validateProjection(opts: {
    readonly sourceTransferable: boolean;
    readonly onEntityTable: boolean;
  }): void {
    const run = entity({ transferable: opts.sourceTransferable });
    const summary = createEntity({
      name: "runSummary",
      table: "run_summaries",
      fields: { label: textField() },
    });
    const feature = defineFeature("graph", (r) => {
      r.entity(run);
      r.projection({
        name: "run-summary",
        source: "run",
        table: opts.onEntityTable ? buildEntityTable(run) : buildEntityTable(summary),
        apply: { "run.created": async () => {} },
      });
    });
    validateTransferGraph(feature, new Map([[feature.name, feature]]));
  }

  test("rejects a projection that writes a transferable entity's events into another table", () => {
    expect(() => validateProjection({ sourceTransferable: true, onEntityTable: false })).toThrow(
      /transferable entity "run" but writes into "run_summaries"/,
    );
  });

  test("accepts a projection on the transferable entity's own table", () => {
    expect(() =>
      validateProjection({ sourceTransferable: true, onEntityTable: true }),
    ).not.toThrow();
  });

  test("accepts a side projection of an entity that is not transferable", () => {
    expect(() =>
      validateProjection({ sourceTransferable: false, onEntityTable: false }),
    ).not.toThrow();
  });
});

describe("validateTransferGraph: multi-stream projections fed by a transferable entity", () => {
  function validateMultiStream(opts: {
    readonly sourceTransferable: boolean;
    readonly withTable: boolean;
    readonly crossTenant?: { readonly withTransferredApply: boolean };
  }): void {
    const run = entity({ transferable: opts.sourceTransferable });
    const rollup = createEntity({
      name: "runRollup",
      table: "run_rollups",
      fields: { label: textField() },
    });
    const feature = defineFeature("graph", (r) => {
      r.entity(run);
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
    validateTransferGraph(feature, new Map([[feature.name, feature]]));
  }

  test("accepts a crossTenant projection that applies the aggregate-transferred event", () => {
    expect(() =>
      validateMultiStream({
        sourceTransferable: true,
        withTable: true,
        crossTenant: { withTransferredApply: true },
      }),
    ).not.toThrow();
  });

  test("rejects a crossTenant projection of a transferable entity without a transferred apply", () => {
    expect(() =>
      validateMultiStream({
        sourceTransferable: true,
        withTable: true,
        crossTenant: { withTransferredApply: false },
      }),
    ).toThrow(/declares crossTenant.*no apply for "kumiko:system:aggregate.transferred"/);
  });

  test("rejects a table-backed multi-stream projection of a transferable entity", () => {
    expect(() => validateMultiStream({ sourceTransferable: true, withTable: true })).toThrow(
      /multi-stream projection "run-rollup".*transferable entity "run"/,
    );
  });

  test("accepts a multi-stream projection without a table", () => {
    expect(() => validateMultiStream({ sourceTransferable: true, withTable: false })).not.toThrow();
  });

  test("accepts a table-backed multi-stream projection of an entity that is not transferable", () => {
    expect(() => validateMultiStream({ sourceTransferable: false, withTable: true })).not.toThrow();
  });
});

describe("validateTransferGraph: tenant-keyed personal fields", () => {
  function validateWith(field: ReturnType<typeof createTextField>, transferable: boolean): void {
    const feature = defineFeature("graph", (r) => {
      r.entity(
        createEntity({
          name: "run",
          table: "pii_runs",
          ...(transferable && { transferable: true }),
          fields: { contact: field },
        }),
      );
    });
    validateTransferGraph(feature, new Map([[feature.name, feature]]));
  }

  test('rejects personal "tenant" on a transferable entity', () => {
    expect(() => validateWith(createTextField({ personal: "tenant", find: "none" }), true)).toThrow(
      /field "contact" is encrypted under the tenant key/,
    );
  });

  test('rejects an owner reference with whenAbsent "tenant" on a transferable entity', () => {
    expect(() =>
      validateWith(
        createTextField({ personal: { of: "ownerId", whenAbsent: "tenant" }, find: "none" }),
        true,
      ),
    ).toThrow(/transfer|tenant key/);
  });

  test('accepts personal "self" on a transferable entity', () => {
    expect(() =>
      validateWith(createTextField({ personal: "self", find: "none" }), true),
    ).not.toThrow();
  });

  test('accepts personal "tenant" on an entity that is not transferable', () => {
    expect(() =>
      validateWith(createTextField({ personal: "tenant", find: "none" }), false),
    ).not.toThrow();
  });
});
