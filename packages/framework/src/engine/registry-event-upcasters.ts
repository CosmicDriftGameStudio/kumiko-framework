import type { EntityEventMigration } from "@cosmicdrift/kumiko-types/fields";
import type { EventPiiFields, EventUpcastFn } from "@cosmicdrift/kumiko-types/handlers";
import { isPlainObject } from "@cosmicdrift/kumiko-types/type-guards";
import { configureEventPiiCatalog } from "../crypto/event-pii.ts";
import { type EntityLifecycleVerb, entityEventName } from "../db/event-store-executor-context.ts";
import { isPositiveInt } from "../utils/is-positive-int.ts";
import { qualify, type RegistryState } from "./registry-state.ts";
import type { FeatureDefinition } from "./types/index.ts";

export const ENTITY_LIFECYCLE_VERBS = [
  "created",
  "updated",
  "deleted",
  "restored",
  "forgotten",
] as const satisfies readonly EntityLifecycleVerb[];

const MAX_ENTITY_EVENT_VERSION = 999;

type RowTransform = EntityEventMigration["transform"];

// created is the flat row, updated carries changes + previous, the rest only previous.
function rowPartKeys(verb: EntityLifecycleVerb): readonly string[] | "whole" {
  if (verb === "created") return "whole";
  if (verb === "updated") return ["changes", "previous"];
  return ["previous"];
}

export function adaptRowTransformToPayload(
  verb: EntityLifecycleVerb,
  transform: RowTransform,
): EventUpcastFn {
  const parts = rowPartKeys(verb);
  return async (payload, ctx) => {
    if (!isPlainObject(payload)) return payload;
    if (parts === "whole") return transform(payload, ctx);
    const result: Record<string, unknown> = { ...payload };
    for (const key of parts) {
      const part = payload[key];
      if (isPlainObject(part)) result[key] = await transform(part, ctx);
    }
    return result;
  };
}

export function validateEventMigrationVersions(
  state: RegistryState,
  features: readonly FeatureDefinition[],
): void {
  for (const feature of features) {
    for (const [shortName, migrations] of Object.entries(feature.eventMigrations ?? {})) {
      const qualified = qualify(feature.name, "event", shortName);
      // registerEventMigration only ever runs alongside state.events[name]=def
      // in the same defineEvent call (feature-config-events-jobs.ts:260-269),
      // so a migrations entry here guarantees a matching eventMap entry.
      // biome-ignore lint/style/noNonNullAssertion: invariant proven above
      const eventDef = state.eventMap.get(qualified)!;
      for (const m of migrations) {
        if (m.toVersion > eventDef.version) {
          throw new Error(
            `Feature "${feature.name}" declares a migration for event "${shortName}" from v${m.fromVersion} to v${m.toVersion} ` +
              `but r.defineEvent declares only version ${eventDef.version}. ` +
              `Bump the version in defineEvent to at least ${m.toVersion}, or remove the migration.`,
          );
        }
      }
    }
  }
}

// Boot-time check of an entity's eventVersion/eventMigrations; returns the steps keyed by fromVersion, empty for v1.
function entityEventMigrationSteps(
  entityName: string,
  eventVersion: number,
  migrations: readonly EntityEventMigration[],
): Map<number, RowTransform> {
  assertEventVersion(entityName, eventVersion, migrations);
  const steps = new Map<number, RowTransform>();
  for (const m of migrations) {
    if (m.toVersion !== m.fromVersion + 1 || m.toVersion > eventVersion) {
      throw new Error(
        `Entity "${entityName}" declares an eventMigration v${m.fromVersion} → v${m.toVersion}; ` +
          `steps must advance by exactly one and not exceed eventVersion ${eventVersion}.`,
      );
    }
    steps.set(m.fromVersion, m.transform);
  }
  for (let v = 1; v < eventVersion; v++) {
    if (!steps.has(v)) {
      throw new Error(
        `Entity "${entityName}" declares eventVersion ${eventVersion} but no eventMigration ` +
          `covers the step v${v} → v${v + 1}.`,
      );
    }
  }
  return steps;
}

function assertEventVersion(
  entityName: string,
  eventVersion: number,
  migrations: readonly EntityEventMigration[],
): void {
  if (!isSupportedEventVersion(eventVersion)) {
    throw new Error(
      `Entity "${entityName}" declares eventVersion ${String(eventVersion)}; it must be an integer between 1 and ${MAX_ENTITY_EVENT_VERSION}.`,
    );
  }
  if (eventVersion === 1 && migrations.length > 0) {
    throw new Error(
      `Entity "${entityName}" declares eventMigrations but no eventVersion > 1. Set eventVersion to the target version.`,
    );
  }
}

function isSupportedEventVersion(version: number): boolean {
  return isPositiveInt(version) && version <= MAX_ENTITY_EVENT_VERSION;
}

export function buildEntityEventUpcasterChains(state: RegistryState): void {
  for (const [entityName, entity] of state.entityMap) {
    const eventVersion = entity.eventVersion ?? 1;
    const steps = entityEventMigrationSteps(entityName, eventVersion, entity.eventMigrations ?? []);
    if (eventVersion === 1) continue;
    // A declared verb carries the updated payload shape, so its upcaster adapts like updated.
    const shapes: readonly (readonly [string, EntityLifecycleVerb])[] = [
      ...ENTITY_LIFECYCLE_VERBS.map((verb) => [entityEventName(entityName, verb), verb] as const),
      ...Object.keys(entity.verbs ?? {}).map(
        (verb) => [`${entityName}.${verb}`, "updated"] as const,
      ),
    ];
    for (const [eventType, shapeVerb] of shapes) {
      assertEventTypeUnused(state, eventType);
      const chain = new Map<number, EventUpcastFn>(
        [...steps].map(([from, transform]) => [
          from,
          adaptRowTransformToPayload(shapeVerb, transform),
        ]),
      );
      state.eventUpcasterMap.set(eventType, { currentVersion: eventVersion, chain });
    }
  }
}

function assertEventTypeUnused(state: RegistryState, eventType: string): void {
  if (state.eventUpcasterMap.has(eventType) || state.eventMap.has(eventType)) {
    throw new Error(
      `Entity event type "${eventType}" collides with an already registered event; event types must be unique.`,
    );
  }
}

// A gap in a chain would hand a v2 payload to a consumer expecting v3, so it fails the boot.
export function buildEventUpcasterChains(
  state: RegistryState,
  features: readonly FeatureDefinition[],
): void {
  for (const [qualified, eventDef] of state.eventMap) {
    const chain = eventMigrationsOf(features, qualified);
    assertNoUpcasterGap(qualified, eventDef.version, chain);
    state.eventUpcasterMap.set(qualified, { currentVersion: eventDef.version, chain });
  }
}

function eventMigrationsOf(
  features: readonly FeatureDefinition[],
  qualifiedEvent: string,
): Map<number, EventUpcastFn> {
  const migrations = features.flatMap((feature) =>
    Object.entries(feature.eventMigrations ?? {})
      .filter(([shortName]) => qualify(feature.name, "event", shortName) === qualifiedEvent)
      .flatMap(([, declared]) => declared),
  );
  return new Map(migrations.map((m) => [m.fromVersion, m.transform]));
}

function assertNoUpcasterGap(
  qualified: string,
  version: number,
  chain: ReadonlyMap<number, EventUpcastFn>,
): void {
  for (let v = 1; v < version; v++) {
    if (!chain.has(v)) {
      throw new Error(
        `Event "${qualified}" declares version ${version} but no migration ` +
          `covers the step v${v} → v${v + 1}. Add { fromVersion: ${v}, toVersion: ${v + 1}, transform } to r.defineEvent("${qualified.split(":").pop() ?? qualified}", ...)'s migrations array ` +
          `so stored v${v} payloads can be upcast on read.`,
      );
    }
  }
}

// append(), the single write funnel into kumiko_events, encrypts the catalogued payload fields.
// defineEvent already demands a PII stance; re-checked here so that no other producer of an
// EventDef can make append() ship plaintext.
export function publishEventPiiCatalog(state: RegistryState): void {
  const eventPiiCatalog = new Map<string, EventPiiFields>();
  for (const [qualified, def] of state.eventMap) {
    if (def.piiFields === undefined) {
      throw new Error(
        `Registered event "${qualified}" has no PII stance. Every r.defineEvent(...) call must pass { piiFields: { ... } } or { piiFields: "none" }.`,
      );
    }
    if (def.piiFields === "none") continue;
    eventPiiCatalog.set(qualified, def.piiFields);
  }
  configureEventPiiCatalog(eventPiiCatalog);
}
