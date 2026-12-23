// Adjacency resolution alone — the traversal
// and its depth limit live in the mover now and are covered end-to-end in
// claim.integration.test.ts. What matters here is that every declared edge is
// reported against the right parent type, and that the shapes the mover must
// never see are filtered out.

import { describe, expect, test } from "bun:test";
import {
  createEntity,
  createTextField,
  type EntityDefinition,
  findOverDeepTransferChain,
  type Registry,
  resolveEntityTransferAdjacency,
} from "@cosmicdrift/kumiko-framework/engine";
import { resolveTransferAdjacency, type TransferAdjacency } from "../transfer-graph.ts";

function entity(opts: {
  readonly references?: Readonly<Record<string, string>>;
  readonly stayReferences?: readonly string[];
  readonly parentRefTo?: readonly string[];
  readonly transferable?: boolean;
}): EntityDefinition {
  const references = Object.fromEntries(
    Object.entries(opts.references ?? {}).map(([field, target]) => [
      field,
      {
        type: "reference" as const,
        entity: target,
        ...(opts.stayReferences?.includes(field) && { handover: "stay" as const }),
      },
    ]),
  );
  return createEntity({
    name: "thing",
    table: "t",
    idType: "uuid",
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
      ...(opts.parentRefTo && {
        hostType: createTextField({ personal: false, reason: "technical_reference" }),
        hostId: createTextField({ personal: false, reason: "technical_reference" }),
      }),
      label: createTextField({ personal: false, reason: "technical_reference" }),
    },
  });
}

function registryOf(entities: Readonly<Record<string, EntityDefinition>>): Registry {
  const map = new Map(Object.entries(entities));
  return { getAllEntities: () => map } as unknown as Registry;
}

function childrenOf(adjacency: TransferAdjacency, parentEntityName: string): string[] {
  return (adjacency.get(parentEntityName) ?? []).map((edge) => edge.entityName).sort();
}

const adjacencyOf = (entities: Readonly<Record<string, EntityDefinition>>) =>
  resolveTransferAdjacency(registryOf(entities), "run");

describe("resolveTransferAdjacency", () => {
  test.each<
    [string, Record<string, EntityDefinition>, Readonly<Record<string, readonly string[]>>]
  >([
    // Adjacency is depth-free on purpose: `channelText` hangs off `campaign`
    // whether the mover reaches `campaign` in the first round or the third. That
    // is what lets a type reached by two paths of different length still have its
    // descendants walked.
    [
      "keys each edge by the type it hangs off, not by its distance from the root",
      {
        run: entity({}),
        campaign: entity({ references: { runId: "run" } }),
        channelText: entity({ references: { campaignId: "campaign" } }),
      },
      { run: ["campaign"], campaign: ["channelText"] },
    ],
    [
      "reports parentRef edges against every type the parentRef accepts",
      {
        run: entity({}),
        campaign: entity({ references: { runId: "run" } }),
        photo: entity({ parentRefTo: ["run", "campaign"] }),
      },
      { run: ["campaign", "photo"], campaign: ["photo"] },
    ],
    // Collapsing these by entity name would leave one edge's rows behind, which
    // would cause a silent partial move.
    [
      "keeps both edges when one entity points at two types in the graph",
      {
        run: entity({}),
        campaign: entity({ references: { runId: "run" } }),
        note: entity({ references: { runId: "run", campaignId: "campaign" } }),
      },
      { run: ["campaign", "note"], campaign: ["note"] },
    ],
    // Without this the mover would drag unrelated rows of the root's own type
    // across the tenant boundary along with the one that was actually claimed.
    [
      "never reports the root as someone else's child, even on a self reference",
      { run: entity({ references: { parentRunId: "run" } }) },
      { run: [] },
    ],
    // A cycle is no longer the resolver's problem: it reports the edges, and the
    // mover terminates because an already-moved row stops matching the source
    // tenant. Adjacency just has to describe the cycle faithfully.
    [
      "reports both directions of a reference cycle",
      {
        run: entity({}),
        a: entity({ references: { runId: "run", bId: "b" } }),
        b: entity({ references: { aId: "a" } }),
      },
      { a: ["b"], b: ["a"] },
    ],
    // `transferable` is enforced by the mover against candidates that turn out
    // to have rows — the resolver stays broad on purpose (see its header).
    [
      "reports a non-transferable child so the mover can reject it by name",
      { run: entity({}), note: entity({ references: { runId: "run" }, transferable: false }) },
      { run: ["note"] },
    ],
    // "<feature>:<entity>" is a legal ReferenceFieldDef.entity form for
    // cross-feature refs (engine/parse-ref-target.ts) — an edge must resolve
    // by entity name regardless of which feature's prefix the declaration used.
    [
      "resolves a feature-prefixed reference target to the same edge",
      { run: entity({}), campaign: entity({ references: { runId: "vehicles:run" } }) },
      { run: ["campaign"] },
    ],
    [
      "does not report an edge for a reference marked handover: stay",
      {
        run: entity({}),
        note: entity({ references: { runId: "run" }, stayReferences: ["runId"] }),
      },
      { run: [] },
    ],
  ])("%s", (_name, entities, expected) => {
    const adjacency = adjacencyOf(entities);
    const actual = Object.keys(expected).map((parent) => [parent, childrenOf(adjacency, parent)]);
    expect(Object.fromEntries(actual)).toEqual(expected);
  });

  test("keeps both edges when one entity points at the same type through two fields", () => {
    const adjacency = adjacencyOf({
      run: entity({}),
      note: entity({ references: { runId: "run", otherRunId: "run" } }),
    });

    const fields = (adjacency.get("run") ?? []).map((edge) =>
      edge.link.kind === "reference" ? edge.link.field : edge.link.idField,
    );
    expect(fields.sort()).toEqual(["otherRunId", "runId"]);
  });

  test("ignores a multiple reference, which the boot validator rejects up front", () => {
    const bulk = createEntity({
      name: "bulk",
      table: "t",
      idType: "uuid",
      transferable: true,
      fields: {
        runIds: { type: "reference", entity: "run", multiple: true },
        label: createTextField({ personal: false, reason: "technical_reference" }),
      },
    });
    const adjacency = adjacencyOf({ run: entity({}), bulk });

    expect(childrenOf(adjacency, "run")).toEqual([]);
  });

  // The boot validator's depth limit and the mover walk one graph definition:
  // a parentRef edge and a non-transferable middle node count for both.
  test("measures the same chain length as the boot validator over parentRef and non-transferable nodes", () => {
    const entities: Record<string, EntityDefinition> = {
      run: entity({}),
      campaign: entity({ references: { runId: "run" }, transferable: false }),
      photo: entity({ parentRefTo: ["campaign"] }),
    };
    const adjacency = adjacencyOf(entities);
    const frameworkAdjacency = resolveEntityTransferAdjacency(new Map(Object.entries(entities)));

    expect(childrenOf(adjacency, "run")).toEqual(["campaign"]);
    expect(childrenOf(adjacency, "campaign")).toEqual(["photo"]);
    expect(childrenOf(frameworkAdjacency, "campaign")).toEqual(["photo"]);
    expect(findOverDeepTransferChain(adjacency, ["run"])).toBeUndefined();
  });
});
