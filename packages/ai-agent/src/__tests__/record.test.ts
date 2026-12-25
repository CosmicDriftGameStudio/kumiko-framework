import { describe, expect, test } from "bun:test";
import { dataWithChangedRecord } from "../record.ts";

const changedRecord = { entity: "contract", id: "c1" };
const written = { isSuccess: true, data: { changedRecord } };

describe("dataWithChangedRecord", () => {
  test("merges the changed record into an object result", () => {
    expect(dataWithChangedRecord({ id: "c1" }, written)).toEqual({ id: "c1", changedRecord });
  });

  test("keeps an array result instead of dropping it", () => {
    expect(dataWithChangedRecord([1, 2], written)).toEqual({ result: [1, 2], changedRecord });
  });

  test("keeps a primitive result instead of dropping it", () => {
    expect(dataWithChangedRecord("done", written)).toEqual({ result: "done", changedRecord });
  });

  test("an absent result carries only the changed record", () => {
    expect(dataWithChangedRecord(undefined, written)).toEqual({ changedRecord });
  });

  test("a failed write leaves the data untouched", () => {
    expect(dataWithChangedRecord([1], { isSuccess: false })).toEqual([1]);
  });
});
