import { describe, expect, test } from "bun:test";
import { resolveActionFormRecordId } from "../action-form-support.tsx";

const base = {
  routeEntityId: undefined,
  drawerOverrides: undefined,
  searchParams: {},
  idParam: "leaseId",
} as const;

describe("resolveActionFormRecordId", () => {
  test("reads the id under idParam from the drawer prefill", () => {
    expect(resolveActionFormRecordId({ ...base, drawerOverrides: { leaseId: "L1" } })).toBe("L1");
  });

  test("reads the id under idParam from the in-app handoff values", () => {
    expect(resolveActionFormRecordId({ ...base, handoffValues: { leaseId: "L2" } })).toBe("L2");
  });

  test("reads the id under idParam from the URL params", () => {
    expect(resolveActionFormRecordId({ ...base, searchParams: { leaseId: "L3" } })).toBe("L3");
  });

  test("the route id wins over every other source", () => {
    expect(
      resolveActionFormRecordId({
        ...base,
        routeEntityId: "R",
        drawerOverrides: { id: "D", leaseId: "L1" },
        searchParams: { id: "U", leaseId: "L3" },
      }),
    ).toBe("R");
  });

  test("id wins over idParam in the same source, prefill wins over URL", () => {
    expect(
      resolveActionFormRecordId({ ...base, drawerOverrides: { id: "D", leaseId: "L1" } }),
    ).toBe("D");
    expect(
      resolveActionFormRecordId({
        ...base,
        searchParams: { id: "U", leaseId: "L3" },
        drawerOverrides: { leaseId: "L1" },
      }),
    ).toBe("L1");
  });

  test("an empty value is no id", () => {
    expect(
      resolveActionFormRecordId({ ...base, drawerOverrides: { leaseId: "" } }),
    ).toBeUndefined();
  });
});
