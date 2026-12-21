import { describe, expect, test } from "bun:test";
import * as z from "zod";
import { defineFeature } from "../../engine/define-feature.ts";
import {
  describeUnfingerprintableEvents,
  eventSchemaFingerprintsOf,
  findUnversionedEventSchemaChanges,
  findVouchedEventSchemaChanges,
} from "../event-schema-fingerprint.ts";
import { generateMigration, snapshotFromMetas } from "../migrate-generator.ts";

function featureWithPayload(payload: z.ZodType) {
  return defineFeature("fp", (r) => {
    r.defineEvent("thing-happened", payload, { piiFields: "none" });
  });
}

const EVENT = "fp:event:thing-happened";

function fingerprintsFor(payload: z.ZodType) {
  return eventSchemaFingerprintsOf([featureWithPayload(payload)]).fingerprints;
}

describe("event schema fingerprints", () => {
  test("the same schema yields the same fingerprint, labels do not count", () => {
    const base = fingerprintsFor(z.object({ id: z.string() }));
    expect(fingerprintsFor(z.object({ id: z.string() }))).toEqual(base);
    expect(fingerprintsFor(z.object({ id: z.string().describe("the id") }))).toEqual(base);
  });

  test("an event whose schema has no JSON Schema form is listed as unfingerprintable", () => {
    const broken = z.lazy((): z.ZodType => {
      throw new Error("no JSON Schema form");
    });
    const result = eventSchemaFingerprintsOf([featureWithPayload(broken)]);
    expect(result.fingerprints).toEqual({});
    expect(result.unfingerprintable).toEqual([EVENT]);
    expect(describeUnfingerprintableEvents(result.unfingerprintable)).toEqual([
      `! event schema not fingerprintable, drift is not checked: ${EVENT}`,
    ]);
  });

  test("a changed schema at the same version is reported", () => {
    const recorded = fingerprintsFor(z.object({ id: z.string() }));
    const changed = fingerprintsFor(z.object({ id: z.string(), note: z.string().optional() }));
    expect(findUnversionedEventSchemaChanges(recorded, changed)).toEqual([
      { eventName: EVENT, version: 1 },
    ]);
  });

  test("a changed schema with a raised version, a new event, or no recorded fingerprints passes", () => {
    const recorded = fingerprintsFor(z.object({ id: z.string() }));
    const changed = fingerprintsFor(z.object({ id: z.number() }));
    const entry = changed[EVENT];
    if (entry === undefined) throw new Error("expected a fingerprint");
    expect(
      findUnversionedEventSchemaChanges(recorded, { [EVENT]: { ...entry, version: 2 } }),
    ).toEqual([]);
    expect(findUnversionedEventSchemaChanges({}, changed)).toEqual([]);
    expect(findUnversionedEventSchemaChanges(undefined, changed)).toEqual([]);
  });

  test("generateMigration records fingerprints and flags an unversioned change against the snapshot", () => {
    const first = generateMigration({
      metas: [],
      prevSnapshot: null,
      name: "init",
      sequenceNumber: 1,
      eventSchemas: fingerprintsFor(z.object({ id: z.string() })),
    });
    expect(first.snapshot.eventSchemas).toBeDefined();
    expect(first.unversionedEventSchemaChanges).toEqual([]);

    const second = generateMigration({
      metas: [],
      prevSnapshot: snapshotFromMetas([], { eventSchemas: first.snapshot.eventSchemas }),
      name: "next",
      sequenceNumber: 2,
      eventSchemas: fingerprintsFor(z.object({ id: z.string(), count: z.number() })),
    });
    expect(second.unversionedEventSchemaChanges).toEqual([{ eventName: EVENT, version: 1 }]);
  });
  describe("fingerprints declared compatible by the event owner", () => {
    const recorded = fingerprintsFor(z.object({ id: z.string() }));
    const changed = fingerprintsFor(z.object({ id: z.string(), note: z.string().optional() }));
    const changedFingerprint = changed[EVENT]?.fingerprint ?? "";
    const release = { from: [recorded[EVENT]?.fingerprint ?? ""], to: changedFingerprint };

    test("a change to a declared fingerprint is not reported, but listed as vouched", () => {
      const compatible = { [EVENT]: release };
      expect(findUnversionedEventSchemaChanges(recorded, changed, compatible)).toEqual([]);
      expect(findVouchedEventSchemaChanges(recorded, changed, compatible)).toEqual([
        { eventName: EVENT, version: 1 },
      ]);
    });

    test("a change to a fingerprint that is not declared is still reported", () => {
      const compatible = { [EVENT]: { ...release, to: "not-the-new-fingerprint" } };
      expect(findUnversionedEventSchemaChanges(recorded, changed, compatible)).toEqual([
        { eventName: EVENT, version: 1 },
      ]);
      expect(findVouchedEventSchemaChanges(recorded, changed, compatible)).toEqual([]);
    });

    test("a change from an unknown origin is still reported", () => {
      const compatible = { [EVENT]: { ...release, from: ["not-the-recorded-fingerprint"] } };
      expect(findUnversionedEventSchemaChanges(recorded, changed, compatible)).toEqual([
        { eventName: EVENT, version: 1 },
      ]);
      expect(findVouchedEventSchemaChanges(recorded, changed, compatible)).toEqual([]);
    });

    test("a declaration only covers its own event", () => {
      const compatible = { "other:event:thing": release };
      expect(findUnversionedEventSchemaChanges(recorded, changed, compatible)).toEqual([
        { eventName: EVENT, version: 1 },
      ]);
    });

    test("eventSchemaFingerprintsOf collects the declarations of defineEvent", () => {
      const feature = defineFeature("fp", (r) => {
        r.defineEvent("thing-happened", z.object({ id: z.string() }), {
          piiFields: "none",
          compatibleFingerprints: { from: ["abc"], to: "def" },
        });
      });
      expect(eventSchemaFingerprintsOf([feature]).compatible).toEqual({
        [EVENT]: { from: ["abc"], to: "def" },
      });
    });
  });
});
