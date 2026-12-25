import {
  type FeatureDefinition,
  type OwnershipMap,
  qn,
  toKebab,
} from "@cosmicdrift/kumiko-framework/engine";
import type { AppContextResolver } from "./app-context.ts";
import { ADMIN_ROLES, DEFAULT_CALLER_ROLES } from "./constants.ts";
import { AI_AGENT_EDIT_FEATURE_NAME } from "./edit/feature-name.ts";
import type { AgentSlashCommand } from "./slash-command-types.ts";
import type { ToolCallNotesResolver } from "./tool-call-notes.ts";
import { kebabNormalizedQn } from "./written-records.ts";

export const CAP_NAME = "ai-agent.tokens";
export const DEFAULT_MONTHLY_TOKEN_LIMIT = 1_000_000;

// A user owns their own rules, but tenant-wide rules govern them too and
// must be visible (read-only) — hence the OR instead of a plain from().
//
// Both columns are qualified with ctx.tableName: an unqualified name inside
// a subquery binds to the innermost table first, which would silently turn
// this predicate into a tautology that grants every row (enforced at boot since
// framework 0.245.0).
const ownerOrTenantRule: OwnershipMap[string] = {
  kind: "where",
  where: (user, ctx) => ({
    sqlText: `("${ctx.tableName}"."owner_user_id" = $${ctx.paramStart} OR "${ctx.tableName}"."scope" = 'tenant')`,
    params: [user.id],
  }),
};

// Owner-only for every role, TenantAdmin and SystemAdmin included: a title is
// derived from the owner's own prompt, so no "all" entry. Qualified column for
// the same reason as above.
const ownerOnlyRule: OwnershipMap[string] = {
  kind: "where",
  where: (user, ctx) => ({
    sqlText: `"${ctx.tableName}"."owner_id" = $${ctx.paramStart}`,
    params: [user.id],
  }),
};

// A role without an entry gets EMPTY (deny) from buildOwnershipClause, so every caller role needs
// one; the admin roles see all rules, the others only their own and the tenant-wide ones.
export function buildPermissionRowAccess(
  callerRoles: readonly string[],
  adminRoles: readonly string[] = ADMIN_ROLES,
): OwnershipMap {
  const map: Record<string, OwnershipMap[string]> = {};
  for (const role of callerRoles) {
    map[role] = adminRoles.includes(role) ? "all" : ownerOrTenantRule;
  }
  return map;
}

export function buildConversationRowAccess(callerRoles: readonly string[]): OwnershipMap {
  const map: Record<string, OwnershipMap[string]> = {};
  for (const role of callerRoles) map[role] = ownerOnlyRule;
  return map;
}

export const PERMISSION_ROW_ACCESS: OwnershipMap = buildPermissionRowAccess(DEFAULT_CALLER_ROLES);
export const CONVERSATION_ROW_ACCESS: OwnershipMap =
  buildConversationRowAccess(DEFAULT_CALLER_ROLES);

export type AiAgentFeatureOptions = {
  /** Makes "edit" a persistable value for the `mode` config. Off by default —
   *  even with this on, `approve-always` (auto-dispatch without a per-call
   *  proposal) additionally requires the `ai-agent-edit` add-on feature to be
   *  mounted; see buildApproveAlwaysHandler. */
  readonly editEnabled?: boolean;
  /** App-side opt-out for individual handlers; deliberately never read back
   *  from the manifest, which travels to the provider as prompt payload. */
  readonly denyQns?: readonly string[];
  /** Extra usage-only counter (cap-counter, calendar month, never enforced) that gets the full
   *  token count of every provider response of an agent turn, cache tokens included.
   *  Independent of the agent's own `ai-agent.tokens` cap. */
  readonly tokenMeterCapName?: string;
  /** Roles besides User/TenantAdmin/SystemAdmin that may use the panel, turns, their own
   *  permissions, conversations and speech. Admin surfaces: `additionalAdminRoles`.
   *  `createAiAgentAttachmentsFeature` takes the same list for attachments. */
  readonly additionalCallerRoles?: readonly string[];
  /** Roles that may use voice input only: `ai-agent:write:transcribe` and
   *  `ai-agent:query:transcribe-policy`. Not the panel, turns, conversations, speech or live
   *  dictation. Roles in `additionalCallerRoles` need no entry here. */
  readonly additionalTranscribeRoles?: readonly string[];
  /** Roles besides TenantAdmin/SystemAdmin that see the tenant-wide permission rules and the
   *  turn and tool-call audit lists, and may set tenant-scoped rules and the agent config.
   *  Added to the caller roles automatically. `createAiAgentAttachmentsFeature` takes its roles
   *  separately, so list an admin-only role there too if it should attach files. */
  readonly additionalAdminRoles?: readonly string[];
  /** Tenant settings (market, language, ...) the model gets as given facts on every turn, so it
   *  stops asking for them. Runs per turn with the caller's tenant-scoped ctx and user; a throw or
   *  an invalid return (non-primitive values, too many keys, too long strings) is logged and the
   *  turn runs without it. Persisted on the prompt turn (encrypted under the author's key) and
   *  replayed from there, so return only values the caller may read; the turn audit list shows it
   *  to the admin roles. */
  readonly resolveAppContext?: AppContextResolver;
  /** Per proposed call, the app declares what the step does beyond the app (`consequence`: public,
   *  costs, irreversible, with the text the user reads) and what it costs (`cost`). A call with a
   *  consequence gets its own confirmation card, is never auto-approved and allows no `always`
   *  rule; every other write joins the one plan card. Empty `consequence.kinds` keeps the own card
   *  without a badge. `title` replaces the handler title on this call's card. `consequence.text`,
   *  `confirmLabel`, `title` and `unit` are i18n keys or literals. A throw or an invalid return
   *  (text over 300 chars, label over 60, title over 80, unit over 32, negative or non-finite
   *  amount) is logged and the proposal goes out without notes. */
  readonly resolveToolCallNotes?: ToolCallNotesResolver;
  /** For entities without a `name`/`title`/`label` field: per `"<feature>:<entity>"`, the ordered
   *  fields whose non-empty values are joined with a space to name a record the confirmation card
   *  references (e.g. `{ "vehicle:vehicle": ["make", "model", "year"] }`). Without an entry, or
   *  when all listed fields are empty, `name`/`title`/`label` is used; labels are capped at 120
   *  characters. */
  readonly referenceLabelFields?: Readonly<Record<string, readonly string[]>>;
  /** Commands the panel offers when the input starts with "/". Each one runs a `navigate` or
   *  `open_form` action without a model call, and a caller sees it only while the agent could run
   *  that action for them (same role, mode, deny and permission checks as the agent's tools). */
  readonly slashCommands?: readonly AgentSlashCommand[];
};

// `editEnabled` and the `ai-agent-edit` add-on must be mounted together: with
// editEnabled alone, `set-permission` can still write an `always` rule that
// `isAutoApprovedCall` (agent-loop.ts) later auto-dispatches, bypassing the
// add-on's `approve-always` gate entirely; with the add-on alone, `mode` can
// never reach "edit" so its rules could never fire (silent no-op).
export function validateEditAddonCoupling(
  features: readonly FeatureDefinition[],
  editEnabled: boolean,
): void {
  const addonMounted = features.some((feature) => feature.name === AI_AGENT_EDIT_FEATURE_NAME);
  if (editEnabled && !addonMounted) {
    throw new Error(
      `[ai-agent] editEnabled is true but the "${AI_AGENT_EDIT_FEATURE_NAME}" add-on feature is ` +
        `not mounted — mount createAiAgentEditFeature() alongside ai-agent, or pass ` +
        "editEnabled: false to keep edit mode unreachable.",
    );
  }
  if (!editEnabled && addonMounted) {
    throw new Error(
      `[ai-agent] the "${AI_AGENT_EDIT_FEATURE_NAME}" add-on feature is mounted but editEnabled ` +
        'is not true, so `mode` can never reach "edit" and the add-on\'s rules could never fire — ' +
        "pass editEnabled: true to createAiAgentFeature(), or unmount the add-on.",
    );
  }
}

export function writeHandlersByQn(
  features: readonly FeatureDefinition[],
): ReadonlyMap<string, FeatureDefinition["writeHandlers"][string]> {
  const byQn = new Map<string, FeatureDefinition["writeHandlers"][string]>();
  for (const feature of features) {
    for (const [name, def] of Object.entries(feature.writeHandlers)) {
      byQn.set(qn(toKebab(feature.name), "write", toKebab(name)), def);
    }
  }
  return byQn;
}

// `denyQns` is matched by exact string against the registry, so a typo or a
// QN from an unmounted feature would silently leave the handler callable.
// Known QNs use the registry's kebab form; a camelCase handler key is registered
// kebab-cased, so a camelCase entry would pass a raw-key check yet never match the catalog.
export function validateDenyQns(
  features: readonly FeatureDefinition[],
  denyQns: readonly string[],
): void {
  const known = new Set<string>(writeHandlersByQn(features).keys());
  for (const feature of features) {
    for (const name of Object.keys(feature.queryHandlers)) {
      known.add(qn(toKebab(feature.name), "query", toKebab(name)));
    }
  }
  const unknown = denyQns
    .filter((denied) => !known.has(denied))
    .map((denied) => {
      const normalized = kebabNormalizedQn(denied);
      return known.has(normalized) ? `${denied} (did you mean ${normalized}?)` : denied;
    });
  if (unknown.length > 0) {
    throw new Error(
      `[ai-agent] denyQns lists handlers no mounted feature registers: ${unknown.join(", ")} — ` +
        "fix the qualified name or remove the entry; an unknown entry would silently keep the handler callable.",
    );
  }
}
