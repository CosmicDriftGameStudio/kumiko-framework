import {
  handlerFieldReference,
  parseQn,
  parseRefTarget,
} from "@cosmicdrift/kumiko-framework/engine";
import type { ZodType } from "zod";
import { isCallResultReference } from "./call-references.ts";
import {
  detailQnFor,
  fieldsFor,
  listQnFor,
  personalFieldsOfDetail,
  type ReferenceField,
  type ReferenceLabelsDeps,
  readLabel,
  readLabelByKey,
} from "./reference-label-lookup.ts";
import { batchLabelerFor } from "./reference-labels-batch.ts";
import type { ProposedReferences } from "./types.ts";

export const MAX_REFERENCE_FIELDS_PER_CALL = 10;
export const MAX_REFERENCE_VALUES_PER_FIELD = 10;

export type ReferenceLabelCall = {
  readonly handlerQn: string;
  readonly input: unknown;
};

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.length > 0;
}

function referenceFieldsOf(schema: ZodType, input: unknown): readonly ReferenceField[] {
  if (typeof input !== "object" || input === null || Array.isArray(input)) return [];
  const fields: ReferenceField[] = [];
  for (const [name, raw] of Object.entries(input)) {
    const reference = handlerFieldReference(schema, name);
    if (reference === undefined) continue;
    const values = reference.multiple ? (Array.isArray(raw) ? raw : []) : [raw];
    const usable = values.filter(isNonEmptyString);
    if (usable.length === 0) continue;
    fields.push({
      name,
      values: usable,
      reference: reference.entity,
      by: reference.by,
      multiple: reference.multiple,
    });
  }
  return fields;
}

type ValueLabeler = (value: string) => Promise<string | undefined>;

function valueLabelerFor(
  deps: ReferenceLabelsDeps,
  handlerFeature: string,
  field: ReferenceField,
): ValueLabeler | undefined {
  const target = parseRefTarget(field.reference, handlerFeature);
  const fields = fieldsFor(deps.labelFields, target);
  if (field.by === undefined) {
    const detailQn = detailQnFor(deps.registry, target.featureName, target.entityName);
    if (detailQn === undefined) return undefined;
    const personalFields = personalFieldsOfDetail(deps.registry, detailQn);
    return (value) => readLabel(deps, detailQn, value, fields, personalFields);
  }
  const { by } = field;
  const listQn = listQnFor(deps.registry, target.featureName, target.entityName);
  if (listQn === undefined) return undefined;
  const personalFields = personalFieldsOfDetail(deps.registry, listQn);
  return (value) => readLabelByKey(deps, listQn, by, value, fields, personalFields);
}

async function labelForField(
  deps: ReferenceLabelsDeps,
  handlerFeature: string,
  field: ReferenceField,
): Promise<readonly [string, ProposedReferences[string]] | undefined> {
  const values = field.values
    // A record an earlier step creates does not exist yet; the card names that step instead.
    .filter((value) => !isCallResultReference(value))
    .slice(0, MAX_REFERENCE_VALUES_PER_FIELD);
  const batchLabeler =
    field.multiple && values.length > 1 ? batchLabelerFor(deps, handlerFeature, field) : undefined;
  const batched = batchLabeler === undefined ? undefined : await batchLabeler(values);
  // A value the batch left out may still resolve one by one (list filter ignored, default list filters, cut-off page).
  const labeler = valueLabelerFor(deps, handlerFeature, field);
  if (batched === undefined && labeler === undefined) return undefined;
  const resolved = await Promise.all(
    values.map(async (value) => {
      const label = batched?.get(value) ?? (await labeler?.(value));
      return label === undefined ? undefined : { id: value, label };
    }),
  );
  const labels = resolved.filter((entry) => entry !== undefined);
  if (labels.length === 0) return undefined;
  if (field.multiple) return [field.name, labels];
  const [single] = labels;
  return single === undefined ? undefined : [field.name, single];
}

/** Display names for the top-level input fields that reference an entity, read as the caller. Fields without a resolvable name are left out so the card keeps showing the id. */
export async function resolveReferenceLabels(
  deps: ReferenceLabelsDeps,
  call: ReferenceLabelCall,
): Promise<ProposedReferences | undefined> {
  const handler = deps.registry.getAllWriteHandlers().get(call.handlerQn);
  if (handler === undefined) return undefined;
  const handlerFeature = parseQn(call.handlerQn).scope;
  const resolved = await Promise.all(
    referenceFieldsOf(handler.schema, call.input)
      .slice(0, MAX_REFERENCE_FIELDS_PER_CALL)
      .map((field) => labelForField(deps, handlerFeature, field)),
  );
  const entries = resolved.filter((entry) => entry !== undefined);
  return entries.length === 0 ? undefined : Object.fromEntries(entries);
}
