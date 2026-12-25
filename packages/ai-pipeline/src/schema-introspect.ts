// Turns a step's author-declared `paramsSchema` into a description the
// editor UI can render a form from, without shipping the zod schema itself
// to the client (functions aren't serializable, and the client has no
// business parsing zod internals). Built on zod 4's native
// `z.toJSONSchema()` — no hand-rolled `_def` walker.
//
// Kept deliberately narrow: string/number/boolean/enum map to a typed
// input, everything else (nested objects, arrays, unions) falls back to
// `kind: "json"` so the editor renders a raw JSON textarea instead of
// silently dropping the field.

import type * as z from "zod";
import type { AiStepSpec } from "./types.ts";

export type ParamsFieldDescriptor =
  | {
      readonly name: string;
      readonly kind: "string";
      readonly required: boolean;
      readonly defaultValue?: string;
    }
  | {
      readonly name: string;
      readonly kind: "number";
      readonly required: boolean;
      readonly defaultValue?: number;
      readonly min?: number;
      readonly max?: number;
    }
  | {
      readonly name: string;
      readonly kind: "boolean";
      readonly required: boolean;
      readonly defaultValue?: boolean;
    }
  | {
      readonly name: string;
      readonly kind: "enum";
      readonly required: boolean;
      readonly options: readonly string[];
      readonly defaultValue?: string;
    }
  | {
      readonly name: string;
      readonly kind: "json";
      readonly required: boolean;
    };

type JsonSchemaProperty = {
  readonly type?: string | readonly string[];
  readonly enum?: readonly unknown[];
  readonly default?: unknown;
  readonly minimum?: number;
  readonly maximum?: number;
};

type JsonSchemaObject = {
  readonly type?: string;
  readonly properties?: Readonly<Record<string, JsonSchemaProperty>>;
  readonly required?: readonly string[];
};

function describeEnumProperty(
  name: string,
  prop: JsonSchemaProperty,
  required: boolean,
  options: readonly string[],
): ParamsFieldDescriptor {
  return {
    name,
    kind: "enum",
    required,
    options,
    ...(typeof prop.default === "string" && { defaultValue: prop.default }),
  };
}

function describeStringProperty(
  name: string,
  prop: JsonSchemaProperty,
  required: boolean,
): ParamsFieldDescriptor {
  return {
    name,
    kind: "string",
    required,
    ...(typeof prop.default === "string" && { defaultValue: prop.default }),
  };
}

// z.number().int() emits ±Number.MAX_SAFE_INTEGER as min/max even without
// an explicit .min()/.max() — those aren't author-declared bounds, so
// surfacing them as form constraints would be noise.
const isRealBound = (n: number) => Math.abs(n) !== Number.MAX_SAFE_INTEGER;

function describeNumberProperty(
  name: string,
  prop: JsonSchemaProperty,
  required: boolean,
): ParamsFieldDescriptor {
  const min =
    typeof prop.minimum === "number" && isRealBound(prop.minimum) ? prop.minimum : undefined;
  const max =
    typeof prop.maximum === "number" && isRealBound(prop.maximum) ? prop.maximum : undefined;
  return {
    name,
    kind: "number",
    required,
    ...(typeof prop.default === "number" && { defaultValue: prop.default }),
    ...(min !== undefined && { min }),
    ...(max !== undefined && { max }),
  };
}

function describeBooleanProperty(
  name: string,
  prop: JsonSchemaProperty,
  required: boolean,
): ParamsFieldDescriptor {
  return {
    name,
    kind: "boolean",
    required,
    ...(typeof prop.default === "boolean" && { defaultValue: prop.default }),
  };
}

function describeProperty(
  name: string,
  prop: JsonSchemaProperty,
  required: boolean,
): ParamsFieldDescriptor {
  const options = prop.enum?.filter((v): v is string => typeof v === "string");
  if (options !== undefined && options.length === prop.enum?.length) {
    return describeEnumProperty(name, prop, required, options);
  }
  const type = typeof prop.type === "string" ? prop.type : undefined;
  if (type === "string") {
    return describeStringProperty(name, prop, required);
  }
  if (type === "number" || type === "integer") {
    return describeNumberProperty(name, prop, required);
  }
  if (type === "boolean") {
    return describeBooleanProperty(name, prop, required);
  }
  return { name, kind: "json", required };
}

/**
 * Describe a step's params schema as an ordered list of field descriptors,
 * or `null` when the schema isn't a plain object (the editor should fall
 * back to a single whole-object JSON textarea in that case).
 */
export function describeParamsSchema(
  schema: z.ZodType<Record<string, unknown>>,
): readonly ParamsFieldDescriptor[] | null {
  // @cast-boundary schema-walk — z.toJSONSchema() returns a
  // generic JSON-Schema object; this module only reads the subset (type,
  // properties, required, enum, default, min/max) needed to drive a form,
  // never anything a TenantAdmin submitted.
  const jsonSchema = schema.toJSONSchema({
    io: "input",
    unrepresentable: "any",
  }) as JsonSchemaObject;
  if (jsonSchema.type !== "object" || !jsonSchema.properties) return null;
  const required = new Set(jsonSchema.required ?? []);
  return Object.entries(jsonSchema.properties).map(([name, prop]) =>
    describeProperty(name, prop, required.has(name)),
  );
}

export type StepPolicyDescriptor = {
  readonly stepKey: string;
  readonly fields: readonly ParamsFieldDescriptor[] | null;
};

export function describeStepParams(spec: AiStepSpec): StepPolicyDescriptor {
  return { stepKey: spec.stepKey, fields: describeParamsSchema(spec.paramsSchema) };
}
