// Schema of one FeaturePattern as it arrives over the wire, one member per kind.
//
// **Zod v4 constraint driving this file's shape:** every discriminated-
// union member below stays a plain `z.strictObject(...)` (or `.superRefine`
// wrapper around one) — never `.transform()` at the object level. A
// whole-object transform would erase the "which member matched" signal
// `discriminatedUnion` needs to attribute a nested field error to the
// right member, and it would blur per-member strict unrecognized-key
// detection. Transforms only ever touch a single field (`sourceBody`,
// below) — never the object they live on.
//
// **Deep definitions stay opaque.** EntityDefinition, ScreenDefinition,
// NavDefinition, WorkspaceDefinition, JobDefinition-options, MetricOptions,
// etc. are NOT hand-modeled here — that would fork a second, driftable
// catalogue of their shape. They're accepted via `z.custom` (plain object,
// or a RawRefSentinel — the extractor's own "couldn't
// resolve this statically" markers) and, for EntityDefinition only,
// additionally checked for field-type membership via the shared
// `findUnknownEntityFieldTypes` helper (kept in sync with `extractEntity`).

import type { SecretNamespaceOptions } from "@cosmicdrift/kumiko-framework/engine";
import { type LifecycleHookType, LifecycleHookTypes } from "@cosmicdrift/kumiko-framework/engine";
import type {
  ConfigKeyDefinition,
  ConfigKeyType,
  JobDefinition,
  ReferenceDataDef,
  RunIn,
  TranslationKeys,
} from "@cosmicdrift/kumiko-types/config";
import { IRREVERSIBLE_WITHOUT_ENTRY_HANDLER_CASES } from "@cosmicdrift/kumiko-types/config";
import type { MetricOptions, SecretOptions } from "@cosmicdrift/kumiko-types/feature";
import type { AgentRisk, ClaimKeyType, RateLimitPer } from "@cosmicdrift/kumiko-types/handlers";
import {
  ESCAPE_HATCH_GRANTS,
  RATE_LIMIT_WHEN_UNAVAILABLE,
} from "@cosmicdrift/kumiko-types/handlers";
import type { HookPhase } from "@cosmicdrift/kumiko-types/hook-phase";
import type { HttpRouteMethod } from "@cosmicdrift/kumiko-types/http-route";
import type { NavDefinition } from "@cosmicdrift/kumiko-types/nav";
import type { RelationDefinition } from "@cosmicdrift/kumiko-types/relations";
import type { ScreenDefinition } from "@cosmicdrift/kumiko-types/screen";
import type { TreeActionDef } from "@cosmicdrift/kumiko-types/tree-node";
import type { WorkspaceDefinition } from "@cosmicdrift/kumiko-types/workspace";
import * as z from "zod";
import { describeUnknownFieldType, findUnknownEntityFieldTypes } from "./entity-field-types.ts";
import { AGENT_RISK_VALUES } from "./extractors/handlers.ts";
import { isPlainObject, isRawRefSentinel, type RawRefSentinel } from "./extractors/shared.ts";
import type {
  QueryHandlerHeaderKey,
  StreamHandlerHeaderKey,
  WriteHandlerHeaderKey,
} from "./patch.ts";
import { SYNTHETIC_LOC } from "./patcher.ts";
import type { EntityPatternDefinition, FeaturePatternKind } from "./patterns.ts";
import type { SourceLocation, SourcePosition } from "./source-location.ts";

// Derives an exhaustive literal-value array from a `Record<T, true>` flag
// map: an added/removed union member fails to compile here instead of
// silently producing a schema narrower than the runtime type — same
// rationale as kumiko-types's `NO_WIDGET_FIELD_TYPES`/`FIELD_TYPE_NAMES`.
function keysOf<T extends string>(flags: Record<T, true>): readonly T[] {
  return Object.keys(flags) as T[];
}

// =============================================================================
// Shared primitives
// =============================================================================

function nonEmptyString(message: string) {
  return z.string().refine((s) => s.trim().length > 0, { message });
}

function isPlainObjectOrSentinel(value: unknown): boolean {
  return isRawRefSentinel(value) || isPlainObject(value);
}

const sourcePositionSchema: z.ZodType<SourcePosition> = z
  .object({ line: z.number(), column: z.number() })
  .strict();

const fullSourceLocationSchema: z.ZodType<SourceLocation> = z
  .object({
    file: z.string(),
    start: sourcePositionSchema,
    end: sourcePositionSchema,
    raw: z.string(),
  })
  .strict();

// Partial object form — only `raw` is meaningful, `file`/`start`/`end` (if
// present) are accepted but discarded: a wire producer sending a
// half-populated location is telling us "this came from generated code, not
// a real file span" and `rawLoc` is exactly that contract.
const partialSourceLocationSchema = z
  .object({
    raw: z.string(),
    file: z.string().optional(),
    start: sourcePositionSchema.optional(),
    end: sourcePositionSchema.optional(),
  })
  .strict()
  .transform((value): SourceLocation => ({ ...SYNTHETIC_LOC, raw: value.raw }));

const stringSourceLocationSchema = z
  .string()
  .transform((raw): SourceLocation => ({ ...SYNTHETIC_LOC, raw }));

// `sourceBody`: string | {raw, file?, start?, end?} | full SourceLocation.
// Order matters — a fully-populated object must match `fullSourceLocationSchema`
// first so it round-trips unchanged; only a partial object falls through to
// the raw-collapsing variant.
const sourceBodySchema: z.ZodType<SourceLocation> = z.union([
  fullSourceLocationSchema,
  partialSourceLocationSchema,
  stringSourceLocationSchema,
]);

const nonEmptySourceBodySchema = sourceBodySchema.refine((loc) => loc.raw.trim().length > 0, {
  message: "source.raw must be non-empty",
});

// The pattern-level `source` field: optional on the wire, defaults to the
// patcher's own synthetic placeholder (mirrors createFeaturePatcher's
// add{Kind} methods, which never have a real file span either).
const sourceFieldSchema: z.ZodType<SourceLocation> = sourceBodySchema
  .optional()
  .default(SYNTHETIC_LOC);

// `readVarargsOrArrayProp` (extractors/shared.ts) already types a mixed
// string/sentinel array as `readonly string[]` at its own extraction
// boundary (requires.featureNames, readsConfig.qualifiedKeys); mirror that
// same typed lie here instead of re-deriving a wider array type only to
// cast it back down.
const stringOrRawRefListSchema: z.ZodType<readonly string[]> = z.custom<readonly string[]>(
  (value) =>
    Array.isArray(value) && value.every((el) => typeof el === "string" || isRawRefSentinel(el)),
  { message: "must be an array of strings or unresolved references" },
);

// Runtime source of truth for the lifecycle-hook-type literals: the
// engine's own `LifecycleHookTypes` const object (engine/constants.ts) —
// `hook`'s `hookType` is that union plus the AST-only "validation" pseudo-
// type (r.hook(type: "validation", ...) has no runtime LifecycleHookType
// counterpart, it maps to a different registrar call).
const LIFECYCLE_HOOK_TYPE_VALUES = Object.values(
  LifecycleHookTypes,
) as readonly LifecycleHookType[];

const hookTypeSchema = z.enum([...LIFECYCLE_HOOK_TYPE_VALUES, "validation"] as const);
const hookPhaseSchema = z.enum(keysOf<HookPhase>({ inTransaction: true, afterCommit: true }));
const httpRouteMethodSchema = z.enum(
  keysOf<HttpRouteMethod>({
    GET: true,
    POST: true,
    PUT: true,
    PATCH: true,
    DELETE: true,
    HEAD: true,
    OPTIONS: true,
  }),
);
const runInSchema = z.enum(keysOf<RunIn>({ api: true, worker: true, both: true }));
const claimKeyTypeSchema = z.enum(
  keysOf<ClaimKeyType>({
    string: true,
    number: true,
    boolean: true,
    "string[]": true,
    object: true,
  }),
);
const agentRiskSchema = z.enum(AGENT_RISK_VALUES as [AgentRisk, ...AgentRisk[]]);
const rateLimitPerSchema = z.enum(
  keysOf<RateLimitPer>({
    user: true,
    tenant: true,
    ip: true,
    "user+handler": true,
    "tenant+handler": true,
    "ip+handler": true,
  }),
);
const mspDeliverySchema = z.enum(
  keysOf<"shared" | "per-instance">({ shared: true, "per-instance": true }),
);

const escapeHatchGrantSchema = z.enum(ESCAPE_HATCH_GRANTS);

const escapeHatchSchema = z
  .object({
    reason: nonEmptyString("reason must be non-empty"),
    grants: z.tuple([escapeHatchGrantSchema], escapeHatchGrantSchema),
  })
  .strict();

const rawRefSentinelSchema = z.object({ __raw: z.string() }).strict();

// Adds the raw-ref-sentinel branch a handler header field accepts when the
// extractor couldn't resolve it to a literal (see extractors/hooks.ts).
function orRawRef<T extends z.ZodTypeAny>(schema: T) {
  return z.union([schema, rawRefSentinelSchema]);
}

const rateLimitDisabledSchema = z.strictObject({
  disabled: z.literal(true),
  reason: nonEmptyString("reason must be non-empty"),
});

const rateLimitOptionSchema = z
  .object({
    per: rateLimitPerSchema,
    limit: z.number(),
    windowSeconds: z.number(),
    cost: z.number().optional(),
    whenUnavailable: z.enum(RATE_LIMIT_WHEN_UNAVAILABLE).optional(),
  })
  .strict();

const rateLimitOptionListSchema = z.tuple([rateLimitOptionSchema], rateLimitOptionSchema);

const additionalRateLimitsSchema = z.array(
  z
    .object({
      per: z.object({ payloadField: z.string() }).strict(),
      limit: z.number(),
      windowSeconds: z.number(),
      scope: z.literal("ip").optional(),
      cost: z.number().optional(),
      normalize: z.literal("email").optional(),
    })
    .strict(),
);

const agentHandlerHintsSchema = z
  .object({
    expose: z.boolean().optional(),
    risk: agentRiskSchema.optional(),
  })
  .strict();

// AccessRule — DEFAULT-DENY per its doc in types/handlers.ts; a malformed
// shape must be rejected, not silently narrowed to "no access" (that would
// hide the author's mistake instead of reporting it at the boundary).
const roleAccessRuleSchema = z.strictObject({
  roles: z.array(z.string()),
  personalData: z.literal("public-intake").optional(),
  anySignedIn: z.literal(true).optional(),
});

const openToAllAccessRuleSchema = z
  .object({
    openToAll: z
      .object({
        reason: nonEmptyString("openToAll.reason must be non-empty"),
        personalData: z.literal("tenant-members").optional(),
      })
      .strict(),
  })
  .strict();

const accessRuleSchema = z.union([roleAccessRuleSchema, openToAllAccessRuleSchema]);

// Header keys per handler kind — drift pin against patch.ts's *HeaderKey
// types (via `satisfies`), and the source the schemas below derive from.
export const WRITE_HANDLER_HEADER_SHAPE = {
  access: accessRuleSchema,
  description: z.string(),
  agent: agentHandlerHintsSchema,
  rateLimit: rateLimitOptionSchema,
  additionalRateLimits: additionalRateLimitsSchema,
  unsafeSkipTransitionGuard: z.boolean(),
  escapeHatch: escapeHatchSchema,
} satisfies Record<WriteHandlerHeaderKey, z.ZodTypeAny>;
export const QUERY_HANDLER_HEADER_SHAPE = {
  access: accessRuleSchema,
  description: z.string(),
  agent: agentHandlerHintsSchema,
  rateLimit: rateLimitOptionSchema,
  additionalRateLimits: additionalRateLimitsSchema,
  escapeHatch: escapeHatchSchema,
} satisfies Record<QueryHandlerHeaderKey, z.ZodTypeAny>;
export const STREAM_HANDLER_HEADER_SHAPE = {
  access: accessRuleSchema,
  rateLimit: rateLimitOptionSchema,
  escapeHatch: escapeHatchSchema,
} satisfies Record<StreamHandlerHeaderKey, z.ZodTypeAny>;

const WRITE_HANDLER_HEADER_KEYS = z.object(WRITE_HANDLER_HEADER_SHAPE).keyof().options;
const QUERY_HANDLER_HEADER_KEYS = z.object(QUERY_HANDLER_HEADER_SHAPE).keyof().options;
const STREAM_HANDLER_HEADER_KEYS = z.object(STREAM_HANDLER_HEADER_SHAPE).keyof().options;

// Full patterns (add/replace) carry whatever the extractor parsed, which
// may be a RawRefSentinel or a disabled-rate-limit shape it can't resolve
// to a literal; widen only here, not for `update`'s set-schema.
const WIDENED_HEADERS = {
  access: orRawRef(accessRuleSchema),
  rateLimit: orRawRef(
    z.union([rateLimitOptionSchema, rateLimitOptionListSchema, rateLimitDisabledSchema]),
  ),
  escapeHatch: orRawRef(escapeHatchSchema),
};
const WIDENED_AGENT_HEADERS = {
  ...WIDENED_HEADERS,
  agent: orRawRef(agentHandlerHintsSchema),
  additionalRateLimits: orRawRef(additionalRateLimitsSchema),
};

function addFieldIssue(ctx: z.RefinementCtx, field: string, message: string): void {
  ctx.addIssue({ code: "custom", path: [field], message });
}

function requireHandlerBody(
  val: {
    readonly handlerName?: string;
    readonly schemaSource?: SourceLocation;
    readonly handlerBody?: SourceLocation;
    readonly source: SourceLocation;
    readonly [headerKey: string]: unknown;
  },
  ctx: z.RefinementCtx,
  headerKeys: readonly string[],
): void {
  const isOpaqueReference =
    val.handlerName === undefined &&
    val.schemaSource === undefined &&
    val.handlerBody === undefined;
  if (isOpaqueReference) {
    if (val.source.raw.trim().length === 0) {
      addFieldIssue(
        ctx,
        "source",
        "an opaque handler reference (no handlerName/schemaSource/handlerBody) requires a non-empty source.raw",
      );
    }
    for (const key of headerKeys.filter((headerKey) => val[headerKey] !== undefined)) {
      addFieldIssue(
        ctx,
        key,
        "not rendered for an opaque handler reference; provide handlerName, schemaSource and handlerBody",
      );
    }
    // skip: opaque handler reference carries no name/schema/body to require
    return;
  }
  if (val.handlerName === undefined || val.handlerName.trim().length === 0) {
    addFieldIssue(ctx, "handlerName", "handlerName is required and must be non-empty");
  }
  if (val.schemaSource === undefined) {
    addFieldIssue(ctx, "schemaSource", "schemaSource is required");
  }
  if (val.handlerBody === undefined) {
    addFieldIssue(ctx, "handlerBody", "handlerBody is required");
  }
}

// --- Static patterns ---

function patternHead<const K extends FeaturePatternKind>(kind: K) {
  return { kind: z.literal(kind), source: sourceFieldSchema };
}

// Deep-definition passthrough: accepts a plain object OR the extractor's
// own "couldn't resolve this statically" sentinel (RawRefSentinel), typed
// as `T` at the boundary — the same "typed lie" the extractors already
// make (e.g. round2.ts's `definition as EntityPatternDefinition`), because a
// sentinel-bearing value is never actually shaped like `T` at runtime, but
// round-trips through `applyChanges`/the renderer unexamined either way.
function passthroughSchema<T>(): z.ZodType<T> {
  return z.custom<T>(isPlainObjectOrSentinel, {
    message: "must be a plain object or unresolved reference",
  });
}

const entityDefinitionSchema = passthroughSchema<EntityPatternDefinition>().superRefine(
  (value, ctx) => {
    for (const entry of findUnknownEntityFieldTypes(value)) {
      ctx.addIssue({
        code: "custom",
        path: ["fields", entry.fieldName, "type"],
        message: describeUnknownFieldType(entry),
      });
    }
  },
);

const entitySchema = z.strictObject({
  ...patternHead("entity"),
  entityName: z.string(),
  definition: entityDefinitionSchema,
  backingTable: passthroughSchema<RawRefSentinel>().optional(),
  overridesName: z.literal(true).optional(),
});

const relationSchema = z.strictObject({
  ...patternHead("relation"),
  entityName: z.string(),
  relationName: z.string(),
  definition: passthroughSchema<RelationDefinition>(),
});

const navSchema = z.strictObject({
  ...patternHead("nav"),
  definition: passthroughSchema<NavDefinition>(),
});

const workspaceSchema = z.strictObject({
  ...patternHead("workspace"),
  definition: passthroughSchema<WorkspaceDefinition>(),
});

const configSchema = z.strictObject({
  ...patternHead("config"),
  keys: passthroughSchema<Readonly<Record<string, ConfigKeyDefinition<ConfigKeyType>>>>(),
});

const translationsSchema = z.strictObject({
  ...patternHead("translations"),
  keys: passthroughSchema<TranslationKeys>(),
});

const requiresSchema = z.strictObject({
  ...patternHead("requires"),
  featureNames: stringOrRawRefListSchema,
});

const optionalRequiresSchema = z.strictObject({
  ...patternHead("optionalRequires"),
  featureNames: stringOrRawRefListSchema,
});

const systemScopeSchema = z.strictObject({ ...patternHead("systemScope") });

const toggleableSchema = z.strictObject({ ...patternHead("toggleable"), default: z.boolean() });

const describeSchema = z.strictObject({
  ...patternHead("describe"),
  text: nonEmptyString("text must be non-empty"),
});

const uiHintsSchema = z.strictObject({
  ...patternHead("uiHints"),
  source: nonEmptySourceBodySchema,
});

const metricSchema = z.strictObject({
  ...patternHead("metric"),
  shortName: z.string(),
  options: passthroughSchema<MetricOptions>(),
});

const secretSchema = z.strictObject({
  ...patternHead("secret"),
  shortName: z.string(),
  options: passthroughSchema<SecretOptions>(),
});

const secretNamespaceSchema = z.strictObject({
  ...patternHead("secretNamespace"),
  shortName: z.string(),
  options: passthroughSchema<SecretNamespaceOptions>(),
});

const claimKeySchema = z.strictObject({
  ...patternHead("claimKey"),
  shortName: z.string(),
  claimType: claimKeyTypeSchema,
});

const referenceDataSchema = z.strictObject({
  ...patternHead("referenceData"),
  entityName: z.string(),
  data: z.custom<ReferenceDataDef["data"]>(
    (value) => Array.isArray(value) || isRawRefSentinel(value),
    { message: "data must be an array or unresolved reference" },
  ),
  upsertKey: z.string().optional(),
});

const readsConfigSchema = z.strictObject({
  ...patternHead("readsConfig"),
  qualifiedKeys: stringOrRawRefListSchema,
});

const useExtensionSchema = z.strictObject({
  ...patternHead("useExtension"),
  extensionName: z.string(),
  extensionNameRaw: z.string().optional(),
  entityName: z.string(),
  options: passthroughSchema<Readonly<Record<string, unknown>>>().optional(),
});

const usesApiSchema = z.strictObject({ ...patternHead("usesApi"), apiName: z.string() });

const exposesApiSchema = z.strictObject({ ...patternHead("exposesApi"), apiName: z.string() });

const treeActionsSchema = z.strictObject({
  ...patternHead("treeActions"),
  definitions: passthroughSchema<Readonly<Record<string, TreeActionDef>>>(),
});

// --- Mixed patterns ---

const screenSchema = z.strictObject({
  ...patternHead("screen"),
  definition: passthroughSchema<ScreenDefinition>(),
  opaqueProps: z.record(z.string(), sourceBodySchema).optional().default({}),
});

const handlerFields = {
  handlerName: z.string().optional(),
  schemaSource: sourceBodySchema.optional(),
  handlerBody: sourceBodySchema.optional(),
};

const writeHandlerSchema = z
  .strictObject({
    ...patternHead("writeHandler"),
    ...handlerFields,
    ...z.object({ ...WRITE_HANDLER_HEADER_SHAPE, ...WIDENED_AGENT_HEADERS }).partial().shape,
  })
  .superRefine((val, ctx) => requireHandlerBody(val, ctx, WRITE_HANDLER_HEADER_KEYS));

const queryHandlerSchema = z
  .strictObject({
    ...patternHead("queryHandler"),
    ...handlerFields,
    ...z.object({ ...QUERY_HANDLER_HEADER_SHAPE, ...WIDENED_AGENT_HEADERS }).partial().shape,
  })
  .superRefine((val, ctx) => requireHandlerBody(val, ctx, QUERY_HANDLER_HEADER_KEYS));

const streamHandlerSchema = z
  .strictObject({
    ...patternHead("streamHandler"),
    ...handlerFields,
    ...z.object({ ...STREAM_HANDLER_HEADER_SHAPE, ...WIDENED_HEADERS }).partial().shape,
  })
  .superRefine((val, ctx) => requireHandlerBody(val, ctx, STREAM_HANDLER_HEADER_KEYS));

const hookTargetSchema = z.union([
  z.string(),
  z.array(z.string()),
  z.object({ allOf: z.string() }).strict(),
]);

const hookSchema = z.strictObject({
  ...patternHead("hook"),
  hookType: hookTypeSchema,
  target: hookTargetSchema,
  fnBody: sourceBodySchema,
  phase: hookPhaseSchema.optional(),
  escapeHatch: orRawRef(escapeHatchSchema).optional(),
});

const jobSchema = z.strictObject({
  ...patternHead("job"),
  jobName: z.string(),
  options: passthroughSchema<Omit<JobDefinition, "name" | "handler">>(),
  handlerBody: sourceBodySchema,
});

const notificationSchema = z.strictObject({
  ...patternHead("notification"),
  notificationName: z.string(),
  trigger: z.object({ on: z.string() }).strict().optional(),
  recipientBody: sourceBodySchema.optional(),
  dataBody: sourceBodySchema.optional(),
  templates: z.record(z.string(), sourceBodySchema).optional(),
});

const authClaimsSchema = z.strictObject({ ...patternHead("authClaims"), fnBody: sourceBodySchema });

const httpRouteSchema = z.strictObject({
  ...patternHead("httpRoute"),
  method: httpRouteMethodSchema,
  path: z.string(),
  anonymous: z.boolean(),
  handlerBody: sourceBodySchema,
});

const projectionSchema = z.strictObject({
  ...patternHead("projection"),
  name: z.string(),
  sourceEntity: z.union([z.string(), z.array(z.string())]),
  applyBodies: z.record(z.string(), sourceBodySchema),
});

const mspErrorPolicySchema = z.object({ skipApplyErrors: z.boolean().optional() }).strict();
const mspErrorModeSchema = z
  .object({
    continuous: mspErrorPolicySchema.optional(),
    rebuild: mspErrorPolicySchema.optional(),
  })
  .strict();

const multiStreamProjectionSchema = z.strictObject({
  ...patternHead("multiStreamProjection"),
  name: z.string(),
  applyBodies: z.record(z.string(), sourceBodySchema),
  errorMode: mspErrorModeSchema.optional(),
  runIn: runInSchema.optional(),
  delivery: mspDeliverySchema.optional(),
  irreversibleWithoutEntryHandler: z.enum(IRREVERSIBLE_WITHOUT_ENTRY_HANDLER_CASES).optional(),
});

const defineEventSchema = z.strictObject({
  ...patternHead("defineEvent"),
  eventName: z.string(),
  eventNameRaw: z.string().optional(),
  schemaSource: sourceBodySchema,
  version: z.number().optional(),
  piiFields: sourceBodySchema,
  migrations: z.record(z.string(), sourceBodySchema).optional(),
});

const extendsRegistrarSchema = z.strictObject({
  ...patternHead("extendsRegistrar"),
  extensionName: z.string(),
  extensionNameRaw: z.string().optional(),
  defBody: sourceBodySchema,
});

const envSchemaSchema = z.strictObject({
  ...patternHead("envSchema"),
  schemaBody: sourceBodySchema,
});

// --- Catch-all ---

const unknownPatternSchema = z.strictObject({
  ...patternHead("unknown"),
  source: nonEmptySourceBodySchema,
  methodName: z.string(),
});

// =============================================================================
// Pattern union — Record keyed by kind doubles as the exhaustiveness pin
// consumed by the compile-time typtest (a missing/renamed kind fails to
// compile here, same contract as patterns.ts's own switch statements).
// =============================================================================

export const PATTERN_SCHEMAS_BY_KIND = {
  entity: entitySchema,
  relation: relationSchema,
  nav: navSchema,
  workspace: workspaceSchema,
  config: configSchema,
  translations: translationsSchema,
  requires: requiresSchema,
  optionalRequires: optionalRequiresSchema,
  systemScope: systemScopeSchema,
  toggleable: toggleableSchema,
  describe: describeSchema,
  uiHints: uiHintsSchema,
  metric: metricSchema,
  secret: secretSchema,
  secretNamespace: secretNamespaceSchema,
  claimKey: claimKeySchema,
  referenceData: referenceDataSchema,
  readsConfig: readsConfigSchema,
  useExtension: useExtensionSchema,
  usesApi: usesApiSchema,
  exposesApi: exposesApiSchema,
  treeActions: treeActionsSchema,
  screen: screenSchema,
  writeHandler: writeHandlerSchema,
  queryHandler: queryHandlerSchema,
  streamHandler: streamHandlerSchema,
  hook: hookSchema,
  job: jobSchema,
  notification: notificationSchema,
  authClaims: authClaimsSchema,
  httpRoute: httpRouteSchema,
  projection: projectionSchema,
  multiStreamProjection: multiStreamProjectionSchema,
  defineEvent: defineEventSchema,
  extendsRegistrar: extendsRegistrarSchema,
  envSchema: envSchemaSchema,
  unknown: unknownPatternSchema,
} satisfies Record<FeaturePatternKind, z.ZodTypeAny>;

export const patternSchema = z.discriminatedUnion("kind", [
  entitySchema,
  relationSchema,
  navSchema,
  workspaceSchema,
  configSchema,
  translationsSchema,
  requiresSchema,
  optionalRequiresSchema,
  systemScopeSchema,
  toggleableSchema,
  describeSchema,
  uiHintsSchema,
  metricSchema,
  secretSchema,
  secretNamespaceSchema,
  claimKeySchema,
  referenceDataSchema,
  readsConfigSchema,
  useExtensionSchema,
  usesApiSchema,
  exposesApiSchema,
  treeActionsSchema,
  screenSchema,
  writeHandlerSchema,
  queryHandlerSchema,
  streamHandlerSchema,
  hookSchema,
  jobSchema,
  notificationSchema,
  authClaimsSchema,
  httpRouteSchema,
  projectionSchema,
  multiStreamProjectionSchema,
  defineEventSchema,
  extendsRegistrarSchema,
  envSchemaSchema,
  unknownPatternSchema,
]);
