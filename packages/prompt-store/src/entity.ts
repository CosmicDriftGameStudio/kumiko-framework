// prompt-template-version — append-only ES entity. Each edit (and each
// rollback) is a NEW immutable version row; the highest version is the
// active prompt. Models the tenant-editable layer of the prompt
// with full version history + audit.
//
// **Identity:** internal UUID is the aggregate-stream key; the natural
// lookup is (tenantId, promptKey, version). The create-handler derives
// the aggregate-id deterministically from that triple (uuidv5), so a
// duplicate (key, version) collides as ES `version_conflict` rather than
// a projection-layer pg-23505.
//
// **No softDelete:** versions are immutable history. A bad edit is undone
// by appending a new version (rollback), never by deleting a row.
//
// **content:** createLongTextField — prompts can run several KB; the 200-char
// default of createTextField would truncate. Soft-cap 1 MB belt-and-braces.
//
// **content/note are NOT personal data.** They were annotated
// `userOwned: { ownerField: "authorId" }`, which claimed a subject relation
// that does not exist: a prompt template describes the tenant's
// classification process, not the admin who typed it. The annotation also
// broke the store outright — `resolveActivePrompt` reads the projection
// column directly, so under a configured KMS every consumer got the
// ciphertext instead of the prompt — and it tied the tenant's live
// configuration to a subject key that Art. 17 may erase. The personal datum
// here is `authorId`, marked `personal: "ref"` (a plain FK into `user`,
// triggers no encryption — see fields.ts). The EXT_USER_DATA hooks cover it:
// export lists the revisions an admin authored, anonymize severs the link
// and keeps the config. Do not write personal data into a prompt.

import {
  AI_EFFORTS,
  MAX_MODEL_SETTINGS_OUTPUT_TOKENS,
  MODEL_SETTINGS_TEXT_MAX_LENGTH,
} from "@cosmicdrift/kumiko-ai-foundation";
import {
  createBooleanField,
  createEntity,
  createLongTextField,
  createNumberField,
  createSelectField,
  createTextField,
} from "@cosmicdrift/kumiko-framework/engine";

export const promptTemplateVersionEntity = createEntity({
  name: "prompt-template-version",
  description:
    "One immutable revision of a tenant's prompt template: the prompt key, a revision number that only grows (the highest is the active prompt), the full content, an optional note and the author's user id. Rows are only ever appended, never edited in place.",
  table: "ai_prompt_template_versions",
  fields: {
    /** Stable prompt identifier, e.g. "ai-triage:system". Tenant-scoped. */
    promptKey: createTextField({
      required: true,
      sortable: true,
      personal: false,
      reason: "technical_reference",
    }),
    /** Monotonic per (tenantId, promptKey), starting at 1. Highest = active.
     *  Named `revision`, NOT `version`: the framework reserves `version` as
     *  the optimistic-lock base column on every entity table — a field named
     *  `version` collides with it (every row pins to base-version 1). */
    revision: createNumberField({ required: true, sortable: true, integer: true }),
    /** The prompt text for this revision. Tenant configuration, NOT the
     *  author's personal data — see the classification note in the header. */
    // readAsInstruction: a later run feeds this to the LLM as its system prompt.
    content: createLongTextField({
      required: true,
      maxLength: 1_000_000,
      personal: false,
      reason: "is_business_data",
      readAsInstruction: true,
    }),
    /** Optional edit note, e.g. "revert of revision 2". */
    note: createTextField({
      required: false,
      personal: false,
      reason: "is_business_data",
    }),
    /** Model settings are part of the revision, not inherited from the previous
     *  one. Null on revisions written before these fields existed and on
     *  revisions that leave a setting to the code default or tenant default. */
    providerId: createTextField({
      required: false,
      maxLength: MODEL_SETTINGS_TEXT_MAX_LENGTH,
      personal: false,
      reason: "technical_reference",
    }),
    model: createTextField({
      required: false,
      maxLength: MODEL_SETTINGS_TEXT_MAX_LENGTH,
      personal: false,
      reason: "technical_reference",
    }),
    effort: createSelectField({
      options: AI_EFFORTS,
      required: false,
      personal: false,
      reason: "technical_reference",
    }),
    maxTokens: createNumberField({
      required: false,
      integer: true,
      max: MAX_MODEL_SETTINGS_OUTPUT_TOKENS,
      personal: false,
      reason: "technical_reference",
    }),
    /** Whether a SystemAdmin set this revision's model settings. Null on older
     *  revisions, read as false: under an app-wide AI lock only SystemAdmin-set
     *  settings apply. */
    modelSettingsSetBySystemAdmin: createBooleanField({ required: false }),
    /** TenantAdmin who wrote this revision. Optional: revisions written
     *  before this field existed carry no author — unattributable for
     *  per-user export/forget (no backfill, see
     *  prompt-template-version.userdata-hook.ts). `personal: "ref"`: a plain
     *  FK into `user` with no content of its own — feeds the GDPR-hook-
     *  coverage boot guard, encrypts nothing. */
    authorId: createTextField({ required: false, personal: "ref" }),
  },
  // (tenantId, promptKey, revision) unique — a revision number exists at most
  // once per prompt per tenant. ES-layer version_conflict is the source of
  // truth on concurrent appends; this index is defensive belt-and-braces.
  indexes: [
    {
      columns: ["tenantId", "promptKey", "revision"],
      unique: true,
      name: "ai_prompt_template_versions_tenant_key_revision_uniq",
    },
  ],
  // blockDelete: a revision may be the tenant's currently active prompt
  // config — hard-deleting it on an Art. 17 erasure request would break
  // resolveActivePrompt / the revert-audit-trail. Without this, a delete
  // request with no tenant-level override falls through to hardDelete
  // (run-forget-cleanup.ts policyToStrategy: null → "delete"). keepFor has
  // no real-world expiry here (no HGB-style deadline) — it's required by
  // RetentionDef's type and otherwise inert: no field below declares an
  // `anonymize` annotation, so the daily retention-cleanup cron skips this
  // entity with "missing_anonymize_fields" regardless of the value.
  retention: { keepFor: "50y", strategy: "blockDelete", reference: "createdAt" },
});
