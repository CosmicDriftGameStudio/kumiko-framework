// kumiko-feature-version: 1
//
// ai-pipeline — the Policy-as-Data foundation of the user-editable AI
// pipeline. The step *structure* stays in code (the author declares an
// `AiStepSpec` per step instance); everything an operator tunes live —
// on/off, params — is a tenant-scoped, append-only revision
// stream resolved at run time via `resolveStepPolicy`.
//
// **Draft/Activate/Rollback:** a policy edit does not need to go live
// immediately. `draft` appends a revision with no run-time effect; `activate`
// appends a COPY of a draft revision marked active (mirrors prompt-store's
// rollback-by-copy — never mutate a row in place); `rollback` does the same
// against an older revision. `set-policy` stays for the shipped
// policy-editor UI: same schema, same one-call "save = live
// immediately" contract as before, now backed by the same append-only table
// (append a revision straight to "active" — no behaviour change for that
// caller). Only `status = "active"`, highest revision wins at read time —
// never just the highest revision, since a draft can outrank the active row.
//
// The feature is a factory rather than a constant because the write handler
// must validate incoming params against the schema the *author* declared for
// that step; that catalogue only exists at app-composition time.
//
// This file ships the data model + write path + goldens + dry-run. Handlers
// read the policy via `resolveStepPolicy`; the policy editor UI builds
// on top of it.

import {
  type AiCallsCosts,
  addUsage,
  assertKnownModelSettings,
  computeCost,
  DEFAULT_AI_CALLS_COSTS,
  emptyUsage,
  type ModelSettings,
  mayChangeModelSettings,
  modelSettingsSchema,
  platformConnectionIdOf,
} from "@cosmicdrift/kumiko-ai-foundation";
import { requestContext } from "@cosmicdrift/kumiko-framework/api";
import {
  configuredPiiSubjectKms,
  decryptPiiFieldValues,
} from "@cosmicdrift/kumiko-framework/crypto";
import {
  createEventStoreExecutor,
  entityTableFromRegistry,
  type SchemaTable,
  selectMany,
  type TenantDb,
} from "@cosmicdrift/kumiko-framework/db";
import {
  type AccessRule,
  defineFeature,
  defineQueryHandler,
  defineWriteHandler,
  type FeatureDefinition,
  type HandlerContext,
  type Registry,
  type SessionUser,
} from "@cosmicdrift/kumiko-framework/engine";
import { UnprocessableError } from "@cosmicdrift/kumiko-framework/errors";
import {
  mergeModelSettings,
  PromptStoreReasons,
  resolveActivePromptWithRevision,
} from "@cosmicdrift/kumiko-prompt-store";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { v5 as uuidv5 } from "uuid";
import * as z from "zod";
import {
  aiGoldenEntity,
  aiStepPolicyRevisionEntity,
  GOLDEN_DESCRIPTION_MAX_CHARS,
  GOLDEN_ENTITY_NAME,
  type PolicyRevisionStatus,
  TRIAL_PROMPT_OVERRIDE_MAX_CHARS,
} from "./entity.ts";
import { type GoldenCreator, registerGoldenScreens } from "./golden-screens.ts";
import { mergeStepPolicy, resolveStepParams } from "./handler.ts";
import { AI_PIPELINE_I18N } from "./i18n/index.ts";
import { AiPipelineReasons } from "./reasons.ts";
import { describeStepParams, type StepPolicyDescriptor } from "./schema-introspect.ts";
import {
  type ExecutedDryRun,
  registerTrialRun,
  START_DRY_RUN_RATE_LIMIT,
  type TrialRunSource,
} from "./trial-run.ts";
import { type AiStepSpec, resolvePromptKey, type StepPolicy } from "./types.ts";

export const STEP_POLICY_REVISION_ENTITY_NAME = "ai-step-policy-revision";
const ENTITY_NAME = STEP_POLICY_REVISION_ENTITY_NAME;
const DEFAULT_ACCESS: AccessRule = { roles: ["TenantAdmin", "SystemAdmin"] };
const DEFAULT_DRY_RUN_ACCESS: AccessRule = { roles: ["SystemAdmin"] };

// Fixed UUIDv5 namespace for the policy-revision aggregate-id derivation. In
// stone: changing it re-keys every revision stream → broken replay, orphaned
// rows.
const STEP_POLICY_REVISION_NAMESPACE = "f3a9c2e1-7b84-4e5a-9c3d-1a6f8e2b4d70";

// @wrapper-known uuid-domain
export function stepPolicyRevisionAggregateId(
  tenantId: string,
  stepKey: string,
  revision: number,
): string {
  return uuidv5(`${tenantId}|${stepKey}|${revision}`, STEP_POLICY_REVISION_NAMESPACE);
}

// Goldens have no natural composite key (many goldens per stepKey are
// expected) — a random id, not a deterministic derivation.
function goldenAggregateId(): string {
  return crypto.randomUUID();
}

// Reuse the implicit-projection table from r.entity(...): building a second
// module-level table can shadow EntityTableMeta during early init (see
// prompt-store).
//
export const stepPolicyRevisionTableFromRegistry = (registry: Registry): SchemaTable =>
  entityTableFromRegistry(registry, ENTITY_NAME, aiStepPolicyRevisionEntity);

export const goldenTableFromRegistry = (registry: Registry): SchemaTable =>
  entityTableFromRegistry(registry, GOLDEN_ENTITY_NAME, aiGoldenEntity);

export type AiPipelineReadCtx = { readonly db: TenantDb; readonly registry: Registry };

type PolicyRevisionRow = {
  readonly stepKey: string;
  readonly revision: number;
  readonly status: PolicyRevisionStatus;
  readonly enabled: boolean;
  readonly params: Record<string, unknown> | null;
};

// The SINGLE source of truth for "what is the next revision number" — every
// append (set-policy, draft, activate, rollback) reads this, so they can
// never disagree. Order by the revision INTEGER (never createdAt).
async function latestRevisionRow(
  ctx: AiPipelineReadCtx,
  tenantId: string,
  stepKey: string,
): Promise<PolicyRevisionRow | undefined> {
  const rows = await selectMany<PolicyRevisionRow>(
    ctx.db,
    stepPolicyRevisionTableFromRegistry(ctx.registry),
    { tenantId, stepKey },
    { orderBy: { col: "revision", direction: "desc" }, limit: 1 },
  );
  return rows[0];
}

// One specific revision's row — used by activate (copy a draft's fields) and
// rollback (copy an older revision's fields).
async function revisionRow(
  ctx: AiPipelineReadCtx,
  tenantId: string,
  stepKey: string,
  revision: number,
): Promise<PolicyRevisionRow | undefined> {
  const rows = await selectMany<PolicyRevisionRow>(
    ctx.db,
    stepPolicyRevisionTableFromRegistry(ctx.registry),
    { tenantId, stepKey, revision },
    { limit: 1 },
  );
  return rows[0];
}

// The active policy for one step: the highest revision with status "active".
// NOT the highest revision overall — a draft can carry a higher revision
// number than the live one while it waits to be activated.
async function activeRevisionRow(
  ctx: AiPipelineReadCtx,
  tenantId: string,
  stepKey: string,
): Promise<PolicyRevisionRow | undefined> {
  const rows = await selectMany<PolicyRevisionRow>(
    ctx.db,
    stepPolicyRevisionTableFromRegistry(ctx.registry),
    { tenantId, stepKey, status: "active" satisfies PolicyRevisionStatus },
    { orderBy: { col: "revision", direction: "desc" }, limit: 1 },
  );
  return rows[0];
}

/**
 * The effective, LIVE policy for one step: the active revision merged over
 * the author defaults, or the defaults verbatim when the step was never
 * activated. Takes the spec rather than a bare stepKey so the defaults need
 * no run-time registry lookup. Never reads a draft.
 */
export async function resolveStepPolicy(
  ctx: AiPipelineReadCtx,
  tenantId: string,
  spec: AiStepSpec,
): Promise<StepPolicy> {
  return mergeStepPolicy(spec, await activeRevisionRow(ctx, tenantId, spec.stepKey));
}

type RevisionFields = {
  readonly enabled: boolean;
  readonly params: Record<string, unknown>;
};

// Append a NEW immutable revision — never update a row in place. Two
// concurrent appends for the same (tenant, step, nextRevision) collide as an
// ES version_conflict (same deterministic-id approach as prompt-store).
async function appendRevision(
  ctx: AiPipelineReadCtx,
  user: SessionUser,
  stepKey: string,
  status: PolicyRevisionStatus,
  fields: RevisionFields,
  note?: string,
) {
  const latest = await latestRevisionRow(ctx, user.tenantId, stepKey);
  const nextRevision = (latest?.revision ?? 0) + 1;
  const table = stepPolicyRevisionTableFromRegistry(ctx.registry);
  const exec = createEventStoreExecutor(table, aiStepPolicyRevisionEntity, {
    entityName: ENTITY_NAME,
  });
  return exec.create(
    {
      id: stepPolicyRevisionAggregateId(user.tenantId, stepKey, nextRevision),
      stepKey,
      revision: nextRevision,
      status,
      ...fields,
      ...(note !== undefined && { note }),
    },
    user,
    ctx.db,
  );
}

const policyPayloadSchema = z.object({
  stepKey: z.string().min(1),
  enabled: z.boolean(),
  // Narrowed at run time against the step's own paramsSchema — a handler
  // schema is fixed at registration and cannot know the step catalogue.
  params: z.record(z.string(), z.unknown()).optional(),
});
type PolicyPayload = z.infer<typeof policyPayloadSchema>;

// Submitted params are the whole set: a param left out falls back to the author default,
// otherwise a value cleared in the editor would stay live.
function policyRevisionFields(spec: AiStepSpec, payload: PolicyPayload): RevisionFields {
  return { enabled: payload.enabled, params: resolveStepParams(spec, payload.params) };
}

// Same payload/validation contract the shipped policy-editor UI has
// always called — appends straight to "active" so a save is still live after
// one HTTP round-trip. Backed by the same append-only table `draft` uses.
function setPolicyHandler(steps: readonly AiStepSpec[], access: AccessRule) {
  const byKey = new Map(steps.map((s) => [s.stepKey, s]));
  return defineWriteHandler({
    name: "set-policy",
    description:
      "Saves a TenantAdmin's override for one declared pipeline step (enabled, params) and makes it live immediately (params is the complete set, a param left out returns to the author default): appends a new active revision after validating the params against the step's own schema. Provider and model are not part of a policy; they are set on the step's prompt in prompt-store. Earlier revisions stay in history and can be restored via rollback.",
    agent: { risk: "high" },
    schema: policyPayloadSchema,
    handler: async (event, ctx) => {
      const payload = event.payload;
      const spec = byKey.get(payload.stepKey);
      if (!spec) throw new UnprocessableError(`unknown pipeline step "${payload.stepKey}"`);
      return appendRevision(
        ctx,
        event.user,
        spec.stepKey,
        "active",
        policyRevisionFields(spec, payload),
      );
    },
    access,
  });
}

// Appends a revision with NO run-time effect — resolveStepPolicy only ever
// reads status "active", so a draft is invisible to live runs until an
// explicit `activate`.
function draftPolicyHandler(steps: readonly AiStepSpec[], access: AccessRule) {
  const byKey = new Map(steps.map((s) => [s.stepKey, s]));
  return defineWriteHandler({
    name: "draft",
    description:
      "Stages a policy change for one declared pipeline step without any run-time effect: appends a draft revision, validated like set-policy, that live runs ignore until it is activated. Use ai-pipeline:query:revisions to find the draft's revision number.",
    schema: policyPayloadSchema,
    handler: async (event, ctx) => {
      const payload = event.payload;
      const spec = byKey.get(payload.stepKey);
      if (!spec) throw new UnprocessableError(`unknown pipeline step "${payload.stepKey}"`);
      return appendRevision(
        ctx,
        event.user,
        spec.stepKey,
        "draft",
        policyRevisionFields(spec, payload),
      );
    },
    access,
  });
}

const activateSchema = z.object({
  stepKey: z.string().min(1),
  revision: z.number().int().positive(),
});

// Copies re-validate the params: the step's schema may have narrowed (or the step been removed)
// since the source revision was written.
function copiedPolicy(
  steps: readonly AiStepSpec[],
  stepKey: string,
  source: PolicyRevisionRow,
): StepPolicy {
  const spec = steps.find((s) => s.stepKey === stepKey);
  if (!spec) throw new UnprocessableError(`unknown pipeline step "${stepKey}"`);
  return { enabled: source.enabled, params: resolveStepParams(spec, source.params ?? {}) };
}

// Activate = append a NEW revision copying a draft's fields, marked active
// (git-revert style — never mutate the draft row itself; history stays
// intact and "active" is always the newest matching row).
const activatePolicyHandler = (steps: readonly AiStepSpec[], access: AccessRule) =>
  defineWriteHandler({
    name: "activate",
    description:
      "Makes a draft revision of a step's policy live by appending a new active revision that copies the draft's enabled and params; the draft row itself stays untouched. Fails if the step has no such revision, is no longer declared, or its params no longer match the step's schema.",
    agent: { risk: "high" },
    schema: activateSchema,
    handler: async (event, ctx) => {
      const payload = event.payload;
      const target = await revisionRow(ctx, event.user.tenantId, payload.stepKey, payload.revision);
      if (!target) {
        throw new UnprocessableError(
          `step "${payload.stepKey}" has no revision ${payload.revision} to activate`,
        );
      }
      return appendRevision(
        ctx,
        event.user,
        payload.stepKey,
        "active",
        copiedPolicy(steps, payload.stepKey, target),
        `activated revision ${payload.revision}`,
      );
    },
    access,
  });

const rollbackSchema = z.object({
  stepKey: z.string().min(1),
  toRevision: z.number().int().positive(),
});

// Rollback = append a NEW active revision copying an older one's fields
// (same git-revert semantics as prompt-store's revert). Full history stays
// intact; "active" remains the newest matching row.
const rollbackPolicyHandler = (steps: readonly AiStepSpec[], access: AccessRule) =>
  defineWriteHandler({
    name: "rollback",
    description:
      "Restores an older revision of a step's policy by appending a new active revision that copies its enabled and params; the full revision history is kept. Fails if the step has no such revision, is no longer declared, or its params no longer match the step's schema.",
    agent: { risk: "high" },
    schema: rollbackSchema,
    handler: async (event, ctx) => {
      const payload = event.payload;
      const target = await revisionRow(
        ctx,
        event.user.tenantId,
        payload.stepKey,
        payload.toRevision,
      );
      if (!target) {
        throw new UnprocessableError(
          `step "${payload.stepKey}" has no revision ${payload.toRevision} to roll back to`,
        );
      }
      return appendRevision(
        ctx,
        event.user,
        payload.stepKey,
        "active",
        copiedPolicy(steps, payload.stepKey, target),
        `rollback of revision ${payload.toRevision}`,
      );
    },
    access,
  });

export type PolicyRevisionListEntry = {
  readonly revision: number;
  readonly status: PolicyRevisionStatus;
  readonly enabled: boolean;
  readonly params: Record<string, unknown>;
};

// All revisions for one step (newest first) — how a caller discovers which
// revision number a just-written draft got, to later `activate`/`rollback`
// it. ponytail: caps at 200 revisions per step, add pagination if a step
// exceeds that (mirrors prompt-store's revisionsQuery).
const revisionsQuerySchema = z.object({ stepKey: z.string().min(1) });

function revisionsQueryHandler(access: AccessRule) {
  return defineQueryHandler({
    name: "revisions",
    description:
      "Lists the policy revisions of one step, newest first, with status (draft or active), enabled and params, plus which revision is currently active. Use it to find a revision number before activate or rollback.",
    schema: revisionsQuerySchema,
    handler: async (query, ctx) => {
      const payload = query.payload;
      const rows = await selectMany<PolicyRevisionRow>(
        ctx.db,
        stepPolicyRevisionTableFromRegistry(ctx.registry),
        { tenantId: ctx.user.tenantId, stepKey: payload.stepKey },
        { orderBy: { col: "revision", direction: "desc" }, limit: 200 },
      );
      const items: PolicyRevisionListEntry[] = rows.map((r) => ({
        revision: r.revision,
        status: r.status,
        enabled: r.enabled,
        params: r.params ?? {},
      }));
      return {
        items,
        activeRevision: items.find((r) => r.status === "active")?.revision ?? null,
      };
    },
    access,
  });
}

export type StepPolicyListEntry = {
  readonly stepKey: string;
  readonly policy: StepPolicy;
  readonly paramsSchema: StepPolicyDescriptor["fields"];
};

// Same access as the write handlers: the policy editor UI is the only
// consumer, and the response carries enabled/params.
function policiesQueryHandler(steps: readonly AiStepSpec[], access: AccessRule) {
  const schemasByStepKey = new Map(
    steps.map((step) => [step.stepKey, describeStepParams(step).fields]),
  );
  return defineQueryHandler({
    name: "policies",
    description:
      "Lists every pipeline step the app declares with its effective live policy (the active revision merged over the author's defaults, never a draft) and the step's params schema, which is what the policy editor renders.",
    schema: z.object({}),
    handler: async (_event, ctx) => {
      // One bounded read per declared step. The table is append-only (every
      // set-policy/activate/rollback adds an active row), so reading all
      // active rows would pull the whole revision history into memory.
      const rowByStepKey = new Map<string, PolicyRevisionRow | undefined>(
        await Promise.all(
          steps.map(
            async (spec) =>
              [
                spec.stepKey,
                await activeRevisionRow(ctx, ctx.user.tenantId, spec.stepKey),
              ] as const,
          ),
        ),
      );
      const entries: StepPolicyListEntry[] = steps.map((spec) => {
        const paramsSchema = schemasByStepKey.get(spec.stepKey);
        if (paramsSchema === undefined) {
          throw new Error(`ai-pipeline: missing parameter schema for step "${spec.stepKey}"`);
        }
        return {
          stepKey: spec.stepKey,
          policy: mergeStepPolicy(spec, rowByStepKey.get(spec.stepKey)),
          paramsSchema,
        };
      });
      return { steps: entries };
    },
    access,
  });
}

// =============================================================================
// Goldens — curated input/expectedOutput fixtures, consumed by dry-run.
// =============================================================================

export type GoldenRow = {
  readonly id: string;
  readonly stepKey: string;
  readonly input: unknown;
  readonly expectedOutput: unknown;
  readonly description: string | null;
};
export type GoldensQueryResult = { readonly items: readonly GoldenRow[] };

// input/expectedOutput are tenant personal jsonb: the raw selectMany below returns the stored
// ciphertext, so every read decrypts here (the entity list/detail handlers do it themselves).
const GOLDEN_PII_FIELDS = ["input", "expectedOutput"] as const;

async function decryptPiiRow<Row extends Record<string, unknown>>(
  row: Row,
  fields: readonly (keyof Row & string)[],
  fallbackRequestId: string,
): Promise<Row> {
  const kms = configuredPiiSubjectKms();
  if (kms === undefined) return row;
  const decrypted = await decryptPiiFieldValues(row, fields, kms, {
    requestId: requestContext.get()?.requestId ?? fallbackRequestId,
  });
  // @cast-boundary engine-bridge — only the declared PII columns were replaced.
  return decrypted as unknown as Row;
}

async function decryptGoldenRow(row: GoldenRow): Promise<GoldenRow> {
  return decryptPiiRow(row, GOLDEN_PII_FIELDS, "ai-pipeline:golden-read");
}

async function goldenRow(
  ctx: AiPipelineReadCtx,
  tenantId: string,
  id: string,
): Promise<GoldenRow | undefined> {
  const rows = await selectMany<GoldenRow>(
    ctx.db,
    goldenTableFromRegistry(ctx.registry),
    { tenantId, id },
    { limit: 1 },
  );
  const row = rows[0];
  return row === undefined ? undefined : decryptGoldenRow(row);
}

const createGoldenSchema = z.object({
  stepKey: z.string().min(1),
  input: z.unknown(),
  expectedOutput: z.unknown(),
  description: z.string().max(GOLDEN_DESCRIPTION_MAX_CHARS).optional(),
});

function goldenCreator(steps: readonly AiStepSpec[]): GoldenCreator {
  const knownStepKeys = new Set(steps.map((s) => s.stepKey));
  return async (ctx, user, golden) => {
    if (!knownStepKeys.has(golden.stepKey)) {
      throw new UnprocessableError(`unknown pipeline step "${golden.stepKey}"`);
    }
    const exec = createEventStoreExecutor(goldenTableFromRegistry(ctx.registry), aiGoldenEntity, {
      entityName: GOLDEN_ENTITY_NAME,
    });
    return exec.create(
      {
        id: goldenAggregateId(),
        stepKey: golden.stepKey,
        input: golden.input,
        expectedOutput: golden.expectedOutput,
        ...(golden.description !== undefined && { description: golden.description }),
      },
      user,
      ctx.db,
    );
  };
}

function createGoldenHandler(createGolden: GoldenCreator, access: AccessRule) {
  return defineWriteHandler({
    name: "create-golden",
    description:
      "Adds a golden fixture for one declared pipeline step: an input plus the output the step is expected to produce, with an optional note. Dry-runs execute against goldens. The input and expected output are given explicitly; they are stored encrypted per tenant.",
    schema: createGoldenSchema,
    handler: async (event, ctx) => {
      const payload = event.payload;
      // The ai_goldens columns are NOT NULL, so null or a missing value cannot be stored.
      for (const field of ["input", "expectedOutput"] as const) {
        if (payload[field] === null || payload[field] === undefined) {
          throw new UnprocessableError(AiPipelineReasons.goldenJsonInvalid, {
            message: `${field} must not be null or missing`,
            details: { field },
          });
        }
      }
      return createGolden(ctx, event.user, payload);
    },
    access,
  });
}

const deleteGoldenSchema = z.object({ id: z.string().min(1) });

const deleteGoldenHandler = (access: AccessRule) =>
  defineWriteHandler({
    name: "delete-golden",
    description:
      "Permanently deletes a golden fixture, so it can no longer be used for dry-runs. This is a hard delete, not an appended revision, and cannot be undone.",
    agent: { risk: "high" },
    schema: deleteGoldenSchema,
    handler: async (event, ctx) => {
      const payload = event.payload;
      const existing = await goldenRow(ctx, event.user.tenantId, payload.id);
      if (!existing) throw new UnprocessableError(`no golden "${payload.id}"`);
      const exec = createEventStoreExecutor(goldenTableFromRegistry(ctx.registry), aiGoldenEntity, {
        entityName: GOLDEN_ENTITY_NAME,
      });
      return exec.forget({ id: payload.id }, event.user, ctx.db);
    },
    access,
  });

const goldensQuerySchema = z.object({ stepKey: z.string().min(1).optional() });

function goldensQueryHandler(access: AccessRule) {
  return defineQueryHandler({
    name: "goldens",
    description:
      "Lists the tenant's golden fixtures (input, expected output, note), optionally filtered to one step.",
    schema: goldensQuerySchema,
    handler: async (query, ctx): Promise<GoldensQueryResult> => {
      const payload = query.payload;
      const rows = await selectMany<GoldenRow>(ctx.db, goldenTableFromRegistry(ctx.registry), {
        tenantId: ctx.user.tenantId,
        ...(payload.stepKey !== undefined && { stepKey: payload.stepKey }),
      });
      return { items: await Promise.all(rows.map(decryptGoldenRow)) };
    },
    access,
  });
}

// =============================================================================
// Dry-run — run one step against a golden with an ad-hoc, never-persisted
// policy/prompt override. No domain write anywhere in this handler.
// =============================================================================

// Runner output is in-memory (may carry `undefined` fields) while goldens
// come back from jsonb (those keys are gone), so compare modulo undefined
// keys. Not Bun.deepEquals: this package must stay universal (Metro/RN).
function jsonDeepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    return (
      Array.isArray(a) &&
      Array.isArray(b) &&
      a.length === b.length &&
      a.every((item, index) => jsonDeepEqual(item, b[index]))
    );
  }
  const left = Object.entries(a).filter(([, value]) => value !== undefined);
  const right = Object.fromEntries(Object.entries(b).filter(([, value]) => value !== undefined));
  return (
    left.length === Object.keys(right).length &&
    left.every(([key, value]) => key in right && jsonDeepEqual(value, right[key]))
  );
}

const dryRunSchema = z.object({
  goldenId: z.string().min(1),
  enabled: z.boolean().optional(),
  // Ad-hoc model settings, merged over the active prompt's; never persisted.
  modelSettings: modelSettingsSchema.optional(),
  params: z.record(z.string(), z.unknown()).optional(),
  // Ad-hoc "Draft-Prompt": never written to prompt-store, scoped to this call.
  promptOverride: z.string().max(TRIAL_PROMPT_OVERRIDE_MAX_CHARS).optional(),
});
type DryRunPayload = z.infer<typeof dryRunSchema>;
type DryRunOverrides = Omit<DryRunPayload, "goldenId">;

function effectiveDryRunPolicy(
  spec: AiStepSpec,
  base: StepPolicy,
  overrides: DryRunOverrides,
): StepPolicy {
  const params =
    overrides.params === undefined
      ? base.params
      : resolveStepParams(spec, { ...base.params, ...overrides.params });
  return {
    enabled: overrides.enabled ?? base.enabled,
    params,
  };
}

async function activePromptSettings(
  ctx: HandlerContext,
  tenantId: string,
  spec: AiStepSpec,
): Promise<ModelSettings> {
  if (spec.promptKey === undefined) return spec.promptFallbackSettings ?? {};
  const promptKey = resolvePromptKey(spec.promptKey, { locale: ctx.locale });
  const { modelSettings } = await resolveActivePromptWithRevision(ctx, tenantId, promptKey, {
    fallback: "",
    ...(spec.promptFallbackSettings !== undefined && {
      fallbackSettings: spec.promptFallbackSettings,
    }),
  });
  return modelSettings;
}

async function assertAdHocModelSettings(
  ctx: HandlerContext,
  modelSettings: ModelSettings,
): Promise<void> {
  if (!mayChangeModelSettings(ctx.registry, ctx.user)) {
    throw new UnprocessableError(PromptStoreReasons.modelSettingsLocked);
  }
  // A platform connection never picks the model at run time (the operator's assignment runs), so
  // accepting it as an override would report a comparison that did not happen.
  const { providerId } = modelSettings;
  if (
    providerId !== undefined &&
    (await platformConnectionIdOf(ctx, ctx.user.tenantId, providerId)) !== undefined
  ) {
    throw new UnprocessableError(AiPipelineReasons.platformConnectionOverride, {
      message: "a platform connection cannot be chosen for a trial: the operator picks its model",
      details: { field: "connectionId" },
    });
  }
  await assertKnownModelSettings(ctx, ctx.user.tenantId, modelSettings);
}

async function loadTrialExample(
  ctx: HandlerContext,
  byKey: ReadonlyMap<string, AiStepSpec>,
  source: TrialRunSource,
  expectStepKey: string | undefined,
): Promise<{
  spec: AiStepSpec;
  stepKey: string;
  input: unknown;
  label: string;
  expectedOutput: unknown;
  compare: boolean;
}> {
  if (source.kind === "golden") {
    const golden = await goldenRow(ctx, ctx.user.tenantId, source.goldenId);
    if (!golden) throw new UnprocessableError(`no golden "${source.goldenId}"`);
    if (expectStepKey !== undefined && golden.stepKey !== expectStepKey) {
      throw new UnprocessableError(
        `golden "${source.goldenId}" belongs to step "${golden.stepKey}", not "${expectStepKey}"`,
      );
    }
    const spec = byKey.get(golden.stepKey);
    if (!spec) throw new UnprocessableError(`unknown pipeline step "${golden.stepKey}"`);
    return {
      spec,
      stepKey: golden.stepKey,
      input: golden.input,
      label: golden.description ?? golden.id,
      expectedOutput: golden.expectedOutput,
      compare: true,
    };
  }
  const spec = byKey.get(source.stepKey);
  if (!spec) throw new UnprocessableError(`unknown pipeline step "${source.stepKey}"`);
  if (spec.trialInput === undefined) {
    throw new UnprocessableError(AiPipelineReasons.trialRunRecordsNotOffered, {
      message: `step "${source.stepKey}" offers no app records for a trial run`,
      details: { stepKey: source.stepKey },
    });
  }
  const resolved = await spec.trialInput.resolveInput(ctx, source.recordId);
  if (resolved === undefined) {
    throw new UnprocessableError(AiPipelineReasons.trialRunRecordUnknown, {
      message: `no record "${source.recordId}"`,
      details: { recordId: source.recordId },
    });
  }
  return {
    spec,
    stepKey: source.stepKey,
    input: resolved.input,
    label: resolved.label,
    expectedOutput: null,
    compare: false,
  };
}

// The one place a dry-run executes, shared by the `dry-run` query and `start-dry-run`: it
// never touches the domain, only spends real provider money — HandlerContext is enough because
// resolveProviderForModelSettings takes the same generic context every handler gets.
// `expectStepKey` rejects a golden of another step before any provider call.
async function executeDryRun(
  ctx: HandlerContext,
  byKey: ReadonlyMap<string, AiStepSpec>,
  source: TrialRunSource,
  overrides: DryRunOverrides,
  expectStepKey?: string,
): Promise<ExecutedDryRun> {
  const example = await loadTrialExample(ctx, byKey, source, expectStepKey);
  const spec = example.spec;
  if (!spec.dryRun) {
    throw new UnprocessableError(`step "${example.stepKey}" declares no dry-run runner`);
  }
  // `{}` carries no ad-hoc change; prompt-store:edit likewise treats an
  // unchanged resubmission as allowed under the lock.
  if (overrides.modelSettings !== undefined && Object.keys(overrides.modelSettings).length > 0) {
    await assertAdHocModelSettings(ctx, overrides.modelSettings);
  }
  const promptSettings = await activePromptSettings(ctx, ctx.user.tenantId, spec);
  const modelSettings = mergeModelSettings(overrides.modelSettings ?? {}, promptSettings);
  const basePolicy = await resolveStepPolicy(ctx, ctx.user.tenantId, spec);
  const policy = effectiveDryRunPolicy(spec, basePolicy, overrides);
  const outcome = await spec.dryRun(
    ctx,
    ctx.user.tenantId,
    example.input,
    policy,
    modelSettings,
    overrides.promptOverride,
  );
  // Never fall back to $0 for an unpriced/unpinned model (cost.ts) — a
  // step with no resolved model reports cost as absent, not free.
  // ponytail: prices from the pricing table only; a provider-reported
  // cost (OpenRouter's reportedCostUsd) can't be expressed in
  // computeCost's return shape — renegotiate the shape if OpenRouter
  // is ever used here.
  const model = outcome.respondedModel ?? modelSettings.model;
  const cost =
    outcome.usage !== undefined && model !== undefined
      ? computeCost(
          addUsage(emptyUsage(), outcome.usage),
          model,
          Temporal.Now.instant().toString({ smallestUnit: "millisecond" }),
        )
      : null;
  return {
    example: { stepKey: example.stepKey, input: example.input, label: example.label },
    output: outcome.output,
    expectedOutput: example.expectedOutput,
    matches: example.compare ? jsonDeepEqual(outcome.output, example.expectedOutput) : null,
    usage: outcome.usage ?? null,
    cost,
  };
}

function dryRunHandler(steps: readonly AiStepSpec[], costs: AiCallsCosts, access: AccessRule) {
  const byKey = new Map(steps.map((s) => [s.stepKey, s]));
  return defineQueryHandler({
    name: "dry-run",
    description: `Executes one step's declared dry-run runner against a golden's input, using the live policy with optional ad-hoc overrides (enabled, model settings, params, prompt) that are never persisted, and reports the output, the golden's expected output, whether they match, and token usage${costs === "shown" ? " and cost" : ""}. Nothing is saved; the KI-Probelauf screen (\`start-dry-run\`) runs the same code and keeps the result. Writes no domain data but calls the real LLM provider, so every call spends provider budget — calls on the platform API key count against the tenant's platform token budget (from the app's ai-foundation \`resolvePlatformTokenBudget\`, or the monthly token limit of the platform screen), calls on the tenant's own key are not metered by the platform, and neither counts against ai-agent's monthly token cap. At most 20 runs per minute per user.`,
    schema: dryRunSchema,
    rateLimit: START_DRY_RUN_RATE_LIMIT,
    handler: async (query, ctx) => {
      const { goldenId, ...overrides } = query.payload;
      const result = await executeDryRun(ctx, byKey, { kind: "golden", goldenId }, overrides);
      return {
        output: result.output,
        expectedOutput: result.expectedOutput,
        matches: result.matches,
        usage: result.usage,
        ...(costs === "shown" && { cost: result.cost }),
      };
    },
    agent: { risk: "mid" },
    access,
  });
}

export type AiPipelineFeatureOptions = {
  /** "hidden": no cost figure in the trial runs and dry-run answer. Default "shown". */
  readonly costs?: AiCallsCosts;
  /** Access rule for every handler, screen and nav entry outside the AI trial run. Default { roles: ["TenantAdmin", "SystemAdmin"] }. */
  readonly access?: AccessRule;
  /** Access rule for the AI trial run: dry-run, start-dry-run, the trial-run queries, screens and nav entries. Default { roles: ["SystemAdmin"] }; `access` never applies to it. */
  readonly dryRunAccess?: AccessRule;
};

export function createAiPipelineFeature(
  steps: readonly AiStepSpec[],
  options: AiPipelineFeatureOptions = {},
): FeatureDefinition {
  const costs = options.costs ?? DEFAULT_AI_CALLS_COSTS;
  const access = options.access ?? DEFAULT_ACCESS;
  const dryRunAccess = options.dryRunAccess ?? DEFAULT_DRY_RUN_ACCESS;
  return defineFeature("ai-pipeline", (r) => {
    r.describe(
      `Tenant-editable policy layer for AI pipelines whose step structure lives in code. The app author declares one \`AiStepSpec\` per step instance (stable \`stepKey\`, a zod params schema, default policy, optional \`dryRun\` runner) and passes them to \`createAiPipelineFeature\`. A TenantAdmin overrides \`enabled\`/\`params\` per step: \`ai-pipeline:write:set-policy\` saves and activates it in one call (the shipped editor UI's contract); \`draft\`/\`activate\`/\`rollback\` split that into an explicit review gate — a draft has no run-time effect until \`activate\`, and \`rollback\` restores an older revision. \`resolveStepPolicy(ctx, tenantId, spec)\` always resolves the highest ACTIVE revision, never a draft. Goldens (\`create-golden\`/\`delete-golden\`/\`goldens\`) are curated input/expectedOutput fixtures per step; \`dry-run\` executes a step's declared \`dryRun\` runner against one golden with an ad-hoc, never-persisted policy/prompt override and reports whether the output matches, with usage${costs === "shown" ? "/cost" : ""} — no domain write. Use this when operators must retune AI behaviour live and preview a change before it goes live; the pipeline's step order and wiring stay in code. A step's system prompt belongs in prompt-store, never in a step's \`params\`: params are validated against the step's paramsSchema as ordinary configuration, not read as an instruction. Every handler, screen and nav entry outside the KI-Probelauf uses one access rule, default TenantAdmin and SystemAdmin; \`createAiPipelineFeature(steps, { access })\` replaces it. The KI-Probelauf (\`dry-run\`, \`start-dry-run\`, the trial-run queries, screens and nav entries) calls the real provider with ad-hoc prompts and model settings, so it has its own rule, default SystemAdmin only; \`{ dryRunAccess }\` replaces it and \`access\` never widens it.`,
    );
    r.requires({ features: ["tenant"] });
    // dry-run validates ad-hoc model settings against the mounted
    // llm-provider plugins, which only exist behind ai-foundation.
    r.requires({ features: ["ai-foundation"] });
    // dry-run resolves the step prompt via prompt-store (resolveActivePromptWithRevision).
    r.requires({ features: ["prompt-store"] });

    r.entity(aiStepPolicyRevisionEntity);
    r.entity(aiGoldenEntity);

    r.writeHandler(setPolicyHandler(steps, access));
    r.writeHandler(draftPolicyHandler(steps, access));
    r.writeHandler(activatePolicyHandler(steps, access));
    r.writeHandler(rollbackPolicyHandler(steps, access));
    const createGolden = goldenCreator(steps);
    r.writeHandler(createGoldenHandler(createGolden, access));
    r.writeHandler(deleteGoldenHandler(access));

    r.queryHandler(policiesQueryHandler(steps, access));
    r.queryHandler(revisionsQueryHandler(access));
    r.queryHandler(goldensQueryHandler(access));
    r.queryHandler(dryRunHandler(steps, costs, dryRunAccess));
    registerGoldenScreens(r, createGolden, access, steps);
    const stepsByKey = new Map(steps.map((s) => [s.stepKey, s]));
    registerTrialRun(
      r,
      steps,
      (ctx, payload, expectStepKey) => {
        const { source, ...overrides } = payload;
        return executeDryRun(ctx, stepsByKey, source, overrides, expectStepKey);
      },
      costs,
      dryRunAccess,
    );

    r.translations({ keys: AI_PIPELINE_I18N });
  });
}
