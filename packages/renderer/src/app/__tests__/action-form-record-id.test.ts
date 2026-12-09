import { describe, expect, test } from "bun:test";
import { resolveActionFormRecordId } from "../action-form-support.tsx";

const base = {
  routeEntityId: undefined,
  prefill: undefined,
  searchParams: {},
  idParam: "leaseId",
} as const;

describe("resolveActionFormRecordId", () => {
  test("reads the id under idParam from the prefill", () => {
    expect(resolveActionFormRecordId({ ...base, prefill: { leaseId: "L1" } })).toBe("L1");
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

  test("idParam wins over the generic id in the same source, id is the fallback", () => {
    expect(resolveActionFormRecordId({ ...base, prefill: { id: "D", leaseId: "L1" } })).toBe("L1");
    expect(resolveActionFormRecordId({ ...base, prefill: { id: "D" } })).toBe("D");
    expect(resolveActionFormRecordId({ ...base, searchParams: { id: "U", leaseId: "L3" } })).toBe(
      "L3",
    );
  });

  test("prefill wins over URL", () => {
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
