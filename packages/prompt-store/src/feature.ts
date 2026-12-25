// kumiko-feature-version: 1
//
// prompt-store — event-sourced, versioned prompt templates.
//
// Generalises the per-tenant config-key prompt (ai-tasks: triage, extract) into a
// versioned store: every edit appends an immutable revision, the highest
// revision is the active prompt, and rollback appends a copy of an older
// revision (git-revert style — the full history stays intact, "active" is
// always the newest row, never a movable pointer). Consumers resolve via
// `resolveActivePrompt`; admins (TenantAdmin or SystemAdmin by default,
// narrowable via `access`) edit/roll back via the prompt-admin screen — a
// declarative projectionList (this file) plus a projectionDetail editor with
// a "content"/"history" tab pair, no custom JSX anywhere.
//
// **Why not a config-key:** config-keys hold a single current value with no
// revision history or rollback. Operators tuning a prompt want "I made it
// worse → roll back" + an audit trail of who changed what when — that needs
// the event-sourced revision stream this feature provides.

import {
  assertKnownModelSettings,
  CONNECTION_OPTIONS_QUERY,
  isSystemAdminUser,
  isTenantConfigurationLocked,
  MODEL_OPTIONS_QUERY,
  MODEL_SETTINGS_TEXT_MAX_LENGTH,
  type ModelSettings,
  mayChangeModelSettings,
  modelSettingsSchema,
} from "@cosmicdrift/kumiko-ai-foundation";
import { TenantQueries } from "@cosmicdrift/kumiko-bundled-features/tenant";
import { isPiiCiphertext } from "@cosmicdrift/kumiko-framework/crypto";
import {
  createEventStoreExecutor,
  entityTableFromRegistry,
  type SchemaTable,
  selectMany,
  type TenantDb,
} from "@cosmicdrift/kumiko-framework/db";
import {
  type AccessRule,
  createSelectField,
  defineEntityDetailHandler,
  defineEntityListHandler,
  defineFeature,
  defineQueryHandler,
  defineWriteHandler,
  type FeatureDefinition,
  type HandlerContext,
  type Registry,
  type SessionUser,
} from "@cosmicdrift/kumiko-framework/engine";
import { UnprocessableError, ValidationError } from "@cosmicdrift/kumiko-framework/errors";
import { v5 as uuidv5 } from "uuid";
import * as z from "zod";
import {
  PROMPT_ADMIN_AUTHOR_CELL_COMPONENT,
  PROMPT_ADMIN_EDIT_SCREEN_ID,
  PROMPT_ADMIN_SCREEN_ID,
  PROMPT_MODEL_SETTINGS_SECTION_ID,
  PROMPT_TEMPLATE_EXTENSION,
  PROMPT_TEMPLATE_VERSION_ENTITY,
  PromptStoreHandlers,
  PromptStoreQueries,
  PromptStoreReasons,
} from "./constants.ts";
import { promptTemplateVersionEntity } from "./entity.ts";
import { PROMPT_STORE_HANDLER_I18N, PROMPT_STORE_I18N } from "./i18n.ts";
import { mergeModelSettings, modelSettingsOfRevision } from "./model-settings.ts";
import { registeredPromptTemplates } from "./prompt-template-registration.ts";

const adminOnlyAccess = { access: { roles: ["TenantAdmin", "SystemAdmin"] } } as const;

// Fixed UUIDv5 namespace for the revision aggregate-id derivation. In stone:
// changing it re-keys every revision stream → broken event-replay, broken
// projection-rebuilds, lost audit-trail.
const PROMPT_REVISION_NAMESPACE = "b7d3e1a0-9c42-4f6b-8e21-3a5f0c8d4e92";

// @wrapper-known uuid-domain
export function promptRevisionAggregateId(
  tenantId: string,
  promptKey: string,
  revision: number,
): string {
  return uuidv5(`${tenantId}|${promptKey}|${revision}`, PROMPT_REVISION_NAMESPACE);
}

export const promptVersionTableFromRegistry = (registry: Registry): SchemaTable =>
  entityTableFromRegistry(registry, PROMPT_TEMPLATE_VERSION_ENTITY, promptTemplateVersionEntity);

type PromptStoreReadCtx = { readonly db: TenantDb; readonly registry: Registry };
type PromptRevisionRow = {
  readonly promptKey: string;
  readonly revision: number;
  readonly content: string;
  readonly note: string | null;
  readonly authorId: string | null;
  readonly providerId: string | null;
  readonly model: string | null;
  readonly effort: string | null;
  readonly maxTokens: number | null;
  readonly modelSettingsSetBySystemAdmin: boolean | null;
  // selectMany returns the base column's coerced name, not "createdAt" — see isTemporalInstant guard in formatRevisionSummary.
  readonly insertedAt: unknown;
};

// The SINGLE source of truth for "what is the active revision" — edit's
// next-revision, revert's next-revision, and the resolver all read it, so they
// can never disagree. Order by the revision INTEGER (never insertedAt — clock
// skew would lie about which revision is newest).
async function latestRevisionRow(
  ctx: PromptStoreReadCtx,
  tenantId: string,
  promptKey: string,
): Promise<PromptRevisionRow | undefined> {
  const table = promptVersionTableFromRegistry(ctx.registry);
  const rows = await selectMany<PromptRevisionRow>(
    ctx.db,
    table,
    { tenantId, promptKey },
    { orderBy: { col: "revision", direction: "desc" }, limit: 1 },
  );
  return rows[0];
}

// Read one specific revision's row — used by rollback to copy its content.
async function revisionRow(
  ctx: PromptStoreReadCtx,
  tenantId: string,
  promptKey: string,
  revision: number,
): Promise<PromptRevisionRow | undefined> {
  const table = promptVersionTableFromRegistry(ctx.registry);
  const rows = await selectMany<PromptRevisionRow>(
    ctx.db,
    table,
    { tenantId, promptKey, revision },
    { limit: 1 },
  );
  return rows[0];
}

/**
 * Resolve the active (highest-revision) prompt content for a key, falling back
 * to the caller-owned code/config default when the store holds no revision yet.
 * Consumers (ai-tasks: triage, extract) own their default and pass it as `fallback`.
 */
export async function resolveActivePrompt(
  ctx: PromptStoreReadCtx,
  tenantId: string,
  promptKey: string,
  opts: { readonly fallback: string },
): Promise<string> {
  const { content } = await resolveActivePromptWithRevision(ctx, tenantId, promptKey, opts);
  return content;
}

/**
 * Same resolution as `resolveActivePrompt`, plus the revision number that
 * produced the content — `undefined` when no revision exists yet and the
 * fallback was used — and the model settings that apply: the revision's own,
 * completed from `fallbackSettings` (see `mergeModelSettings`). Provenance-
 * carrying consumers (ai-pipeline's AI steps) need all three.
 */
export async function resolveActivePromptWithRevision(
  ctx: PromptStoreReadCtx,
  tenantId: string,
  promptKey: string,
  opts: { readonly fallback: string; readonly fallbackSettings?: ModelSettings },
): Promise<{
  readonly content: string;
  readonly revision: number | undefined;
  readonly modelSettings: ModelSettings;
}> {
  const fallbackSettings = opts.fallbackSettings ?? {};
  // ctx.db (TenantDb) already scopes every query to its own tenantId; `tenantId`
  // is also passed explicitly into the row filter below (call-site convenience —
  // callers usually have it on hand without unwrapping ctx.db). Two tenant
  // sources with no cross-check would let a mismatched pair (TenantDb scoped to
  // A, tenantId = B) silently resolve zero rows and fall through to the fallback
  // instead of erroring, rather than fail loudly.
  if (ctx.db.tenantId !== tenantId) {
    throw new Error(
      `prompt-store: tenantId mismatch — ctx.db is scoped to "${ctx.db.tenantId}" but "${tenantId}" was passed explicitly`,
    );
  }
  const latest = await latestRevisionRow(ctx, tenantId, promptKey);
  if (!latest) {
    return { content: opts.fallback, revision: undefined, modelSettings: fallbackSettings };
  }
  if (isPiiCiphertext(latest.content)) {
    throw new Error(
      `prompt-store: revision ${latest.revision} of "${promptKey}" is still PII-ciphertext (written under a since-removed userOwned/subjectRef annotation) — rewrite the prompt content before it can be resolved as a system prompt.`,
    );
  }
  const revisionSettings = appliesUnderCurrentLock(ctx.registry, latest)
    ? modelSettingsOfRevision(latest)
    : {};
  return {
    content: latest.content,
    revision: latest.revision,
    modelSettings: mergeModelSettings(revisionSettings, fallbackSettings),
  };
}

// Under an app-wide AI lock only settings a SystemAdmin set apply; a TenantAdmin's
// (written before the lock, or via a stale client) fall back to the foundation defaults.
function appliesUnderCurrentLock(registry: Registry, revision: PromptRevisionRow): boolean {
  return !isTenantConfigurationLocked(registry) || revision.modelSettingsSetBySystemAdmin === true;
}

function isSameModelSettings(a: ModelSettings, b: ModelSettings): boolean {
  return (
    a.providerId === b.providerId &&
    a.model === b.model &&
    a.effort === b.effort &&
    a.maxTokens === b.maxTokens
  );
}

type RevisionModelSettings = {
  readonly settings: ModelSettings;
  readonly setBySystemAdmin: boolean;
};

function assertMayChangeModelSettings(ctx: PromptStoreReadCtx, user: SessionUser): void {
  if (!mayChangeModelSettings(ctx.registry, user)) {
    throw new UnprocessableError(PromptStoreReasons.modelSettingsLocked);
  }
}

// The key is a path segment of the edit-screen route, which does not URL-encode
// its params. Allowed are exactly the characters a browser leaves unchanged in a
// path (incl. encodeURIComponent output); "/", "?", "#", spaces and non-ASCII
// would resolve to a different entityId.
// Applies to new keys only: keys already stored stay editable and revertable.
const newPromptKeySchema = z
  .string()
  .min(1)
  .regex(/^(?:[A-Za-z0-9:._~!*'()-]|%[0-9A-Fa-f]{2})+$/)
  .refine((key) => key !== "." && key !== "..")
  // "%2E" is banned outright: encodeURIComponent never encodes ".", and URL parsing treats
  // "%2E" / "%2E%2E" as the dot segments the check above rejects.
  .refine((key) => !/%(?:2F|3F|23|2E)/i.test(key));

const promptKeySchema = z.string().min(1);

async function assertPromptKeyWritable(
  ctx: HandlerContext,
  tenantId: string,
  promptKey: string,
): Promise<void> {
  const isAllowed =
    newPromptKeySchema.safeParse(promptKey).success ||
    (await latestRevisionRow(ctx, tenantId, promptKey)) !== undefined;
  if (!isAllowed) {
    throw new ValidationError({
      fields: [
        {
          path: "promptKey",
          code: "invalid_prompt_key",
          i18nKey: "errors.validation.failed",
        },
      ],
    });
  }
}

// "" is what a cleared select sends, null what the detail record seeds an unset one with;
// both mean "no value" and are normalized away below. Only "" counts as clearing.
const clearableText = z.string().max(MODEL_SETTINGS_TEXT_MAX_LENGTH).nullish();

const editSchema = modelSettingsSchema.extend({
  promptKey: promptKeySchema,
  providerId: clearableText,
  model: clearableText,
  // Omitted = keep the active revision's content (a model-only save).
  content: z.string().min(1).optional(),
  // The detail record seeds the form with note: null; null means no note.
  note: z.string().nullish(),
  clearModelSettings: z.boolean().optional(),
});
type EditPayload = z.infer<typeof editSchema>;

function isFilled(value: string | null | undefined): value is string {
  return value !== undefined && value !== null && value !== "";
}

function submittedModelSettings(payload: EditPayload): ModelSettings {
  const { providerId, model, effort, maxTokens } = payload;
  return {
    ...(isFilled(providerId) && { providerId }),
    ...(isFilled(model) && { model }),
    ...(effort !== undefined && { effort }),
    ...(maxTokens !== undefined && { maxTokens }),
  };
}

// A select the user emptied arrives as "": the override was removed on purpose.
function clearsModelSelection(payload: EditPayload, submitted: ModelSettings): boolean {
  return (
    Object.keys(submitted).length === 0 &&
    (payload.providerId === "" || payload.model === "") &&
    payload.effort === undefined &&
    payload.maxTokens === undefined
  );
}

// The two-select form sends no effort/maxTokens; the same connection and model keeps them.
function isUnchangedChoice(submitted: ModelSettings, carried: ModelSettings): boolean {
  const samePair = submitted.providerId === carried.providerId && submitted.model === carried.model;
  const keepsCarried =
    samePair && submitted.effort === undefined && submitted.maxTokens === undefined;
  return keepsCarried || isSameModelSettings(submitted, carried);
}

// Settings are part of a revision, so a text-only edit must carry the active
// revision's settings (and who set them) forward or it would silently reset them.
async function settingsForEdit(
  ctx: HandlerContext,
  user: SessionUser,
  payload: EditPayload,
  latest: PromptRevisionRow | undefined,
): Promise<RevisionModelSettings> {
  const submitted = submittedModelSettings(payload);
  const hasSubmitted = Object.keys(submitted).length > 0;
  const carried: RevisionModelSettings = latest
    ? {
        settings: modelSettingsOfRevision(latest),
        setBySystemAdmin: latest.modelSettingsSetBySystemAdmin === true,
      }
    : { settings: {}, setBySystemAdmin: false };
  if (payload.clearModelSettings === true || clearsModelSelection(payload, submitted)) {
    if (hasSubmitted && payload.clearModelSettings === true) {
      throw new UnprocessableError(PromptStoreReasons.clearModelSettingsConflict);
    }
    assertMayChangeModelSettings(ctx, user);
    return { settings: {}, setBySystemAdmin: isSystemAdminUser(user) };
  }
  if (!hasSubmitted) return carried;
  const unchanged = isUnchangedChoice(submitted, carried.settings);
  if (!unchanged) assertMayChangeModelSettings(ctx, user);
  await assertKnownModelSettings(ctx, user.tenantId, submitted);
  return {
    settings: unchanged ? carried.settings : submitted,
    // A SystemAdmin re-submitting identical settings still vouches for them, so
    // they keep applying under an app-wide lock.
    setBySystemAdmin: isSystemAdminUser(user) || (unchanged && carried.setBySystemAdmin),
  };
}

async function appendRevision(
  ctx: PromptStoreReadCtx,
  user: SessionUser,
  latest: PromptRevisionRow | undefined,
  fields: {
    readonly promptKey: string;
    readonly content: string;
    readonly note?: string;
    readonly modelSettings: RevisionModelSettings;
  },
) {
  const nextRevision = (latest?.revision ?? 0) + 1;
  const id = promptRevisionAggregateId(user.tenantId, fields.promptKey, nextRevision);
  const table = promptVersionTableFromRegistry(ctx.registry);
  const exec = createEventStoreExecutor(table, promptTemplateVersionEntity, {
    entityName: PROMPT_TEMPLATE_VERSION_ENTITY,
  });
  const result = await exec.create(
    {
      id,
      promptKey: fields.promptKey,
      revision: nextRevision,
      content: fields.content,
      ...(fields.note !== undefined && { note: fields.note }),
      ...fields.modelSettings.settings,
      modelSettingsSetBySystemAdmin: fields.modelSettings.setBySystemAdmin,
      // Server-derived, not client input: the TenantAdmin who wrote this
      // revision (edit or revert both funnel through here).
      authorId: user.id,
    },
    user,
    ctx.db,
  );
  return { result, revision: nextRevision, id };
}

export type PromptRevisionSnapshot = {
  readonly revision: number;
  readonly content: string;
  readonly note: string | null;
  readonly authorId: string | null;
};

export type AppendPromptRevisionResult =
  | { readonly status: "appended"; readonly revision: number; readonly id: string }
  | { readonly status: "skipped"; readonly active: PromptRevisionSnapshot | undefined }
  | { readonly status: "conflict"; readonly revision: number; readonly id: string };

function snapshotOfRevision(
  row: PromptRevisionRow | undefined,
): PromptRevisionSnapshot | undefined {
  if (!row) return undefined;
  return { revision: row.revision, content: row.content, note: row.note, authorId: row.authorId };
}

/**
 * Code-side seeding of a prompt without overwriting tenant revisions: without `when` it only
 * appends while no revision exists; pass `when: () => true` to replace an active one on purpose.
 * `when` and the write see the same row, so an admin revision landing in between surfaces as
 * `conflict` instead of being replaced. The active revision's model settings carry over unchanged.
 */
export async function appendPromptRevision(
  ctx: PromptStoreReadCtx,
  by: SessionUser,
  fields: {
    readonly promptKey: string;
    readonly content: string;
    readonly note?: string;
    readonly when?: (active: PromptRevisionSnapshot | undefined) => boolean | Promise<boolean>;
  },
): Promise<AppendPromptRevisionResult> {
  if (ctx.db.tenantId !== by.tenantId) {
    throw new Error(
      `prompt-store: tenantId mismatch — ctx.db is scoped to "${ctx.db.tenantId}" but the user belongs to "${by.tenantId}"`,
    );
  }
  const latest = await latestRevisionRow(ctx, by.tenantId, fields.promptKey);
  const active = snapshotOfRevision(latest);
  const shouldAppend = fields.when ? await fields.when(active) : active === undefined;
  if (!shouldAppend) return { status: "skipped", active };
  const { result, revision, id } = await appendRevision(ctx, by, latest, {
    promptKey: fields.promptKey,
    content: fields.content,
    ...(fields.note !== undefined && { note: fields.note }),
    modelSettings: {
      settings: latest ? modelSettingsOfRevision(latest) : {},
      setBySystemAdmin: latest?.modelSettingsSetBySystemAdmin === true,
    },
  });
  if (result.isSuccess) return { status: "appended", revision, id };
  if (result.error.code === "version_conflict") return { status: "conflict", revision, id };
  throw new Error(
    `prompt-store: appending revision ${revision} of "${fields.promptKey}" failed: ${result.error.code} — ${JSON.stringify(result.error.details ?? {})}`,
  );
}

const editHandler = defineWriteHandler({
  name: "edit",
  description:
    "Saves new content and optional model settings (providerId, model, effort, maxTokens) for a prompt template by appending a revision that becomes the active prompt immediately, recording the author and an optional note. Content may be omitted to save only the model: the revision then takes over the active revision's content (or the built-in default of a registered key without a revision). Model settings are validated against the mounted providers and, on a platform connection, against the platform's model allow-list; a model needs its providerId; an empty providerId and model removes the override. When the payload carries no model settings the new revision keeps those of the active revision, and clearModelSettings: true drops them so the code and tenant defaults apply again. The owning AI feature uses this content verbatim as its system prompt and the settings to pick its model, so the change alters that feature's behaviour at once; earlier revisions stay restorable via revert. Fails when content, model settings and their provenance are identical to the active revision and no note is given, because that would append an empty revision.",
  agent: { risk: "high" },
  schema: editSchema,
  handler: async (event, ctx) => {
    const payload = event.payload;
    await assertPromptKeyWritable(ctx, event.user.tenantId, payload.promptKey);
    // One read: a revision landing in between must surface as version_conflict.
    const latest = await latestRevisionRow(ctx, event.user.tenantId, payload.promptKey);
    const modelSettings = await settingsForEdit(ctx, event.user, payload, latest);
    const content =
      payload.content ??
      latest?.content ??
      registeredPromptTemplates(ctx.registry).get(payload.promptKey)?.fallback;
    if (content === undefined) {
      throw new UnprocessableError(PromptStoreReasons.contentRequired, {
        message: `prompt-template "${payload.promptKey}" has no revision and no built-in default, so a first save needs content`,
        details: { promptKey: payload.promptKey },
      });
    }
    if (
      latest &&
      latest.content === content &&
      isSameModelSettings(modelSettings.settings, modelSettingsOfRevision(latest)) &&
      modelSettings.setBySystemAdmin === (latest.modelSettingsSetBySystemAdmin === true) &&
      !payload.note
    ) {
      throw new UnprocessableError(PromptStoreReasons.noChange, {
        message: `edit of prompt-template "${payload.promptKey}" changes nothing against the active revision ${latest.revision}`,
        details: { promptKey: payload.promptKey },
      });
    }
    const { result } = await appendRevision(ctx, event.user, latest, {
      promptKey: payload.promptKey,
      content,
      ...(payload.note != null && { note: payload.note }),
      modelSettings,
    });
    return result;
  },
  ...adminOnlyAccess,
});

const revertSchema = z.object({
  promptKey: promptKeySchema,
  toRevision: z.number().int().positive(),
});

// Rollback = append a NEW revision copying an older one's content and model
// settings (git-revert style). History stays intact; "active" remains the highest revision.
const revertHandler = defineWriteHandler({
  name: "revert",
  description:
    "Restores an older revision of a prompt template by appending a new active revision that copies its content and model settings, noted as a revert; the full history is kept. Fails if the key has no such revision or the target is already active.",
  agent: { risk: "high" },
  schema: revertSchema,
  handler: async (event, ctx) => {
    const payload = event.payload;
    await assertPromptKeyWritable(ctx, event.user.tenantId, payload.promptKey);
    const target = await revisionRow(
      ctx,
      event.user.tenantId,
      payload.promptKey,
      payload.toRevision,
    );
    if (!target) {
      throw new UnprocessableError(PromptStoreReasons.revisionNotFound, {
        message: `prompt-template "${payload.promptKey}" has no revision ${payload.toRevision} to revert to`,
        details: { promptKey: payload.promptKey, toRevision: payload.toRevision },
      });
    }
    const latest = await latestRevisionRow(ctx, event.user.tenantId, payload.promptKey);
    if (latest && latest.revision === payload.toRevision) {
      throw new UnprocessableError(PromptStoreReasons.alreadyActive, {
        message: `revision ${payload.toRevision} of prompt-template "${payload.promptKey}" is already active`,
        details: { promptKey: payload.promptKey, toRevision: payload.toRevision },
      });
    }
    const targetSettings = modelSettingsOfRevision(target);
    const activeSettings = latest ? modelSettingsOfRevision(latest) : {};
    const changesSettings = !isSameModelSettings(targetSettings, activeSettings);
    if (changesSettings) assertMayChangeModelSettings(ctx, event.user);
    const setBySystemAdmin = changesSettings
      ? isSystemAdminUser(event.user) || target.modelSettingsSetBySystemAdmin === true
      : isSystemAdminUser(event.user) || latest?.modelSettingsSetBySystemAdmin === true;
    const { result } = await appendRevision(ctx, event.user, latest, {
      promptKey: payload.promptKey,
      content: target.content,
      note: `revert of revision ${payload.toRevision}`,
      modelSettings: { settings: targetSettings, setBySystemAdmin },
    });
    return result;
  },
  ...adminOnlyAccess,
});

type PromptKeyRow = {
  readonly promptKey: string;
  readonly revision: number;
  readonly note: string | null;
  readonly authorId: string | null;
};

const DEFAULT_PROMPT_KEYS_PAGE = 500;

const tenantMembersSchema = z.array(
  z
    .object({
      userId: z.string(),
      email: z.string().nullable(),
      displayName: z.string().nullable(),
    })
    .passthrough(),
);

// One tenant:query:members call per distinct author, filtered by userId: the
// unfiltered query loads and decrypts the whole member list, but a page shows
// few authors. Sequential because the KMS decrypt pool is small. Missing
// entries (deleted/removed member) stay unmapped; the caller renders that as
// "unknown" rather than a raw id.
async function resolveAuthorLabels(
  ctx: HandlerContext,
  authorIds: readonly string[],
): Promise<Map<string, string>> {
  const labels = new Map<string, string>();
  for (const id of new Set(authorIds)) {
    const members = tenantMembersSchema.parse(
      await ctx.dispatch.query(TenantQueries.members, { userId: id }),
    );
    const member = members.find((m) => m.userId === id);
    const label = member?.displayName ?? member?.email ?? null;
    if (label !== null) labels.set(id, label);
  }
  return labels;
}

const keysQuery = defineQueryHandler({
  name: "keys",
  liveEntities: [PROMPT_TEMPLATE_VERSION_ENTITY],
  description:
    "Lists every prompt key the tenant has stored plus every key an AI feature has registered, each with its active revision number, note and author name; a registered key without a stored revision shows revision 0 and no note or author; pages with limit (default 500), offset and totalCount.",
  // offset in the shape makes the generic list screen page through it (derived by buildAppSchema).
  schema: z.object({
    limit: z.number().int().min(1).max(500).optional(),
    offset: z.number().int().min(0).optional(),
    totalCount: z.boolean().optional(),
  }),
  access: adminOnlyAccess.access,
  handler: async (query, ctx) => {
    const table = promptVersionTableFromRegistry(ctx.registry);
    const { limit = DEFAULT_PROMPT_KEYS_PAGE, offset = 0, totalCount } = query.payload;
    const storedLatest = await selectMany<PromptKeyRow>(
      ctx.db,
      table,
      {},
      {
        fields: ["promptKey", "revision", "note", "authorId"],
        distinctOn: ["promptKey"],
        orderBy: [
          { col: "promptKey", direction: "asc" },
          { col: "revision", direction: "desc" },
        ],
      },
    );
    const storedKeys = new Set(storedLatest.map((r) => r.promptKey));
    const unstoredRegistered = [...registeredPromptTemplates(ctx.registry).keys()]
      .filter((key) => !storedKeys.has(key))
      .map((promptKey): PromptKeyRow => ({ promptKey, revision: 0, note: null, authorId: null }));
    const allKeys = [...storedLatest, ...unstoredRegistered].sort((a, b) =>
      a.promptKey < b.promptKey ? -1 : a.promptKey > b.promptKey ? 1 : 0,
    );
    const page = allKeys.slice(offset, offset + limit);
    const authorIds = page.map((r) => r.authorId).filter((id): id is string => id !== null);
    const authorLabelById = await resolveAuthorLabels(ctx, authorIds);
    return {
      rows: page.map((r) => ({
        promptKey: r.promptKey,
        revision: r.revision,
        note: r.note,
        authorLabel: r.authorId === null ? null : (authorLabelById.get(r.authorId) ?? null),
      })),
      nextCursor: null,
      ...(totalCount === true && { total: allKeys.length }),
    };
  },
});

// All revisions for one key (newest first) — history tab of the editor.
// No `content` on this row: the writeForm section's own `detail` query
// carries the active content, this list only needs to render/revert history.
const revisionsQuery = defineQueryHandler({
  name: "revisions",
  liveEntities: [PROMPT_TEMPLATE_VERSION_ENTITY],
  description:
    "Lists the revision history of one prompt key, newest first, with note, model settings, author name and which revision is active; the content itself is not included.",
  schema: z.object({ promptKey: z.string().min(1) }),
  access: adminOnlyAccess.access,
  handler: async (query, ctx) => {
    const table = promptVersionTableFromRegistry(ctx.registry);
    // ponytail: caps at 200 revisions per key, add pagination if a key exceeds that
    const rows = await selectMany<PromptRevisionRow>(
      ctx.db,
      table,
      { tenantId: ctx.user.tenantId, promptKey: query.payload.promptKey },
      { orderBy: { col: "revision", direction: "desc" }, limit: 200 },
    );
    const authorIds = rows.map((r) => r.authorId).filter((id): id is string => id !== null);
    const authorLabelById = await resolveAuthorLabels(ctx, authorIds);
    // Ordered by revision desc above, so rows[0] carries the highest revision
    // for this promptKey — the same "active" definition latestRevisionRow uses.
    const activeRevision = rows[0]?.revision;
    return {
      rows: rows.map((r) => ({
        promptKey: r.promptKey,
        revision: r.revision,
        note: r.note,
        providerId: r.providerId,
        model: r.model,
        effort: r.effort,
        maxTokens: r.maxTokens,
        authorLabel: r.authorId === null ? null : (authorLabelById.get(r.authorId) ?? null),
        isActive: r.revision === activeRevision,
      })),
      nextCursor: null,
    };
  },
});

// Tag check, not instanceof: the framework's row coercion builds instants from its
// own polyfill import, while globalThis.Temporal may be a native (different) class.
function isTemporalInstant(value: unknown): value is Temporal.Instant {
  return (
    typeof value === "object" &&
    value !== null &&
    (value as { [Symbol.toStringTag]?: unknown })[Symbol.toStringTag] === "Temporal.Instant"
  );
}

export function formatRevisionSummary(
  revision: number,
  insertedAt: unknown,
  authorLabel: string | null,
  zone: string,
): string {
  const segments = [`v${revision}`];
  if (isTemporalInstant(insertedAt)) {
    segments.push(insertedAt.toZonedDateTimeISO(zone).toPlainDate().toString());
  }
  if (authorLabel !== null) {
    segments.push(authorLabel);
  }
  return segments.join(" · ");
}

// The editor's own record — highest revision of one key; a registered key
// without a stored revision opens as revision 0 with its code default. `null`
// when the key is neither stored nor registered (same not-found convention as
// jobs:query:details / sessions user-session:detail: a missing row is a valid
// query result, not an error).
const detailQuery = defineQueryHandler({
  name: "detail",
  liveEntities: [PROMPT_TEMPLATE_VERSION_ENTITY],
  description:
    "Returns the active revision of one prompt key with its content, model settings, whether the caller may change them (modelSettingsLocked), author and a short summary line. The note is always null so a new revision does not inherit it; the active revision's note is in activeNote. A key an AI feature registered but the tenant never saved returns revision 0 with the feature's built-in default as content; null if the key is neither stored nor registered.",
  schema: z.object({ promptKey: z.string().min(1) }),
  access: adminOnlyAccess.access,
  handler: async (query, ctx) => {
    const latest = await latestRevisionRow(ctx, ctx.user.tenantId, query.payload.promptKey);
    const modelSettingsLocked = !mayChangeModelSettings(ctx.registry, ctx.user);
    if (!latest) {
      const registration = registeredPromptTemplates(ctx.registry).get(query.payload.promptKey);
      if (!registration) return null;
      const { providerId, model, effort, maxTokens } = registration.fallbackSettings ?? {};
      return {
        promptKey: query.payload.promptKey,
        content: registration.fallback,
        note: null,
        activeNote: null,
        providerId: providerId ?? null,
        model: model ?? null,
        effort: effort ?? null,
        maxTokens: maxTokens ?? null,
        modelSettingsLocked,
        revision: 0,
        authorLabel: null,
        revisionSummary: formatRevisionSummary(0, undefined, null, ctx.tz.user),
      };
    }
    const authorLabelById = await resolveAuthorLabels(
      ctx,
      latest.authorId === null ? [] : [latest.authorId],
    );
    const authorLabel =
      latest.authorId === null ? null : (authorLabelById.get(latest.authorId) ?? null);
    return {
      promptKey: latest.promptKey,
      content: latest.content,
      // The writeForm seeds itself from this record; a non-null note would be
      // copied onto the next revision.
      note: null,
      activeNote: latest.note,
      providerId: latest.providerId,
      model: latest.model,
      effort: latest.effort,
      maxTokens: latest.maxTokens,
      modelSettingsLocked,
      revision: latest.revision,
      authorLabel,
      revisionSummary: formatRevisionSummary(
        latest.revision,
        latest.insertedAt,
        authorLabel,
        ctx.tz.user,
      ),
    };
  },
});

const EMPTY_SELECTION_LABEL = "prompt-store:option.useDefault";

const connectionSelect = createSelectField({
  options: [],
  optionsQuery: CONNECTION_OPTIONS_QUERY,
  optionsQueryPayload: { capability: "text", emptyLabel: EMPTY_SELECTION_LABEL },
});
// The models follow the connection pick; an empty pick offers none.
const modelSelect = createSelectField({
  options: [],
  optionsQuery: MODEL_OPTIONS_QUERY,
  optionsQueryPayload: {
    capability: "text",
    connectionId: { field: "providerId" },
    emptyLabel: EMPTY_SELECTION_LABEL,
  },
});

export type PromptStoreFeatureOptions = {
  /** Who may list, edit and revert prompts and open the prompt-admin screens. Replaces the
   *  default rule for this feature's handlers and screens, but must be a non-empty subset of
   *  TenantAdmin/SystemAdmin: the screens call admin-only queries of other features (tenant
   *  members, AI connection/model options) with the caller's roles. */
  readonly access?: AccessRule;
};

function assertAccessWithinAdminRoles(access: AccessRule): void {
  const allowedRoles: readonly string[] = adminOnlyAccess.access.roles;
  const withinAdminRoles =
    "roles" in access &&
    access.anySignedIn !== true &&
    access.roles.length > 0 &&
    access.roles.every((role) => allowedRoles.includes(role));
  if (!withinAdminRoles) {
    throw new Error(
      `[prompt-store] access must be a non-empty roles rule limited to ${allowedRoles.join("/")} ` +
        "(no openToAll/anySignedIn, no other roles): the prompt-admin screens call admin-only " +
        "queries of other features (tenant members, AI connection/model options) as the caller.",
    );
  }
}

export function createPromptStoreFeature(
  options: PromptStoreFeatureOptions = {},
): FeatureDefinition {
  const access = options.access ?? adminOnlyAccess.access;
  assertAccessWithinAdminRoles(access);
  return defineFeature("prompt-store", (r) => {
    r.describe(
      "Event-sourced store for versioned prompt templates: every edit appends an immutable revision, the highest revision is active, and rollback appends a copy of an older revision so the full history is preserved. Consume it via `resolveActivePrompt(ctx, tenantId, promptKey, { fallback })`, which returns the active revision or the caller-owned default when no revision exists yet. Use this instead of a plain config-key when you need an audit trail of prompt changes and the ability to roll back without a deploy. Admins (TenantAdmin and SystemAdmin by default, narrowed to a subset of TenantAdmin/SystemAdmin via `createPromptStoreFeature({ access })`) edit and roll back via the prompt-admin screen.",
    );
    r.requires({ features: ["tenant"] });
    r.requires({ features: ["ai-foundation"] });

    r.extendsRegistrar(PROMPT_TEMPLATE_EXTENSION, { onRegister: () => {} });

    r.entity(promptTemplateVersionEntity);
    r.writeHandler({ ...editHandler, access });
    r.writeHandler({ ...revertHandler, access });

    // generic entity handlers stay registered: keysQuery/revisionsQuery shape responses admin-only
    r.queryHandler(
      defineEntityListHandler(PROMPT_TEMPLATE_VERSION_ENTITY, promptTemplateVersionEntity, {
        access,
        description:
          "Lists the tenant's stored prompt template revisions as raw rows (prompt key, revision, content, note, author id); keys and revisions give the admin-shaped views.",
      }),
    );
    r.queryHandler(
      defineEntityDetailHandler(PROMPT_TEMPLATE_VERSION_ENTITY, promptTemplateVersionEntity, {
        access,
        description:
          "Returns one stored prompt template revision by id as a raw row, including its content.",
      }),
    );
    r.queryHandler({ ...keysQuery, access });
    r.queryHandler({ ...revisionsQuery, access });
    r.queryHandler({ ...detailQuery, access });

    r.screen({
      id: PROMPT_ADMIN_SCREEN_ID,
      type: "projectionList",
      description: "prompt-store.admin.description",
      query: PromptStoreQueries.keys,
      columns: [
        { field: "promptKey", label: "prompt-store.admin.col.key" },
        { field: "revision", label: "prompt-store.admin.col.activeRevision" },
        { field: "note", label: "prompt-store.admin.col.note" },
        {
          field: "authorLabel",
          label: "prompt-store.admin.col.author",
          renderer: { react: { __component: PROMPT_ADMIN_AUTHOR_CELL_COMPONENT } },
        },
      ],
      rowActions: [
        {
          kind: "navigate",
          id: "open",
          label: "prompt-store.admin.open",
          screen: PROMPT_ADMIN_EDIT_SCREEN_ID,
          entityId: "promptKey",
          style: "secondary",
          rowClick: true,
        },
      ],
      access,
    });
    r.screen({
      id: PROMPT_ADMIN_EDIT_SCREEN_ID,
      type: "projectionDetail",
      description: "prompt-store.admin.edit.description",
      query: PromptStoreQueries.detail,
      idParam: "promptKey",
      listScreenId: PROMPT_ADMIN_SCREEN_ID,
      access,
      header: { title: "promptKey", subtitle: "revisionSummary" },
      layout: {
        mode: "tabs",
        sections: [
          {
            id: "content",
            kind: "writeForm",
            title: "prompt-store.admin.content",
            description: "prompt-store.admin.content.description",
            fieldDefs: {
              promptKey: { type: "text", required: true },
              content: { type: "longText", required: true, multiline: { rows: 16 } },
              note: { type: "text" },
            },
            fields: [
              { field: "promptKey", visible: false },
              { field: "content", required: true },
              { field: "note" },
            ],
            handler: PromptStoreHandlers.edit,
            submitLabel: "prompt-store.admin.save",
          },
          {
            id: PROMPT_MODEL_SETTINGS_SECTION_ID,
            kind: "writeForm",
            title: "prompt-store.admin.model",
            description: "prompt-store.model.description",
            fieldDefs: {
              promptKey: { type: "text", required: true },
              modelSettingsLocked: { type: "boolean" },
              providerId: connectionSelect,
              model: modelSelect,
            },
            fields: [
              { field: "promptKey", visible: false },
              { field: "modelSettingsLocked", visible: false },
              { field: "providerId", readOnly: { field: "modelSettingsLocked", eq: true } },
              { field: "model", readOnly: { field: "modelSettingsLocked", eq: true } },
            ],
            handler: PromptStoreHandlers.edit,
            submitLabel: "prompt-store.model.save",
          },
          {
            id: "history",
            kind: "relatedList",
            title: "prompt-store.admin.history",
            query: PromptStoreQueries.revisions,
            parentParam: "promptKey",
            columns: [
              { field: "revision", label: "prompt-store.admin.col.revision" },
              { field: "note", label: "prompt-store.admin.col.note" },
              { field: "model", label: "prompt-store.admin.col.model" },
              { field: "authorLabel", label: "prompt-store.admin.col.author" },
              {
                field: "isActive",
                label: "prompt-store.admin.col.isActive",
                hideOnNarrow: true,
                renderer: { format: "boolean" },
              },
            ],
            rowActions: [
              {
                id: "revert",
                label: "prompt-store.admin.revert",
                handler: PromptStoreHandlers.revert,
                payload: { map: { promptKey: "promptKey", toRevision: "revision" } },
                confirm: "prompt-store.admin.revert.confirm",
                style: "danger",
                // The active revision has nothing to revert to — hide the action
                // rather than let it append a no-op copy of itself.
                visible: { field: "isActive", eq: false },
              },
            ],
          },
        ],
      },
    });
    r.nav({
      id: "prompt-admin",
      label: "prompt-store:nav.promptAdmin",
      icon: "file",
      screen: "prompt-store:screen:prompt-admin",
      order: 40,
    });
    r.translations({ keys: PROMPT_STORE_I18N });
    r.translations({ keys: PROMPT_STORE_HANDLER_I18N });
  });
}

export const promptStoreFeature = createPromptStoreFeature();
