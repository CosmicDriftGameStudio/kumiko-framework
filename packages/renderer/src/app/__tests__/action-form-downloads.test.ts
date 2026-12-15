import { describe, expect, test } from "bun:test";
import { parseActionFormDownloads } from "../action-form-downloads.ts";

const valid = {
  label: "Rows without mail",
  fileName: "without-mail.csv",
  mimeType: "text/csv",
  content: "name;phone\nAda;123\n",
};

describe("parseActionFormDownloads", () => {
  test("returns the downloads of a well-formed result", () => {
    expect(parseActionFormDownloads({ downloads: [valid] })).toEqual([valid]);
  });

  test("a result without downloads yields none", () => {
    expect(parseActionFormDownloads({ imported: 3 })).toEqual([]);
    expect(parseActionFormDownloads(null)).toEqual([]);
  });

  test("one malformed entry drops the whole list instead of offering a broken file", () => {
    expect(parseActionFormDownloads({ downloads: [valid, { ...valid, fileName: "" }] })).toEqual(
      [],
    );
    expect(parseActionFormDownloads({ downloads: [{ label: "x" }] })).toEqual([]);
    expect(parseActionFormDownloads({ downloads: "nope" })).toEqual([]);
  });
});
