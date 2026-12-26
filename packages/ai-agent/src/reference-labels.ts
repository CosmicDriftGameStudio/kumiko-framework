import {
  handlerFieldReference,
  handlerFieldReferences,
  parseQn,
  parseRefTarget,
} from "@cosmicdrift/kumiko-framework/engine";
import { isPlainObject } from "@cosmicdrift/kumiko-types/type-guards";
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
  return [...fields, ...listElementReferenceFieldsOf(schema, input)];
}

/** References inside the objects of a list field (`rows[].customerId`), named `rows.customerId`. */
function listElementReferenceFieldsOf(schema: ZodType, input: object): readonly ReferenceField[] {
  return handlerFieldReferences(schema).flatMap(({ segments, reference }) => {
    const [list, element, leaf, ...deeper] = segments;
    if (list?.kind !== "field" || element?.kind !== "element" || leaf?.kind !== "field") return [];
    if (deeper.length > 0 || reference.multiple) return [];
    const elements: unknown = Reflect.get(input, list.name);
    if (!Array.isArray(elements)) return [];
    const values = elements
      .filter(isPlainObject)
      .map((item) => item[leaf.name])
      .filter(isNonEmptyString);
    if (values.length === 0) return [];
    return [
      {
        name: `${list.name}.${leaf.name}`,
        values: [...new Set(values)],
        reference: reference.entity,
        by: reference.by,
        multiple: true,
      },
    ];
  });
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

/** Display names for the input fields that reference an entity, top-level or inside a list of objects, read as the caller. Fields without a resolvable name are left out so the card keeps showing the id. */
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
