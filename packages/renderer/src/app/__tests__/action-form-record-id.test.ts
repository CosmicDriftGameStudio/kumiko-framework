import { describe, expect, test } from "bun:test";
import { resolveActionFormRecordId } from "../action-form-support.tsx";

const base = {
  routeEntityId: undefined,
  prefill: undefined,
  searchParams: {},
  idParam: "leaseId",
} as const;

describe("resolveActionFormRecordId", () => {
  test("reads the id under idParam from the prefill (drawer params)", () => {
    expect(resolveActionFormRecordId({ ...base, prefill: { leaseId: "L1" } })).toBe("L1");
  });

  test("reads the id under idParam from the prefill (in-app handoff)", () => {
    expect(resolveActionFormRecordId({ ...base, prefill: { leaseId: "L2" } })).toBe("L2");
  });

  test("reads the id under idParam from the URL params", () => {
    expect(resolveActionFormRecordId({ ...base, searchParams: { leaseId: "L3" } })).toBe("L3");
  });

  test("the route id wins over every other source", () => {
    expect(
      resolveActionFormRecordId({
        ...base,
        routeEntityId: "R",
        prefill: { id: "D", leaseId: "L1" },
        searchParams: { id: "U", leaseId: "L3" },
      }),
    ).toBe("R");
  });

  test("id wins over idParam in the same source, prefill wins over URL", () => {
    expect(resolveActionFormRecordId({ ...base, prefill: { id: "D", leaseId: "L1" } })).toBe("D");
    expect(
      resolveActionFormRecordId({
        ...base,
        searchParams: { id: "U", leaseId: "L3" },
        prefill: { leaseId: "L1" },
      }),
    ).toBe("L1");
  });

  test("an empty value is no id", () => {
    expect(resolveActionFormRecordId({ ...base, prefill: { leaseId: "" } })).toBeUndefined();
  });
});
