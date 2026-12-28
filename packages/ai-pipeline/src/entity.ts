// ai-step-policy-revision — tenant-scoped, append-only. Every draft/activate/
// rollback appends a NEW immutable row; "the active policy" is the highest
// revision with status "active" (never just the highest revision — a draft
// can outrank the active row while it waits to be activated). Mirrors
// prompt-store's revision stream (see that package's entity.ts) with one
// addition prompt-store has no equivalent of: the draft/active gate, because
// a prompt edit goes live immediately and a policy edit must not.
//
// No `authorId`/`userOwned`: the event stream already records who wrote each
// revision, and with no personal field at all this entity is out of scope
// for the GDPR-hook-coverage boot guard.
//
// No softDelete: revisions are immutable history. A bad activation is undone
// by rollback (append a copy of an older revision), never by deleting a row.

import {
  createBooleanField,
  createEntity,
  createJsonbField,
  createNumberField,
  createSelectField,
  createTextField,
  createTimestampField,
} from "@cosmicdrift/kumiko-framework/engine";
import type { SelectOptionTone } from "@cosmicdrift/kumiko-framework/ui-types";

export const POLICY_REVISION_STATUSES = ["draft", "active"] as const;
export type PolicyRevisionStatus = (typeof POLICY_REVISION_STATUSES)[number];

// These free texts stay plaintext in the event stream, so they are bounded and the forms say no personal data.
export const POLICY_NOTE_MAX_CHARS = 500;
export const GOLDEN_DESCRIPTION_MAX_CHARS = 200;
export const TRIAL_PROMPT_OVERRIDE_MAX_CHARS = 100_000;

export const aiStepPolicyRevisionEntity = createEntity({
  name: "ai-step-policy-revision",
  table: "ai_step_policy_revisions",
  fields: {
    /** Stable per-instance step identifier, e.g. "invoice:extract". Tenant-scoped. */
    stepKey: createTextField({
      required: true,
      sortable: true,
      personal: false,
      reason: "technical_reference",
    }),
    /** Monotonic per (tenantId, stepKey), starting at 1. Never reused. */
    revision: createNumberField({ required: true, sortable: true, integer: true }),
    status: createSelectField({ options: POLICY_REVISION_STATUSES, required: true }),
    enabled: createBooleanField({ required: true }),
    /** Validated against the step's declared paramsSchema before every write. */
    params: createJsonbField(),
    /** e.g. "activated from revision 2", "rollback to revision 1". */
    note: createTextField({
      required: false,
      maxLength: POLICY_NOTE_MAX_CHARS,
      personal: false,
      reason: "is_business_data",
    }),
  },
  // (tenantId, stepKey, revision) unique — same defensive belt-and-braces as
  // prompt-store; the ES layer's version_conflict is the real source of truth
  // on concurrent appends.
  indexes: [
    {
      columns: ["tenantId", "stepKey", "revision"],
      unique: true,
      name: "ai_step_policy_revisions_tenant_step_revision_uniq",
    },
  ],
});

// ai-golden — tenant-scoped, curated input/expected-output fixture for one
// pipeline step. Dry-run (feature.ts) runs a step against a golden's input
// and diffs the result against its expectedOutput.
//
// input/expectedOutput are hand-authored, so they can hold a person's data. They are tenant
// personal data, encrypted under the tenant key (crypto-shredded when the tenant is destroyed);
// the queries decrypt. No retention.
export const GOLDEN_ENTITY_NAME = "ai-golden";

export const aiGoldenEntity = createEntity({
  name: "ai-golden",
  table: "ai_goldens",
  description:
    "A stored example of one AI step: an input and the output the step is expected to produce.",
  fields: {
    stepKey: createTextField({
      required: true,
      sortable: true,
      personal: false,
      reason: "technical_reference",
    }),
    input: createJsonbField({ personal: "tenant" }),
    expectedOutput: createJsonbField({ personal: "tenant" }),
    description: createTextField({
      required: false,
      maxLength: GOLDEN_DESCRIPTION_MAX_CHARS,
      personal: false,
      reason: "is_business_data",
    }),
  },
});

// ai-trial-run — one saved dry-run ("AI trial run"): which step ran against which golden with what
// variant/model, what came out and how it compared to the expected output. Input, outputs and the
// example label are copies of the golden's (or app record's) content, kept so the result stays
// readable after the source is edited or deleted. They are tenant personal data, encrypted under
// the tenant key (crypto-shredded when the tenant is destroyed). Whole run streams are pruned 30 days
// after their newest event.
export const TRIAL_RUN_VARIANTS = ["live", "custom"] as const;
export type TrialRunVariant = (typeof TRIAL_RUN_VARIANTS)[number];
export const TRIAL_RUN_VERDICTS = ["match", "differs", "readonly"] as const;
export type TrialRunVerdict = (typeof TRIAL_RUN_VERDICTS)[number];
export const TRIAL_RUN_VERDICT_TONES = {
  match: "ok",
  differs: "warn",
  readonly: "neutral",
} as const satisfies Record<TrialRunVerdict, SelectOptionTone>;

const trialRunText = (
  options: { multiline?: boolean; required?: boolean; maxLength?: number } = {},
) => createTextField({ personal: false, reason: "technical_reference", ...options });

export const aiTrialRunEntity = createEntity({
  name: "ai-trial-run",
  table: "ai_trial_runs",
  description:
    "One saved dry-run of an AI step against a golden or an app record, with its result and verdict.",
  fields: {
    ranAt: createTimestampField({ required: true, sortable: true }),
    stepKey: trialRunText({ required: true }),
    goldenId: trialRunText(),
    /** The app record a run used instead of a golden (AiStepSpec.trialInput). */
    recordId: trialRunText(),
    /**
     * The golden's description or the app record's label at run time, so the list reads without a
     * lookup. A record label can name a person ("Request from Jane Doe").
     */
    exampleLabel: createTextField({
      maxLength: GOLDEN_DESCRIPTION_MAX_CHARS,
      personal: "tenant",
      find: "none",
    }),
    variant: createSelectField({ options: TRIAL_RUN_VARIANTS, required: true }),
    promptOverride: createTextField({
      multiline: true,
      maxLength: TRIAL_PROMPT_OVERRIDE_MAX_CHARS,
      personal: false,
      reason: "is_business_data",
    }),
    connectionId: trialRunText(),
    model: trialRunText(),
    input: createJsonbField({ personal: "tenant" }),
    output: createJsonbField({ personal: "tenant" }),
    expectedOutput: createJsonbField({ personal: "tenant" }),
    /** "readonly": the step declares no exact output (exactOutput), so the result is shown but not compared. */
    verdict: createSelectField({
      options: TRIAL_RUN_VERDICTS,
      required: true,
      optionTones: TRIAL_RUN_VERDICT_TONES,
    }),
    tokens: createNumberField({ integer: true }),
    costUsd: createNumberField(),
  },
  // A record run copies an app record's content and label, and an erasure in the app does not reach this copy.
  // Stream pruning, not row retention: hardDelete would leave the created event's ciphertext in the stream.
  streamRetention: { keepFor: "30d" },
});
