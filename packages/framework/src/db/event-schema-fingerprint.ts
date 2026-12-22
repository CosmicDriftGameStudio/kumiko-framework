import { createHash } from "node:crypto";
import { compareByCodepoint } from "@cosmicdrift/kumiko-types/compare-by-codepoint";
import type { CompatibleFingerprints } from "@cosmicdrift/kumiko-types/handlers";
import { isPlainObject } from "@cosmicdrift/kumiko-types/type-guards";
import * as z from "zod";
import { canonicalJson } from "../derivatives/variant-key.ts";
import type { FeatureDefinition } from "../engine/types/index.ts";

export type EventSchemaFingerprint = {
  readonly version: number;
  readonly fingerprint: string;
};

export type EventSchemaFingerprints = Readonly<Record<string, EventSchemaFingerprint>>;

export type EventSchemaFingerprintResult = {
  readonly fingerprints: EventSchemaFingerprints;
  // Events whose schema has no JSON Schema form: the gate cannot protect them.
  readonly unfingerprintable: readonly string[];
  // Event name → change its owner declared compatible (defineEvent compatibleFingerprints).
  readonly compatible: Readonly<Record<string, CompatibleFingerprints>>;
};

export type UnversionedEventSchemaChange = {
  readonly eventName: string;
  readonly version: number;
};

// Labels never change the stored payload shape, so editing them must not demand a version bump.
// `properties` keys are field names: a field called "description" stays.
function withoutLabels(node: unknown, isFieldMap = false): unknown {
  if (Array.isArray(node)) return node.map((item) => withoutLabels(item));
  if (!isPlainObject(node)) return node;
  return Object.fromEntries(
    Object.entries(node)
      .filter(([key]) => isFieldMap || (key !== "description" && key !== "title"))
      .map(([key, value]) => [key, withoutLabels(value, !isFieldMap && key === "properties")]),
  );
}

function fingerprintOf(schema: z.ZodType): string | undefined {
  try {
    const jsonSchema = z.toJSONSchema(schema, { io: "output", unrepresentable: "any" });
    return createHash("sha256")
      .update(canonicalJson(withoutLabels(jsonSchema)))
      .digest("hex");
  } catch {
    // reported via unfingerprintable, so the gap is visible instead of silent
    return undefined;
  }
}

export function eventSchemaFingerprintsOf(
  features: readonly FeatureDefinition[],
): EventSchemaFingerprintResult {
  const entries: [string, EventSchemaFingerprint][] = [];
  const unfingerprintable: string[] = [];
  const compatible: Record<string, CompatibleFingerprints> = {};
  for (const feature of features) {
    for (const eventDef of Object.values(feature.events)) {
      const fingerprint = fingerprintOf(eventDef.schema);
      if (fingerprint === undefined) unfingerprintable.push(eventDef.name);
      else entries.push([eventDef.name, { version: eventDef.version, fingerprint }]);
      if (eventDef.compatibleFingerprints !== undefined) {
        compatible[eventDef.name] = eventDef.compatibleFingerprints;
      }
    }
  }
  return {
    fingerprints: Object.fromEntries(entries.sort(([a], [b]) => compareByCodepoint(a, b))),
    unfingerprintable,
    compatible,
  };
}

export function describeUnfingerprintableEvents(names: readonly string[]): readonly string[] {
  return names.map((name) => `! event schema not fingerprintable, drift is not checked: ${name}`);
}

type CompatibleByEvent = Readonly<Record<string, CompatibleFingerprints>>;

type SameVersionChange = UnversionedEventSchemaChange & {
  readonly recordedFingerprint: string;
  readonly fingerprint: string;
};

function sameVersionChanges(
  previous: EventSchemaFingerprints | undefined,
  next: EventSchemaFingerprints,
): readonly SameVersionChange[] {
  if (previous === undefined) return [];
  return Object.entries(next).flatMap(([eventName, current]) => {
    const recorded = previous[eventName];
    if (recorded === undefined) return [];
    const changed =
      recorded.version === current.version && recorded.fingerprint !== current.fingerprint;
    return changed
      ? [
          {
            eventName,
            version: current.version,
            recordedFingerprint: recorded.fingerprint,
            fingerprint: current.fingerprint,
          },
        ]
      : [];
  });
}

function isDeclaredCompatible(compatible: CompatibleByEvent, change: SameVersionChange): boolean {
  const declared = compatible[change.eventName];
  return declared?.to === change.fingerprint && declared.from.includes(change.recordedFingerprint);
}

// A snapshot without fingerprints (apps that predate them) or an event it does not know yet passes:
// the next generate records them. A change between an origin and a target the event's owner declared
// compatible passes too.
export function findUnversionedEventSchemaChanges(
  previous: EventSchemaFingerprints | undefined,
  next: EventSchemaFingerprints,
  compatible: CompatibleByEvent = {},
): readonly UnversionedEventSchemaChange[] {
  return sameVersionChanges(previous, next)
    .filter((change) => !isDeclaredCompatible(compatible, change))
    .map(({ eventName, version }) => ({ eventName, version }));
}

// The changes findUnversionedEventSchemaChanges lets through because the owner declared them compatible.
export function findVouchedEventSchemaChanges(
  previous: EventSchemaFingerprints | undefined,
  next: EventSchemaFingerprints,
  compatible: CompatibleByEvent,
): readonly UnversionedEventSchemaChange[] {
  return sameVersionChanges(previous, next)
    .filter((change) => isDeclaredCompatible(compatible, change))
    .map(({ eventName, version }) => ({ eventName, version }));
}

export function hasEventSchemaChanges(
  previous: EventSchemaFingerprints | undefined,
  next: EventSchemaFingerprints | undefined,
): boolean {
  return next !== undefined && JSON.stringify(previous) !== JSON.stringify(next);
}

export function describeUnversionedEventSchemaChanges(
  changes: readonly UnversionedEventSchemaChange[],
): readonly string[] {
  return [
    ...changes.map((c) => `    ${c.eventName}: payload schema changed, still version ${c.version}`),
    "    Shape changed: raise the event version in r.defineEvent and register an upcaster (r.eventMigration) from the old version; stored events keep the old shape.",
    "    Stored events still fit (e.g. after a framework or Zod update): run `kumiko schema generate <name> --accept-event-schemas` to record the new fingerprints.",
  ];
}
