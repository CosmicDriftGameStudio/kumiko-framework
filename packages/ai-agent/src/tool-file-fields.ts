// Detects the file/image fields a write tool takes and lets the model name an attachment
// of the conversation for them instead of a fileRef uuid it can never know.

import type {
  ToolCatalog,
  ToolDefinition,
  ToolDispatchDescriptor,
} from "@cosmicdrift/kumiko-bundled-features/agent-tools";
import {
  type EntityDefinition,
  type FieldDefinition,
  handlerFieldReference,
} from "@cosmicdrift/kumiko-framework/engine";
import { isPlainObject } from "@cosmicdrift/kumiko-types/type-guards";
import type { ZodType } from "zod";
import * as z from "zod";
import { isAttachmentLabel } from "./attachments.ts";

export type ToolFileField = {
  readonly name: string;
  readonly multiple: boolean;
  readonly accept?: readonly string[];
  readonly maxSize?: string;
  /** Agent-UX lock, not an authorization boundary: when the call goes through the agent with
   *  attachments enabled, only an attachment label of the conversation is accepted, never a raw
   *  fileRef id. A direct HTTP call to the same handler skips it, so a handler without framework
   *  file logic must check every id itself (see `assertOwnFileRefs`). */
  readonly labelsOnly?: true;
};

export type ToolFileFieldsByQn = ReadonlyMap<string, readonly ToolFileField[]>;

type FileFieldDefinition = Extract<
  FieldDefinition,
  { readonly type: "file" | "image" | "files" | "images" }
>;

function isFileFieldDefinition(field: FieldDefinition): field is FileFieldDefinition {
  return (
    field.type === "file" ||
    field.type === "image" ||
    field.type === "files" ||
    field.type === "images"
  );
}

function inputPropertyNames(inputSchema: Readonly<Record<string, unknown>>): ReadonlySet<string> {
  const properties = inputSchema["properties"];
  return new Set(isPlainObject(properties) ? Object.keys(properties) : []);
}

/** File fields of `entity` that the tool's input schema exposes under the same name. */
export function fileFieldsOfTool(
  entity: EntityDefinition,
  inputSchema: Readonly<Record<string, unknown>>,
): readonly ToolFileField[] {
  const exposed = inputPropertyNames(inputSchema);
  const fields: ToolFileField[] = [];
  for (const [name, field] of Object.entries(entity.fields)) {
    if (!exposed.has(name) || !isFileFieldDefinition(field)) continue;
    fields.push({
      name,
      multiple: field.type === "files" || field.type === "images",
      labelsOnly: true,
      ...(field.accept !== undefined && { accept: field.accept }),
      ...(field.maxSize !== undefined && { maxSize: field.maxSize }),
    });
  }
  return fields;
}

function writeDescriptorEntity(descriptor: ToolDispatchDescriptor | undefined): string | undefined {
  return descriptor?.kind === "server" && descriptor.op === "write" ? descriptor.entity : undefined;
}

export const KUMIKO_FILE_FIELD_META_KEY = "kumikoFileField";

const FILE_FIELD_KINDS = ["file", "image", "files", "images"] as const;

export type KumikoFileFieldMeta = {
  readonly kind: (typeof FILE_FIELD_KINDS)[number];
  readonly accept?: readonly string[];
  readonly maxSize?: string;
};

/** `maxSize` has the format `parseMaxSize` accepts for an entity file field. */
const fileFieldMetaSchema = z.object({
  kind: z.enum(FILE_FIELD_KINDS),
  accept: z.array(z.string().min(1).max(32)).optional(),
  maxSize: z
    .string()
    .regex(/^\d+(kb|mb|gb)$/i)
    .optional(),
});

/** Marks a field of a write handler's input schema as a file field:
 *  `z.array(z.uuid()).meta(kumikoFileField({ kind: "images" }))`. Throws on invalid meta, so a
 *  typo fails when the module loads. The field accepts attachment labels only. */
export function kumikoFileField(meta: KumikoFileFieldMeta): Record<string, KumikoFileFieldMeta> {
  fileFieldMetaSchema.parse(meta);
  return { [KUMIKO_FILE_FIELD_META_KEY]: meta };
}

const MAX_WRAPPER_DEPTH = 8;

function innerTypeOf(schema: ZodType): ZodType | undefined {
  // `.transform()` / `.pipe()` wrap the field in a pipe whose input side carries the meta.
  const inner: unknown =
    schema instanceof z.ZodPipe ? schema.def.in : Reflect.get(schema.def, "innerType");
  return inner instanceof z.ZodType ? inner : undefined;
}

// `.optional()` / `.nullable()` after `.meta()` hide the meta from the outer type.
function fileFieldMetaOf(fieldSchema: ZodType): KumikoFileFieldMeta | undefined {
  let current: ZodType | undefined = fieldSchema;
  for (let depth = 0; depth < MAX_WRAPPER_DEPTH && current !== undefined; depth++) {
    const meta: unknown = current.meta();
    if (isPlainObject(meta) && KUMIKO_FILE_FIELD_META_KEY in meta) {
      const parsed = fileFieldMetaSchema.safeParse(meta[KUMIKO_FILE_FIELD_META_KEY]);
      return parsed.success ? parsed.data : undefined;
    }
    current = innerTypeOf(current);
  }
  return undefined;
}

/** Top-level input fields of a write handler that declare file semantics through zod meta, so a
 *  tool can take files without an entity file field. Invalid meta is ignored. */
export function fileFieldsOfHandlerSchema(
  handlerSchema: ZodType,
  inputSchema: Readonly<Record<string, unknown>>,
): readonly ToolFileField[] {
  let object: ZodType | undefined = handlerSchema;
  for (let depth = 0; depth < MAX_WRAPPER_DEPTH && object !== undefined; depth++) {
    if (object instanceof z.ZodObject) break;
    object = innerTypeOf(object);
  }
  if (!(object instanceof z.ZodObject)) return [];
  const exposed = inputPropertyNames(inputSchema);
  const fields: ToolFileField[] = [];
  for (const [name, fieldSchema] of Object.entries(object.shape)) {
    if (!exposed.has(name) || !(fieldSchema instanceof z.ZodType)) continue;
    const meta = fileFieldMetaOf(fieldSchema);
    if (meta === undefined) continue;
    fields.push({
      name,
      multiple: meta.kind === "files" || meta.kind === "images",
      labelsOnly: true,
      ...(meta.accept !== undefined && { accept: meta.accept }),
      ...(meta.maxSize !== undefined && { maxSize: meta.maxSize }),
    });
  }
  return fields;
}

/** Write tools only: a query never binds a file. Keyed by handler QN, which is what the
 *  dispatcher sees. An entity file field wins over a meta-declared field of the same name. */
export function toolFileFieldsByQn(
  registry: { getEntity(entityName: string): EntityDefinition | undefined } & WriteHandlerSchemas,
  catalog: ToolCatalog,
): ToolFileFieldsByQn {
  const byQn = new Map<string, readonly ToolFileField[]>();
  const writeHandlers = registry.getAllWriteHandlers();
  for (const tool of catalog.tools) {
    const descriptor = catalog.dispatchTable.get(tool.name);
    if (descriptor?.kind !== "server" || descriptor.op !== "write") continue;
    const entityName = writeDescriptorEntity(descriptor);
    const entity = entityName === undefined ? undefined : registry.getEntity(entityName);
    const entityFields = entity ? fileFieldsOfTool(entity, tool.inputSchema) : [];
    const handler = writeHandlers.get(descriptor.qn);
    const metaFields = handler ? fileFieldsOfHandlerSchema(handler.schema, tool.inputSchema) : [];
    const taken = new Set(entityFields.map((field) => field.name));
    const fields = [...entityFields, ...metaFields.filter((field) => !taken.has(field.name))];
    if (fields.length > 0) byQn.set(descriptor.qn, fields);
  }
  return byQn;
}

const UUID_JSON_SCHEMA_PATTERN = z.toJSONSchema(z.uuid()).pattern;

function withoutUuidFormatDeep(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withoutUuidFormatDeep);
  return isPlainObject(value) ? withoutUuidFormat(value) : value;
}

/** Drops the uuid `format` and the `pattern` zod derives from it, so a provider that enforces the
 *  schema accepts a label or step reference where the real schema later demands the uuid. */
export function withoutUuidFormat(schema: Record<string, unknown>): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(schema)) {
    if (key === "format" && value === "uuid") continue;
    if (key === "pattern" && value === UUID_JSON_SCHEMA_PATTERN) continue;
    result[key] = withoutUuidFormatDeep(value);
  }
  return result;
}

export type WriteHandlerSchemas = {
  getAllWriteHandlers(): ReadonlyMap<string, { readonly schema: ZodType }>;
};

const STEP_REFERENCE_HINT = 'or "$stepN.id" for a record an earlier step of the same plan creates';

function stepReferenceDescription(original: unknown): string {
  return typeof original === "string" && original.length > 0
    ? `${original} (${STEP_REFERENCE_HINT})`
    : `Record id, ${STEP_REFERENCE_HINT}.`;
}

const SCHEMA_VARIANT_KEYS = ["anyOf", "oneOf", "allOf"] as const;

/** Whatever shape the reference id has, a `$stepN.id` must pass a provider that enforces the schema. */
function withoutFormatAndPattern(property: Record<string, unknown>): Record<string, unknown> {
  const { format: _format, pattern: _pattern, ...rest } = property;
  for (const key of SCHEMA_VARIANT_KEYS) {
    const variants = rest[key];
    if (Array.isArray(variants)) {
      rest[key] = variants.map((variant) =>
        isPlainObject(variant) ? withoutFormatAndPattern(variant) : variant,
      );
    }
  }
  return rest;
}

// A step yields one record id: wrong for a field that takes a business key (`by`) or an array.
function yieldsStepReferenceId(handlerSchema: ZodType, field: string): boolean {
  const reference = handlerFieldReference(handlerSchema, field);
  return reference !== undefined && reference.by === undefined && !reference.multiple;
}

function withStepReferenceProperties(
  inputSchema: Readonly<Record<string, unknown>>,
  handlerSchema: ZodType,
): Readonly<Record<string, unknown>> {
  const properties = inputSchema["properties"];
  if (!isPlainObject(properties)) return inputSchema;
  const rewritten: Record<string, unknown> = { ...properties };
  let changed = false;
  for (const [name, property] of Object.entries(properties)) {
    if (!isPlainObject(property) || !yieldsStepReferenceId(handlerSchema, name)) continue;
    rewritten[name] = {
      ...withoutFormatAndPattern(property),
      description: stepReferenceDescription(property["description"]),
    };
    changed = true;
  }
  return changed ? { ...inputSchema, properties: rewritten } : inputSchema;
}

/** The model may name a record an earlier step of the plan creates (`$stepN.id`) in a reference
 *  field; the ids are swapped in before dispatch, which validates against the real schema. */
export function withStepReferenceFields(
  catalog: ToolCatalog,
  registry: WriteHandlerSchemas,
): ToolCatalog {
  const writeHandlers = registry.getAllWriteHandlers();
  const tools = catalog.tools.map((tool): ToolDefinition => {
    const descriptor = catalog.dispatchTable.get(tool.name);
    if (descriptor?.kind !== "server" || descriptor.op !== "write") return tool;
    const handler = writeHandlers.get(descriptor.qn);
    if (handler === undefined) return tool;
    const inputSchema = withStepReferenceProperties(tool.inputSchema, handler.schema);
    return inputSchema === tool.inputSchema ? tool : { ...tool, inputSchema };
  });
  return { tools, dispatchTable: catalog.dispatchTable };
}

function labelDescription(field: ToolFileField, original: unknown): string {
  const accepts =
    field.accept !== undefined && field.accept.length > 0
      ? ` Accepted file types: ${field.accept.join(", ")}.`
      : "";
  const subject = field.multiple ? "attachment labels" : "an attachment label";
  const base = `Pass ${subject} (e.g. "attachment:1") of file(s) the user attached to this conversation.${accepts}`;
  return typeof original === "string" && original.length > 0 ? `${original} ${base}` : base;
}

function withAttachmentLabelProperty(
  inputSchema: Readonly<Record<string, unknown>>,
  fields: readonly ToolFileField[],
): Readonly<Record<string, unknown>> {
  const properties = inputSchema["properties"];
  if (!isPlainObject(properties)) return inputSchema;
  const rewritten: Record<string, unknown> = { ...properties };
  for (const field of fields) {
    const original = properties[field.name];
    if (!isPlainObject(original)) continue;
    rewritten[field.name] = {
      ...withoutUuidFormat(original),
      description: labelDescription(field, original["description"]),
    };
  }
  return { ...inputSchema, properties: rewritten };
}

/** The model sees file fields as plain strings that take an attachment label, not a uuid. */
export function withAttachmentLabelFileFields(
  catalog: ToolCatalog,
  fieldsByQn: ToolFileFieldsByQn,
): ToolCatalog {
  if (fieldsByQn.size === 0) return catalog;
  const tools = catalog.tools.map((tool): ToolDefinition => {
    const descriptor = catalog.dispatchTable.get(tool.name);
    const fields = descriptor?.kind === "server" ? fieldsByQn.get(descriptor.qn) : undefined;
    if (!fields) return tool;
    return { ...tool, inputSchema: withAttachmentLabelProperty(tool.inputSchema, fields) };
  });
  return { tools, dispatchTable: catalog.dispatchTable };
}

/** Every attachment label an input names in one of the tool's file fields. */
export function attachmentLabelsIn(
  fields: readonly ToolFileField[],
  input: Readonly<Record<string, unknown>>,
): readonly string[] {
  const labels: string[] = [];
  for (const field of fields) {
    const value = input[field.name];
    if (isAttachmentLabel(value)) labels.push(value);
    else if (Array.isArray(value)) labels.push(...value.filter(isAttachmentLabel));
  }
  return labels;
}

export function callCarriesAttachmentLabel(
  catalog: ToolCatalog,
  fieldsByQn: ToolFileFieldsByQn,
  call: { readonly name: string; readonly input: Readonly<Record<string, unknown>> },
): boolean {
  const descriptor = catalog.dispatchTable.get(call.name);
  const fields = descriptor?.kind === "server" ? fieldsByQn.get(descriptor.qn) : undefined;
  return fields !== undefined && attachmentLabelsIn(fields, call.input).length > 0;
}
