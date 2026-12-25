import { describe, expect, test } from "bun:test";
import {
  approvalBlockOf,
  formatIsoDateValue,
  formatPreviewDate,
  isLongPreviewBody,
  keyedPreviewRows,
} from "../preview-rows.ts";

describe("keyedPreviewRows", () => {
  test("identical rows get distinct keys, different rows keep distinct keys", () => {
    const rows = [
      { heading: "a", body: "b" },
      { heading: "a", body: "b" },
      { heading: "c", body: "d", date: "2026-10-12" },
    ];
    const keys = keyedPreviewRows(rows).map(({ key }) => key);
    expect(new Set(keys).size).toBe(3);
  });
});

describe("formatPreviewDate", () => {
  test("a plain date shows the named day without a time, whatever the machine's zone", () => {
    expect(formatPreviewDate("2026-10-13", "en")).toBe("Oct 13, 2026");
  });

  test("a datetime with offset shows date and time", () => {
    expect(formatPreviewDate("2026-10-12T09:00:00Z", "en")).toContain(":");
  });
});

describe("formatIsoDateValue", () => {
  test("a plain date shows as a calendar day", () => {
    expect(formatIsoDateValue("2026-12-01", "en")).toBe("Dec 1, 2026");
  });

  test("an instant with Z or an offset shows date and time, no raw ISO text", () => {
    for (const value of [
      "2026-12-01T09:00:00.000Z",
      "2026-12-01T09:00:00+01:00",
      "2026-12-01T09:00Z",
    ]) {
      const text = formatIsoDateValue(value, "en");
      expect(text).toContain(":");
      expect(text).not.toContain("T09");
    }
  });

  test("values that look like dates but are invalid give undefined instead of throwing", () => {
    expect(formatIsoDateValue("2026-13-45", "en")).toBeUndefined();
    expect(formatIsoDateValue("2026-02-30", "en")).toBeUndefined();
    expect(formatIsoDateValue("2026-02-30T25:00:00Z", "en")).toBeUndefined();
    expect(formatIsoDateValue("2026-12-01T09:00:00+99:99", "en")).toBeUndefined();
  });

  test("plain text, a datetime without zone and text containing a date stay untouched", () => {
    expect(formatIsoDateValue("Hello", "en")).toBeUndefined();
    expect(formatIsoDateValue("2026-12-01T09:00:00", "en")).toBeUndefined();
    expect(formatIsoDateValue("Meet on 2026-12-01", "en")).toBeUndefined();
    expect(formatIsoDateValue("2026-12-01 and more", "en")).toBeUndefined();
  });
});

describe("isLongPreviewBody", () => {
  test("short single-line text is not long, 240 chars is the boundary", () => {
    expect(isLongPreviewBody("Kurz")).toBe(false);
    expect(isLongPreviewBody("x".repeat(240))).toBe(false);
    expect(isLongPreviewBody("x".repeat(241))).toBe(true);
  });

  test("more than three line breaks is long, three is not", () => {
    expect(isLongPreviewBody("a\nb\nc\nd")).toBe(false);
    expect(isLongPreviewBody("a\nb\nc\nd\ne")).toBe(true);
  });
});

describe("approvalBlockOf", () => {
  test("unreadable notes win over an invalid preview, nothing flagged is not blocked", () => {
    expect(approvalBlockOf([{}, { previewInvalid: true }])).toBe("preview");
    expect(approvalBlockOf([{ previewInvalid: true }, { notesUnavailable: true }])).toBe("notes");
    expect(approvalBlockOf([{}, {}])).toBeUndefined();
  });
});
