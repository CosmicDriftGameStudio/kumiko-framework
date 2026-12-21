import { describe, expect, test } from "bun:test";
import { eventSchemaFingerprintsOf } from "@cosmicdrift/kumiko-framework/db";
import { createDeliveryFeature } from "../feature.ts";

describe("delivery attempt event schema", () => {
  test("its current fingerprint is declared compatible, so apps take it without a version raise", () => {
    const feature = createDeliveryFeature();
    const { fingerprints, compatible } = eventSchemaFingerprintsOf([feature]);
    const current = fingerprints["delivery:event:attempt"]?.fingerprint;
    expect(current).toBeDefined();
    expect(compatible["delivery:event:attempt"]).toContain(current);
  });
});
