import { describe, expect, test } from "bun:test";
import { MAX_REPORT_EVIDENCE_LENGTH } from "../entity.ts";
import { cutEvidence } from "../reports.ts";

describe("cutEvidence", () => {
  test("never leaves half an emoji at the cut", () => {
    const fill = "a".repeat(MAX_REPORT_EVIDENCE_LENGTH - 1);
    expect(cutEvidence(`${fill}😀`)).toBe(fill);
    expect(cutEvidence(`${fill.slice(1)}😀`)).toBe(`${fill.slice(1)}😀`);
  });
});
