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

const EVENT = "fp:event:thing-happened";
const changedEvent = [{ eventName: EVENT, version: 1 }];

const schemasOf = (payload: z.ZodType, compatibleFingerprints?: { from: string[]; to: string }) =>
  eventSchemaFingerprintsOf([
    defineFeature("fp", (r) => {
      r.defineEvent("thing-happened", payload, { piiFields: "none", compatibleFingerprints });
    }),
  ]);
const fingerprintsFor = (payload: z.ZodType) => schemasOf(payload).fingerprints;

const recorded = fingerprintsFor(z.object({ id: z.string() }));
const changed = fingerprintsFor(z.object({ id: z.string(), note: z.string().optional() }));

describe("event schema fingerprints", () => {
  test("the same schema yields the same fingerprint, labels do not count", () => {
    expect(fingerprintsFor(z.object({ id: z.string() }))).toEqual(recorded);
    expect(fingerprintsFor(z.object({ id: z.string().describe("the id") }))).toEqual(recorded);
  });

  test("an event whose schema has no JSON Schema form is listed as unfingerprintable", () => {
    const broken = z.lazy((): z.ZodType => {
      throw new Error("no JSON Schema form");
    });
    const { fingerprints, unfingerprintable } = schemasOf(broken);
    expect(fingerprints).toEqual({});
    expect(unfingerprintable).toEqual([EVENT]);
    expect(describeUnfingerprintableEvents(unfingerprintable)).toEqual([
      `! event schema not fingerprintable, drift is not checked: ${EVENT}`,
    ]);
  });
});

describe("a changed event schema", () => {
  test("is reported at the same version", () => {
    expect(findUnversionedEventSchemaChanges(recorded, changed)).toEqual(changedEvent);
  });

  test("passes with a raised version, as a new event and without recorded fingerprints", () => {
    const entry = changed[EVENT];
    if (entry === undefined) throw new Error("expected a fingerprint");
    const raised = { [EVENT]: { ...entry, version: 2 } };
    expect(findUnversionedEventSchemaChanges(recorded, raised)).toEqual([]);
    expect(findUnversionedEventSchemaChanges({}, changed)).toEqual([]);
    expect(findUnversionedEventSchemaChanges(undefined, changed)).toEqual([]);
  });

  test("is flagged by generateMigration, which records the fingerprints in the snapshot", () => {
    const step = { metas: [], name: "step", sequenceNumber: 1 };
    const first = generateMigration({ ...step, prevSnapshot: null, eventSchemas: recorded });
    expect(first.snapshot.eventSchemas).toEqual(recorded);
    expect(first.unversionedEventSchemaChanges).toEqual([]);

    const { eventSchemas } = first.snapshot;
    const prevSnapshot = snapshotFromMetas([], { eventSchemas });
    const second = generateMigration({ ...step, prevSnapshot, eventSchemas: changed });
    expect(second.unversionedEventSchemaChanges).toEqual(changedEvent);
  });
});

describe("fingerprints declared compatible by the event owner", () => {
  const release = {
    from: [recorded[EVENT]?.fingerprint ?? ""],
    to: changed[EVENT]?.fingerprint ?? "",
  };

  test("a declared change is not reported, but listed as vouched", () => {
    const compatible = { [EVENT]: release };
    expect(findUnversionedEventSchemaChanges(recorded, changed, compatible)).toEqual([]);
    expect(findVouchedEventSchemaChanges(recorded, changed, compatible)).toEqual(changedEvent);
  });

  test.each([
    ["to another fingerprint", { [EVENT]: { ...release, to: "not-the-new-fingerprint" } }],
    ["from an unknown origin", { [EVENT]: { ...release, from: ["not-the-recorded-one"] } }],
    ["of another event", { "other:event:thing": release }],
  ])("a declaration %s leaves the change reported", (_name, compatible) => {
    expect(findUnversionedEventSchemaChanges(recorded, changed, compatible)).toEqual(changedEvent);
    expect(findVouchedEventSchemaChanges(recorded, changed, compatible)).toEqual([]);
  });

  test("eventSchemaFingerprintsOf collects the declarations of defineEvent", () => {
    const declared = { from: ["abc"], to: "def" };
    const { compatible } = schemasOf(z.object({ id: z.string() }), declared);
    expect(compatible).toEqual({ [EVENT]: declared });
  });
});
