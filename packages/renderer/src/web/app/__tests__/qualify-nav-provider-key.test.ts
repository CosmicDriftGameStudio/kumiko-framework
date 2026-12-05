import { describe, expect, test } from "bun:test";
import { qualifyNavProviderKey } from "../../../app/app-boot.ts";
import { qualifyNavId } from "../../../index.ts";

// This cross-feature bridge merges the tree and navigation: a bundled-feature client
// provides its navProvider, while the app owns the r.nav node. If the NavTree node
// (schema QN) cannot find its provider, the entire publicstatus path silently fails
// after release, so this behavior is pinned here.

describe("qualifyNavProviderKey", () => {
  test("Local ID is qualified with the feature name (self-keyed)", () => {
    expect(qualifyNavProviderKey("cms", "content")).toBe("cms:nav:content");
  });

  test("An already qualified QN passes through unchanged (app registers nav for bundled-feature)", () => {
    // The text-content client receives the publicstatus QN as navId. It must NOT be
    // qualified again as "text-content:nav:publicstatus:nav:content".
    expect(qualifyNavProviderKey("text-content", "publicstatus:nav:content")).toBe(
      "publicstatus:nav:content",
    );
  });

  test("The self-keyed case is consistent with qualifyNavId (schema side)", () => {
    // Both sides must produce the same QN; otherwise they do not match.
    expect(qualifyNavProviderKey("demo", "list")).toBe(qualifyNavId("demo", "list"));
  });
});
