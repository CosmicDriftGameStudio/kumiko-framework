import { describe, expect, test } from "bun:test";
import {
  createEntity,
  createRegistry,
  createTextField,
  defineFeature,
} from "@cosmicdrift/kumiko-framework/engine";
import type { SearchPayloadContributorFn } from "@cosmicdrift/kumiko-types/hooks";
import { searchReindexFingerprint } from "../search-reindex-on-boot";

function fingerprintWith(contributor?: SearchPayloadContributorFn): string {
  const feature = defineFeature("fingerprint", (r) => {
    const thing = r.entity(
      createEntity({
        name: "thing",
        table: "fingerprint_things",
        fields: {
          title: createTextField({ personal: false, reason: "test_fixture", searchable: true }),
        },
      }),
    );
    if (contributor) r.searchPayloadExtension(thing, contributor);
  });
  return searchReindexFingerprint(createRegistry([feature]), "thing");
}

describe("searchReindexFingerprint", () => {
  test("is stable for the same fields and extension code", () => {
    expect(fingerprintWith(() => ({ a: 1 }))).toBe(fingerprintWith(() => ({ a: 1 })));
  });

  test("changes when an extension is replaced by different code, count unchanged", () => {
    expect(fingerprintWith(() => ({ a: 1 }))).not.toBe(fingerprintWith(() => ({ b: 2 })));
  });

  test("changes when an extension is added", () => {
    expect(fingerprintWith()).not.toBe(fingerprintWith(() => ({ a: 1 })));
  });
});
