import { describe, expect, test } from "bun:test";
import {
  cardColumnRoles,
  type EntityListScreenDefinition,
} from "@cosmicdrift/kumiko-framework/ui-types";
import { withCellStyleColumns } from "../render-list-hint-columns.ts";
import {
  enrichReferenceColumns,
  mergeChunkLookups,
  type PublishedReferenceChunk,
  referenceChunkKey,
  referenceIdChunks,
} from "../render-list-reference-columns.ts";

describe("withCellStyleColumns: card roles", () => {
  const cardColumns = (columns: EntityListScreenDefinition["columns"]) =>
    withCellStyleColumns(
      [
        { field: "number", label: "Number", type: "text", sortable: false },
        { field: "customer", label: "Customer", type: "text", sortable: false },
        { field: "createdAt", label: "Created", type: "timestamp", sortable: false },
        { field: "updatedAt", label: "Updated", type: "timestamp", sortable: false },
      ],
      { id: "orders", type: "entityList", entity: "order", columns },
    );

  test("the declared title and time reach the view models and win over the heuristic", () => {
    const columns = cardColumns([
      "number",
      { field: "customer", cardTitle: true },
      "createdAt",
      { field: "updatedAt", cardTime: true },
    ]);
    expect(columns.map((column) => column.cardTitle)).toStrictEqual([
      undefined,
      true,
      undefined,
      undefined,
    ]);
    expect(columns[3]?.cardTime).toBe(true);

    const roles = cardColumnRoles(columns);
    expect(roles.title?.field).toBe("customer");
    expect(roles.time?.field).toBe("updatedAt");
    // The time column stays a meta line, so the web card keeps drawing it.
    expect(roles.meta.map((column) => column.field)).toContain("updatedAt");
  });

  test("without the flags the title is guessed and no column stands alone as the time", () => {
    const roles = cardColumnRoles(cardColumns(["number", "customer", "createdAt", "updatedAt"]));
    expect(roles.title?.field).toBe("number");
    expect(roles.time).toBeUndefined();
  });
});

test("referenceIdChunks: single and multi values once, in first-seen order, chunked by size", () => {
  const rows = [{ ref: "b" }, { ref: ["a", "b"] }, { ref: "" }, { ref: null }, { ref: "c" }];
  expect(referenceIdChunks(rows, "ref", 2)).toEqual([["b", "a"], ["c"]]);
});

describe("mergeChunkLookups", () => {
  const chunk = (...ids: string[]): PublishedReferenceChunk => ({
    map: new Map(ids.map((id) => [id, `Label ${id}`])),
    complete: true,
    idsKey: referenceChunkKey(ids),
  });
  const withFiles = (...ids: string[]): PublishedReferenceChunk => ({
    ...chunk(...ids),
    fileIds: new Map(ids.map((id) => [id, `file-${id}`])),
  });

  test("every chunk resolved for the current ids is complete and carries all labels", () => {
    const merged = mergeChunkLookups([["a"], ["b"]], { 0: chunk("a"), 1: chunk("b") });
    expect(merged?.complete).toBe(true);
    expect(merged?.pending).toBeUndefined();
    expect([...(merged?.map ?? [])]).toEqual([
      ["a", "Label a"],
      ["b", "Label b"],
    ]);
    expect(merged?.fileIds).toBeUndefined();
  });

  test.each([
    [
      "resolved for an earlier id set proves nothing about the new ids",
      [["a", "new"]],
      ["a", "old"],
    ],
    ["still loading leaves the column incomplete", [["a"], ["b"]], ["a"]],
  ])("a chunk %s, the known labels stay", (_name, chunks, resolved) => {
    const merged = mergeChunkLookups(chunks, { 0: withFiles(...resolved) });
    expect(merged?.complete).toBe(false);
    expect(merged?.pending).toBe(true);
    expect(merged?.map.get("a")).toBe("Label a");
    expect(merged?.fileIds?.get("a")).toBe("file-a");
  });

  test("the file ids of every chunk are merged", () => {
    const merged = mergeChunkLookups([["a"], ["b"]], { 0: withFiles("a"), 1: withFiles("b") });
    expect([...(merged?.fileIds ?? [])]).toEqual([
      ["a", "file-a"],
      ["b", "file-b"],
    ]);
  });

  test("nothing resolved yet publishes no lookup", () => {
    expect(mergeChunkLookups([["a"]], undefined)).toBeUndefined();
  });
});

test("an eager-loaded money label shows the formatted amount, not the compound object", () => {
  const reference = { field: "vehicle", refEntity: "vehicle" };
  const [column] = enrichReferenceColumns({
    columns: [
      {
        ...reference,
        label: "Vehicle",
        type: "reference",
        sortable: false,
        refLabelField: "price",
      },
    ],
    referenceColumns: [{ ...reference, refFeature: "fleet", labelField: "price" }],
    referenceLookups: {},
    resolveReferenceLink: () => undefined,
    featureName: "fleet",
    translate: (key) => key,
  });
  const row = {
    vehicle: "v1",
    _refs: { vehicle: { id: "v1", price: { amount: 1890000, currency: "EUR" } } },
  };
  expect(typeof column?.renderer === "function" && column.renderer("v1", row)).toBe("€18,900.00");
});
