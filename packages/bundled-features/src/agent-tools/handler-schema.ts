import type { QueryHandlerDef, WriteHandlerDef } from "@cosmicdrift/kumiko-framework/engine";
import { SYSTEM_ONLY_JSON_SCHEMA_KEY } from "@cosmicdrift/kumiko-framework/engine";
import { isPlainObject } from "@cosmicdrift/kumiko-types/type-guards";
import * as z from "zod";

// Agent dispatch never runs as a system identity, so properties the engine only
// honors for system callers would be silently dropped — hide them from the tool.
export function systemOnlyPropertyNames(jsonSchema: Record<string, unknown>): readonly string[] {
  const properties = jsonSchema["properties"];
  if (typeof properties !== "object" || properties === null) return [];
  return Object.entries(properties)
    .filter(
      ([, property]) => isPlainObject(property) && property[SYSTEM_ONLY_JSON_SCHEMA_KEY] === true,
    )
    .map(([name]) => name);
}

function withoutSystemOnlyProperties(
  jsonSchema: Record<string, unknown>,
): Readonly<Record<string, unknown>> {
  const properties = jsonSchema["properties"];
  if (typeof properties !== "object" || properties === null) return jsonSchema;
  const hidden = systemOnlyPropertyNames(jsonSchema);
  if (hidden.length === 0) return jsonSchema;
  const required = jsonSchema["required"];
  return {
    ...jsonSchema,
    properties: Object.fromEntries(
      Object.entries(properties).filter(([name]) => !hidden.includes(name)),
    ),
    ...(Array.isArray(required) && { required: required.filter((name) => !hidden.includes(name)) }),
  };
}

// Handler defs are long-lived registry objects and the manifest is rebuilt every agent turn;
// z.toJSONSchema is the expensive part. An undefined result is cached too.
const inputJsonSchemaByDef = new WeakMap<
  QueryHandlerDef | WriteHandlerDef,
  Readonly<Record<string, unknown>> | undefined
>();

/** `undefined` when the schema can't be expressed as JSON Schema (transforms,
 *  z.instanceof, ...) — such a handler is unusable for an agent tool call. */
export function handlerInputJsonSchema(
  def: QueryHandlerDef | WriteHandlerDef,
): Readonly<Record<string, unknown>> | undefined {
  if (inputJsonSchemaByDef.has(def)) return inputJsonSchemaByDef.get(def);
  let schema: Readonly<Record<string, unknown>> | undefined;
  try {
    schema = withoutSystemOnlyProperties(z.toJSONSchema(def.schema, { io: "input" }));
  } catch {
    schema = undefined;
  }
  inputJsonSchemaByDef.set(def, schema);
  return schema;
}

// `date-time` keeps its pattern: only the pattern says whether an offset is accepted.
const FORMATS_THAT_SAY_IT_ALL: ReadonlySet<unknown> = new Set(["uuid", "date"]);

function withoutRepeatedPatterns(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(withoutRepeatedPatterns);
  if (!isPlainObject(node)) return node;
  const formatSaysItAll = FORMATS_THAT_SAY_IT_ALL.has(node["format"]);
  return Object.fromEntries(
    Object.entries(node)
      .filter(([key]) => !(key === "pattern" && formatSaysItAll))
      .map(([key, value]) => [key, withoutRepeatedPatterns(value)]),
  );
}

const agentSchemaByInputSchema = new WeakMap<object, Readonly<Record<string, unknown>>>();

/** The input schema as a model reads it: every character is paid for as context, and the
 *  handler validates the input anyway. The API docs keep the full schema. */
export function agentInputJsonSchema(
  def: QueryHandlerDef | WriteHandlerDef,
): Readonly<Record<string, unknown>> | undefined {
  const inputSchema = handlerInputJsonSchema(def);
  if (inputSchema === undefined) return undefined;
  let agentSchema = agentSchemaByInputSchema.get(inputSchema);
  if (agentSchema === undefined) {
    agentSchema = Object.fromEntries(
      Object.entries(inputSchema)
        .filter(([key]) => key !== "$schema")
        .map(([key, value]) => [key, withoutRepeatedPatterns(value)]),
    );
    agentSchemaByInputSchema.set(inputSchema, agentSchema);
  }
  return agentSchema;
}
