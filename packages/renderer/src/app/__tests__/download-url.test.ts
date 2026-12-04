import { describe, expect, test } from "bun:test";
import { isDownloadUrl } from "../download-actions.ts";

describe("isDownloadUrl", () => {
  test("accepts a same-origin path and http(s) urls", () => {
    expect(isDownloadUrl("/files/a.zip")).toBe(true);
    expect(isDownloadUrl("https://cdn.example.com/a.zip")).toBe(true);
  });

  test.each(["//evil.com/x", "/\\evil.com/x", "/\\/evil.com"])(
    "rejects %s, which browsers resolve to another host",
    (url) => {
      expect(isDownloadUrl(url)).toBe(false);
    },
  );

  test("rejects non-http schemes and bare strings", () => {
    expect(isDownloadUrl("javascript:alert(1)")).toBe(false);
    expect(isDownloadUrl("a.zip")).toBe(false);
  });
});
