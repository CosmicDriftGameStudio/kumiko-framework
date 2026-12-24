// The shapes checked here would leave rows behind in the source tenant at handover time: a silent
// partial move. Scoped to `transferable: true`, so a consumer that has the shape but never hands
// the entity over keeps booting.
import { describe, expect, test } from "bun:test";
import type { FeatureRegistrar } from "@cosmicdrift/kumiko-types/feature-registrar";
import type { EntityDefinition } from "@cosmicdrift/kumiko-types/fields";
import { AGGREGATE_TRANSFERRED_EVENT_TYPE } from "../../../crypto/system-event-pii.ts";
import { buildEntityTable } from "../../../db/table-builder.ts";
import { defineFeature } from "../../define-feature.ts";
import { createEntity, createTextField } from "../../factories.ts";
import { MAX_TRANSFER_DEPTH, validateTransferGraph } from "../transfer-graph.ts";

type Fields = EntityDefinition["fields"];

const textField = () => createTextField({ personal: false, reason: "technical_reference" });
const label = { label: textField() };
const entity = (fields: Fields = {}, rest: Partial<EntityDefinition> = { transferable: true }) =>
  createEntity({ name: "run", table: "graph_rows", fields: { ...label, ...fields }, ...rest });
const ref = (target: string, rest: { multiple?: true; handover?: "stay" } = {}) => ({
  type: "reference" as const,
  entity: target,
  ...rest,
});
const LOOKUP = { transferable: false };

const checking = (setup: (r: FeatureRegistrar<"graph">) => void) => () => {
  const feature = defineFeature("graph", setup);
  validateTransferGraph(feature, new Map([[feature.name, feature]]));
};
const graph = (entities: Readonly<Record<string, EntityDefinition>>) =>
  checking((r) => {
    for (const [name, definition] of Object.entries(entities)) r.entity({ ...definition, name });
  });

type Link = { readonly transferable?: boolean; readonly handover?: "stay" };
/** e0 <- e1 <- ... <- e<edges>, each referencing the one before it. */
function chainOf(edges: number, linkAt: (edge: number) => Link = () => ({}), prefix = "") {
  const chain: Record<string, EntityDefinition> = { e0: entity() };
  for (let edge = 1; edge <= edges; edge++) {
    const { handover, transferable = true } = linkAt(edge);
    const parentId = ref(`${prefix}e${edge - 1}`, handover && { handover });
    chain[`e${edge}`] = entity({ parentId }, { transferable });
  }
  return chain;
}

const run = entity();
const runIds = ref("run", { multiple: true });

describe("validateTransferGraph", () => {
  // The mover runs MAX_TRANSFER_DEPTH rounds of one hop each, so exactly that many edges boot.
  test.each<[string, () => void]>([
    [
      "a nested reference chain within the depth limit",
      graph({
        run,
        campaign: entity({ runId: ref("run") }),
        channelText: entity({ campaignId: ref("campaign") }),
      }),
    ],
    [
      "a multiple reference when the entity is not transferable",
      graph({ run, bulk: entity({ runIds }, LOOKUP) }),
    ],
    [
      "a multiple reference to a non-transferable lookup",
      graph({
        tag: entity({}, LOOKUP),
        campaign: entity({ tagIds: ref("tag", { multiple: true }) }),
      }),
    ],
    ["a chain of exactly the maximum depth", graph(chainOf(MAX_TRANSFER_DEPTH))],
    [
      "a long chain broken by a reference marked handover: stay",
      graph(chainOf(7, (edge) => (edge === 3 ? { handover: "stay" } : {}))),
    ],
    [
      "a multiple reference marked handover: stay",
      graph({ run, bulk: entity({ runIds: { ...runIds, handover: "stay" } }) }),
    ],
    [
      "a reference cycle, without reporting false depth",
      graph({ a: entity({ bId: ref("b") }), b: entity({ aId: ref("a") }) }),
    ],
  ])("accepts %s", (_case, check) => {
    expect(check).not.toThrow();
  });

  test("rejects a multiple reference on a transferable entity", () => {
    expect(graph({ run, bulk: entity({ runIds }) })).toThrow(/multiple reference field "runIds"/);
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
    expect(graph(entities)).toThrow(/deeper than the 5-level limit.*e0 -> e1/s);
  });

  // The mover hops through a non-transferable entity before it fails the claim,
  // so the boot limit has to count it too: both measure the same graph.
  test("counts a non-transferable intermediate node and a parentRef leaf into the chain", () => {
    const photoOf = (host: string) =>
      entity(
        { hostType: textField(), hostId: textField() },
        {
          transferable: true,
          parentRef: { entityTypeField: "hostType", entityIdField: "hostId", allowedTypes: [host] },
        },
      );
    const last = `e${MAX_TRANSFER_DEPTH - 1}`;
    const chain = chainOf(MAX_TRANSFER_DEPTH - 1, (edge) => ({ transferable: edge !== 3 }));
    expect(graph({ ...chain, photo: photoOf(last) })).not.toThrow();

    const extra = entity({ parentId: ref(last) });
    expect(graph({ ...chain, photo: photoOf("extra"), extra })).toThrow(
      /deeper than the 5-level limit.*e0 -> e1 -> e2 -> e3/s,
    );
  });
});

describe("validateTransferGraph: projections fed by a transferable entity", () => {
  type Table = ReturnType<typeof buildEntityTable>;
  const sideTable = buildEntityTable(
    createEntity({ name: "runSummary", table: "run_summaries", fields: label }),
  );
  const projection = (source: EntityDefinition, table: Table = sideTable) =>
    checking((r) => {
      r.entity(source);
      const apply = { "run.created": async () => {} };
      r.projection({ name: "run-summary", source: "run", table, apply });
    });

  type MultiStream = Parameters<FeatureRegistrar<"graph">["multiStreamProjection"]>[0];
  const multiStream = (source: EntityDefinition, rest: Partial<MultiStream>) =>
    checking((r) => {
      r.entity(source);
      r.multiStreamProjection({
        name: "run-rollup",
        apply: { "run.created": async () => {} },
        ...rest,
      });
    });
  const crossTenant = {
    targetTenant: "00000000-0000-4000-8000-0000000000f0",
    reason: "operator figures per tenant",
  } as const;
  const withTransferred = {
    "run.created": async () => {},
    [AGGREGATE_TRANSFERRED_EVENT_TYPE]: async () => {},
  };

  test.each<[RegExp, () => void]>([
    [/transferable entity "run" but writes into "run_summaries"/, projection(run)],
    [
      /declares crossTenant.*no apply for "kumiko:system:aggregate.transferred"/,
      multiStream(run, { table: sideTable, crossTenant }),
    ],
    [
      /multi-stream projection "run-rollup".*transferable entity "run"/,
      multiStream(run, { table: sideTable }),
    ],
  ])("rejects %p", (message, check) => {
    expect(check).toThrow(message);
  });

  test.each<[string, () => void]>([
    ["a projection on the entity's own table", projection(run, buildEntityTable(run))],
    ["a side projection of a non-transferable entity", projection(entity({}, LOOKUP))],
    [
      "a crossTenant projection that applies the aggregate-transferred event",
      multiStream(run, { table: sideTable, crossTenant, apply: withTransferred }),
    ],
    ["a multi-stream projection without a table", multiStream(run, {})],
    [
      "a table-backed multi-stream projection of a non-transferable entity",
      multiStream(entity({}, LOOKUP), { table: sideTable }),
    ],
  ])("accepts %s", (_case, check) => {
    expect(check).not.toThrow();
  });
});

describe("validateTransferGraph: tenant-keyed personal fields", () => {
  const tenant = createTextField({ personal: "tenant", find: "none" });
  const ownerOrTenant = createTextField({
    personal: { of: "ownerId", whenAbsent: "tenant" },
    find: "none",
  });

  test.each([
    ['personal "tenant"', tenant],
    ['an owner reference with whenAbsent "tenant"', ownerOrTenant],
  ])("rejects %s on a transferable entity", (_case, contact) => {
    expect(graph({ run: entity({ contact }) })).toThrow(
      /field "contact" is encrypted under the tenant key/,
    );
  });

  test('accepts personal "self", and "tenant" on an entity that is not transferable', () => {
    const contact = createTextField({ personal: "self", find: "none" });
    expect(graph({ run: entity({ contact }) })).not.toThrow();
    expect(graph({ run: entity({ contact: tenant }, LOOKUP) })).not.toThrow();
  });
});
