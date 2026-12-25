import type { ToolDispatcher } from "@cosmicdrift/kumiko-bundled-features/agent-tools";
import {
  type EntityDefinition,
  type FieldDefinition,
  type HandlerContext,
  parseQn,
  type SessionUser,
  toKebab,
} from "@cosmicdrift/kumiko-framework/engine";
import { AccessDeniedError, NotFoundError } from "@cosmicdrift/kumiko-framework/errors";
import { PII_ERASED_SENTINEL } from "@cosmicdrift/kumiko-types/kms-adapter-types";
import type { ZodType } from "zod";
import { isRecordWithId } from "./record.ts";
import { cleanLabelText, nameLabelFromData } from "./written-records.ts";

const MAX_REFERENCE_LABEL_LENGTH = 120;

export type ReferenceLabelsRegistry = {
  getAllWriteHandlers(): ReadonlyMap<string, { readonly schema: ZodType }>;
  getAllQueryHandlers(): ReadonlyMap<string, unknown>;
  getHandlerEntity(qualifiedHandler: string): string | undefined;
  getEntity(entityName: string): EntityDefinition | undefined;
};

/** `"<feature>:<entity>"` to the ordered record fields that form the label. */
export type ReferenceLabelFields = Readonly<Record<string, readonly string[]>>;

export type ReferenceLabelsDeps = {
  readonly labelFields?: ReferenceLabelFields;
  readonly registry: ReferenceLabelsRegistry;
  readonly dispatcher: ToolDispatcher;
  readonly user: SessionUser;
  readonly log?: HandlerContext["obs"]["log"];
};

export type ReferenceField = {
  readonly name: string;
  /** Record ids, or values of the `by` field when `by` is set; one entry unless the field is `multiple`. */
  readonly values: readonly string[];
  readonly reference: string;
  readonly by: string | undefined;
  readonly multiple: boolean;
};

// Entity names are matched kebab-normalized: the reference meta and the registry may differ in casing.
export function detailQnFor(
  registry: ReferenceLabelsRegistry,
  featureName: string,
  entityName: string,
): string | undefined {
  const wantedFeature = toKebab(featureName);
  const wantedEntity = toKebab(entityName);
  for (const qn of registry.getAllQueryHandlers().keys()) {
    const registryEntity = registry.getHandlerEntity(qn);
    if (registryEntity === undefined || !qn.endsWith(`:${registryEntity}:detail`)) continue;
    if (parseQn(qn).scope === wantedFeature && toKebab(registryEntity) === wantedEntity) return qn;
  }
  return undefined;
}

export function listQnFor(
  registry: ReferenceLabelsRegistry,
  featureName: string,
  entityName: string,
): string | undefined {
  const wantedFeature = toKebab(featureName);
  const wantedEntity = toKebab(entityName);
  for (const qn of registry.getAllQueryHandlers().keys()) {
    const registryEntity = registry.getHandlerEntity(qn);
    if (registryEntity === undefined || !qn.endsWith(`:${registryEntity}:list`)) continue;
    if (parseQn(qn).scope === wantedFeature && toKebab(registryEntity) === wantedEntity) return qn;
  }
  return undefined;
}

function entityQueryForName(
  registry: ReferenceLabelsRegistry,
  entityName: string,
  verb: "detail" | "list",
): { readonly qn: string; readonly featureName: string } | undefined {
  const wantedEntity = toKebab(entityName);
  for (const qn of registry.getAllQueryHandlers().keys()) {
    const registryEntity = registry.getHandlerEntity(qn);
    if (registryEntity === undefined || !qn.endsWith(`:${registryEntity}:${verb}`)) continue;
    if (toKebab(registryEntity) === wantedEntity) {
      return { qn, featureName: parseQn(qn).scope };
    }
  }
  return undefined;
}

/** Detail query of an entity known only by name; the feature comes from the query's own QN. */
export function detailQnForEntityName(
  registry: ReferenceLabelsRegistry,
  entityName: string,
): { readonly detailQn: string; readonly featureName: string } | undefined {
  const found = entityQueryForName(registry, entityName, "detail");
  return found === undefined ? undefined : { detailQn: found.qn, featureName: found.featureName };
}

/** List query of an entity known only by name. */
export function listQnForEntityName(
  registry: ReferenceLabelsRegistry,
  entityName: string,
): string | undefined {
  return entityQueryForName(registry, entityName, "list")?.qn;
}

export function fieldsFor(
  labelFields: ReferenceLabelFields | undefined,
  target: { readonly featureName: string; readonly entityName: string },
): readonly string[] | undefined {
  if (labelFields === undefined) return undefined;
  const wanted = `${toKebab(target.featureName)}:${toKebab(target.entityName)}`;
  for (const [key, fields] of Object.entries(labelFields)) {
    const [feature = "", ...entityParts] = key.split(":");
    if (`${toKebab(feature)}:${toKebab(entityParts.join(":"))}` === wanted) return fields;
  }
  return undefined;
}

const NO_PERSONAL_FIELDS: ReadonlySet<string> = new Set();

export function withoutKeys(data: object, keys: ReadonlySet<string>): object {
  return keys.size === 0
    ? data
    : Object.fromEntries(Object.entries(data).filter(([key]) => !keys.has(key)));
}

function isPersonalField(field: FieldDefinition): boolean {
  return (
    ("pii" in field && Boolean(field.pii)) ||
    ("userOwned" in field && Boolean(field.userOwned)) ||
    ("recordOwned" in field && Boolean(field.recordOwned))
  );
}

// A label is copied into the persisted proposal, where a later erasure of the entity row cannot reach it.
export function personalFieldsOf(entity: EntityDefinition | undefined): ReadonlySet<string> {
  if (entity === undefined) return NO_PERSONAL_FIELDS;
  return new Set(
    Object.entries(entity.fields).flatMap(([name, field]) =>
      isPersonalField(field) ? [name] : [],
    ),
  );
}

export function personalFieldsOfDetail(
  registry: ReferenceLabelsRegistry,
  detailQn: string,
): ReadonlySet<string> {
  const entityName = registry.getHandlerEntity(detailQn);
  return personalFieldsOf(entityName === undefined ? undefined : registry.getEntity(entityName));
}

function isUsableLabelPart(value: unknown): value is string | number {
  if (typeof value === "number") return Number.isFinite(value);
  return typeof value === "string" && value !== PII_ERASED_SENTINEL;
}

/** Joins the configured fields of a record into one label; falls back to name/title/label when none yields text. */
export function referenceLabelFromRecord(
  data: object,
  fields: readonly string[] | undefined,
): string | undefined {
  const parts = (fields ?? [])
    .map((field) => (data as Readonly<Record<string, unknown>>)[field])
    .filter(isUsableLabelPart)
    .map(String);
  const joined = cleanLabelText(parts.join(" "));
  const label = joined.length > 0 ? joined : nameLabelFromData(data);
  return label === undefined
    ? undefined
    : Array.from(label).slice(0, MAX_REFERENCE_LABEL_LENGTH).join("");
}

// Dispatches as the caller: the framework applies tenant scoping and read access, so a record the
// user cannot read comes back as an error or nothing and the field keeps its raw id.
export async function readLabel(
  deps: ReferenceLabelsDeps,
  detailQn: string,
  id: string,
  fields: readonly string[] | undefined,
  personalFields: ReadonlySet<string> = NO_PERSONAL_FIELDS,
): Promise<string | undefined> {
  try {
    const data = await deps.dispatcher.query(detailQn, { id }, deps.user);
    if (!isRecordWithId(data) || data.id !== id) return undefined;
    return referenceLabelFromRecord(withoutKeys(data, personalFields), fields);
  } catch (error) {
    // No access or no record is the expected "keep the raw id" case; anything else is worth a trace, without the id.
    if (!(error instanceof AccessDeniedError || error instanceof NotFoundError)) {
      deps.log?.warn("[ai-agent] reference label lookup failed", {
        detailQn,
        error: error instanceof Error ? error.name : "unknown",
      });
    }
    return undefined;
  }
}

export function errorIsExpectedMiss(error: unknown): boolean {
  return error instanceof AccessDeniedError || error instanceof NotFoundError;
}

// A `by` field holds a business key, not an id, so the record is found through the list query. The
// label is only taken when exactly one row carries that key: an unfilterable field would otherwise
// return unrelated rows, and two rows with the same key leave it unclear which one is meant.
export async function readLabelByKey(
  deps: ReferenceLabelsDeps,
  listQn: string,
  by: string,
  value: string,
  fields: readonly string[] | undefined,
  personalFields: ReadonlySet<string>,
): Promise<string | undefined> {
  try {
    const result = await deps.dispatcher.query(
      listQn,
      { filters: [{ field: by, op: "eq", value }], limit: 2 },
      deps.user,
    );
    const rows = isRecordWithRows(result) ? result.rows : [];
    const matches = rows.filter(
      (row): row is Record<string, unknown> =>
        typeof row === "object" && row !== null && (row as Record<string, unknown>)[by] === value,
    );
    if (rows.length !== 1 || matches.length !== 1 || matches[0] === undefined) return undefined;
    return referenceLabelFromRecord(withoutKeys(matches[0], personalFields), fields);
  } catch (error) {
    if (!errorIsExpectedMiss(error)) {
      deps.log?.warn("[ai-agent] reference label lookup failed", {
        listQn,
        error: error instanceof Error ? error.name : "unknown",
      });
    }
    return undefined;
  }
}

export function isRecordWithRows(value: unknown): value is { readonly rows: readonly unknown[] } {
  return (
    typeof value === "object" &&
    value !== null &&
    Array.isArray((value as { readonly rows?: unknown }).rows)
  );
}
