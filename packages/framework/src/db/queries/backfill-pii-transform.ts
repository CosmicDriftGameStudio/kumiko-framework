import { type EntityDefinition, isDeclaredEntityVerb } from "@cosmicdrift/kumiko-types/fields";
import type { EventPiiFields } from "@cosmicdrift/kumiko-types/handlers";
import { isOneOf, isPlainObject } from "@cosmicdrift/kumiko-types/type-guards";
import { isPiiCiphertext, PII_ERASED_SENTINEL } from "../../crypto/pii-field-encryption.ts";
import { resolveEventSubject, SubjectResolutionError } from "../../crypto/subject-resolver.ts";
import { entityEventName } from "../event-store-executor-context.ts";
import { encryptField, type FieldOutcome, type PiiFieldSlot } from "./backfill-pii-encrypt.ts";
import type {
  BackfillBatchScope,
  EventRow,
  PiiEntityTarget,
  ProjectionOwner,
  StreamHistoryEvent,
} from "./backfill-pii-lookups.ts";
import { resolveOwnerSubject } from "./backfill-pii-owner-resolution.ts";
import { rekeyField } from "./backfill-pii-rekey.ts";

const LIFECYCLE_VERBS = ["created", "updated", "deleted", "restored", "forgotten"] as const;

type EventFieldCounters = {
  encrypted: number;
  erased: number;
  rekeyed: number;
  ownerFromProjection: number;
  erasedUnresolvable: number;
};

type EventTransformScope = {
  readonly batch: BackfillBatchScope;
  readonly row: EventRow;
  readonly payload: Record<string, unknown>;
  readonly counters: EventFieldCounters;
};

type LifecycleContext = {
  readonly target: PiiEntityTarget;
  readonly projectionOwnerRow: Record<string, unknown> | undefined;
  readonly stateBefore: Record<string, unknown>;
};

// Returns the re-encrypted copy of the payload, or null when nothing in it has to change.
export async function transformEvent(
  batch: BackfillBatchScope,
  row: EventRow,
  projectionOwners: ReadonlyMap<string, ProjectionOwner> | undefined,
  streamHistory: readonly StreamHistoryEvent[] | undefined,
): Promise<(EventFieldCounters & { readonly payload: Record<string, unknown> }) | null> {
  const counters: EventFieldCounters = {
    encrypted: 0,
    erased: 0,
    rekeyed: 0,
    ownerFromProjection: 0,
    erasedUnresolvable: 0,
  };
  const payload = structuredClone(row.payload);
  const scope: EventTransformScope = { batch, row, payload, counters };

  const catalogFields = batch.eventCatalog.get(row.type);
  if (catalogFields) {
    await encryptCatalogFields(scope, catalogFields);
  } else {
    const target = batch.entityTargets.get(row.aggregate_type);
    if (!target || !isLifecycleEventOf(row.type, row.aggregate_type, target.entity)) return null;
    await encryptLifecycleSections(scope, {
      target,
      projectionOwnerRow: projectionOwnerRowOfTenant(
        projectionOwners?.get(row.aggregate_id),
        row.tenant_id,
      ),
      stateBefore: streamStateBefore(streamHistory, row, target.entity),
    });
  }

  if (counters.encrypted === 0 && counters.erased === 0 && counters.rekeyed === 0) return null;
  return { payload, ...counters };
}

async function encryptCatalogFields(
  { batch, row, payload, counters }: EventTransformScope,
  catalogFields: EventPiiFields,
): Promise<void> {
  for (const [field, spec] of Object.entries(catalogFields)) {
    let subject: ReturnType<typeof resolveEventSubject>;
    try {
      subject = resolveEventSubject(field, spec, payload, {
        tenantId: row.tenant_id,
        aggregateType: row.aggregate_type,
        aggregateId: row.aggregate_id,
      });
    } catch (e) {
      // Re-thrown as a plain Error: the owner-resolution retry hint added for
      // SubjectResolutionError only applies to entity events.
      if (!(e instanceof SubjectResolutionError)) throw e;
      throw new Error(
        `catalog event subject unresolvable: ${e.message} (fix aggregate_type/tenant_id or the piiFields declaration)`,
      );
    }
    if (subject === null) continue;
    const slot = { section: payload, field };
    bump(counters, await encryptField(batch, slot, subject, row.aggregate_id));
  }
}

function bump(counters: EventFieldCounters, outcome: FieldOutcome): void {
  if (outcome === "encrypted") counters.encrypted++;
  if (outcome === "erased") counters.erased++;
}

async function encryptLifecycleSections(
  scope: EventTransformScope,
  context: LifecycleContext,
): Promise<void> {
  const { row, payload } = scope;
  for (const section of lifecycleSections(payload)) {
    const view = lifecycleSubjectView(section, payload, row.aggregate_id, context.stateBefore);
    for (const field of context.target.piiFields) {
      await encryptLifecycleField(scope, context, { section, field }, view);
    }
  }
}

async function encryptLifecycleField(
  { batch, row, payload, counters }: EventTransformScope,
  { target, projectionOwnerRow }: LifecycleContext,
  { section, field }: PiiFieldSlot,
  view: ReturnType<typeof lifecycleSubjectView>,
): Promise<void> {
  const value = section[field];
  // skip: nothing stored in this field
  if (value === null || value === undefined) return;
  // A jsonb field holds any JSON value; a string that is neither ciphertext nor the
  // sentinel is a plaintext scalar and gets the JSON format (the v2 text format must
  // not reach a jsonb column).
  const isJsonbField = target.entity.fields[field]?.type === "jsonb";
  // skip: a non-string in a text column is not personal text
  if (!isJsonbField && typeof value !== "string") return;
  // Already-ciphertext/sentinel fields must never enter the encrypt/erase
  // owner resolution — an unresolvable owner on an already-handled field
  // must stay untouched, not get erased by stage 3.
  if (isPiiCiphertext(value)) {
    // skip: moving existing ciphertext is opt-in
    if (!batch.options.rekeyTenantKeyedOwnerFields) return;
    const { entity } = target;
    const stored = { entity, section, field, ciphertext: value, row, payload };
    await rekeyField(batch, { ...stored, ...view, projectionOwnerRow }, counters);
    // skip: already encrypted, only the key may move
    return;
  }
  // skip: already erased
  if (value === PII_ERASED_SENTINEL) return;

  const resolution = resolveOwnerSubject(
    target.entity,
    field,
    view.subjectSource,
    view.ownerFallback,
    projectionOwnerRow,
    row.tenant_id,
    row.aggregate_type,
  );
  // skip: the field has no subject annotation
  if (resolution.kind === "unannotated") return;
  if (resolution.kind === "unresolved") {
    if (!batch.options.eraseUnresolvableSubjects) throw resolution.error;
    section[field] = PII_ERASED_SENTINEL;
    counters.erased++;
    counters.erasedUnresolvable++;
    // skip: erased instead of encrypted
    return;
  }
  if (resolution.viaProjection) counters.ownerFromProjection++;
  const slot = { section, field, isJsonbField };
  bump(counters, await encryptField(batch, slot, resolution.subject, row.aggregate_id));
}

// aggregate_id is only unique per tenant: another tenant's projection row must not name the owner.
function projectionOwnerRowOfTenant(
  owner: ProjectionOwner | undefined,
  tenantId: string,
): Record<string, unknown> | undefined {
  if (owner === undefined) return undefined;
  return owner.tenantId === undefined || owner.tenantId === tenantId ? owner.fields : undefined;
}

// The row as the stream had it right before `row`: created sets the fields, every later
// lifecycle event with changes overlays them.
function streamStateBefore(
  history: readonly StreamHistoryEvent[] | undefined,
  row: EventRow,
  entity: EntityDefinition,
): Record<string, unknown> {
  const createdType = entityEventName(row.aggregate_type, "created");
  const rowId = BigInt(row.id);
  let state: Record<string, unknown> = {};
  for (const event of history ?? []) {
    if (BigInt(event.id) >= rowId) break;
    if (!isLifecycleEventOf(event.type, row.aggregate_type, entity)) continue;
    const changes = event.payload["changes"];
    if (event.type === createdType) state = { ...event.payload };
    else if (isPlainObject(changes)) state = { ...state, ...changes };
  }
  return state;
}

export function isLifecycleEventOf(
  eventType: string,
  aggregateType: string,
  entity: Pick<EntityDefinition, "verbs"> | undefined,
): boolean {
  if (!eventType.startsWith(`${aggregateType}.`)) return false;
  const verb = eventType.slice(aggregateType.length + 1);
  return isOneOf(LIFECYCLE_VERBS, verb) || isDeclaredEntityVerb(entity, verb);
}

// created events carry the fields flat; updated carries { changes, previous };
// deleted/forgotten/restored carry { previous }. Returned sections are the
// mutable objects INSIDE the payload clone — encryptField writes in place.
export function lifecycleSections(payload: Record<string, unknown>): Record<string, unknown>[] {
  const sections = [payload["changes"], payload["previous"]].filter(isPlainObject);
  return sections.length > 0 ? sections : [payload];
}

// Same view the live write path resolves from: changes see the merged row,
// previous sees the row before the event with the owner the same event sets as
// fallback. stateBefore fills the keys a slim previous leaves out. aggregate_id
// backs the self-subject when a section lacks the id column.
function lifecycleSubjectView(
  section: Record<string, unknown>,
  payload: Record<string, unknown>,
  aggregateId: string,
  stateBefore: Record<string, unknown>,
): { subjectSource: Record<string, unknown>; ownerFallback: Record<string, unknown> | undefined } {
  const changes = isPlainObject(payload["changes"]) ? payload["changes"] : undefined;
  const previous = isPlainObject(payload["previous"]) ? payload["previous"] : undefined;
  if (section === changes) {
    return {
      subjectSource: { id: aggregateId, ...stateBefore, ...previous, ...changes },
      ownerFallback: undefined,
    };
  }
  if (section === previous) {
    return {
      subjectSource: { id: aggregateId, ...stateBefore, ...section },
      ownerFallback: changes,
    };
  }
  return { subjectSource: { id: aggregateId, ...section }, ownerFallback: undefined };
}
