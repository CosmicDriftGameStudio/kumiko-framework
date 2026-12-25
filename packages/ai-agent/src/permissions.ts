import type {
  ToolCatalog,
  ToolDispatchDescriptor,
} from "@cosmicdrift/kumiko-bundled-features/agent-tools";
import { selectMany, type TenantDb } from "@cosmicdrift/kumiko-framework/db";
import type { Registry } from "@cosmicdrift/kumiko-framework/engine";
import {
  PERMISSION_DECISIONS,
  PERMISSION_SCOPES,
  type PermissionDecision,
  type PermissionScope,
} from "./constants.ts";
import {
  type AiAgentPermissionRow,
  aiAgentPermissionTableFromRegistry,
} from "./permission-entity.ts";

export type { PermissionDecision, PermissionScope };
export { PERMISSION_DECISIONS, PERMISSION_SCOPES };

export type PermissionRule = {
  readonly handlerQn: string;
  readonly scope: PermissionScope;
  readonly decision: PermissionDecision;
};

/** The strictest matching rule decides (never > ask > always), a tenant rule on a tie, so a user can narrow
 *  a tenant `always` for themselves but never widen a tenant rule; no match means the default `ask`. */
export function resolveDecidingRule(
  rules: readonly PermissionRule[],
  handlerQn: string,
): PermissionRule | undefined {
  const matching = rules.filter((rule) => rule.handlerQn === handlerQn);
  return (
    matching.find((rule) => rule.decision === "never") ??
    matching.find((rule) => rule.decision === "ask") ??
    matching.find((rule) => rule.scope === "tenant") ??
    matching.find((rule) => rule.scope === "user")
  );
}

export function resolvePermission(
  rules: readonly PermissionRule[],
  handlerQn: string,
): PermissionDecision {
  return resolveDecidingRule(rules, handlerQn)?.decision ?? "ask";
}

function toPermissionRule(row: AiAgentPermissionRow): PermissionRule {
  return { handlerQn: row.handlerQn, scope: row.scope, decision: row.decision };
}

type PermissionReadCtx = { readonly db: TenantDb; readonly registry: Registry };

/**
 * Loads every rule that could apply to `userId`: every tenant-scoped rule,
 * plus this user's own user-scoped rules. Two selects instead of one
 * unfiltered read — `selectMany`'s WhereObject can't express OR, and
 * loading the whole table and filtering in JS would leak other users'
 * rules across the wire before the filter ever runs.
 */
export async function loadPermissionRules(
  ctx: PermissionReadCtx,
  userId: string,
): Promise<readonly PermissionRule[]> {
  const table = aiAgentPermissionTableFromRegistry(ctx.registry);
  const [tenantRows, userRows] = await Promise.all([
    selectMany<AiAgentPermissionRow>(ctx.db, table, { scope: "tenant" }),
    selectMany<AiAgentPermissionRow>(ctx.db, table, { scope: "user", ownerUserId: userId }),
  ]);
  return [...tenantRows, ...userRows].map(toPermissionRule);
}

/**
 * Drops every `server`-kind tool whose handler resolves to `"never"` from
 * BOTH `tools` and `dispatchTable` — an entry left in `dispatchTable` alone
 * would still be dispatchable by name even though the model can no longer
 * see it. Client tools (`ask_user`, `navigate`, `open_form`) and the plain
 * `search`/`findBy` lookups are never filtered here: a permission rule only
 * ever targets a real query/write handler, never the clarify/navigation
 * escape hatches the loop depends on.
 */
export function filterCatalogByPermissions(
  catalog: ToolCatalog,
  decide: (handlerQn: string) => PermissionDecision,
): ToolCatalog {
  const dispatchTable = new Map<string, ToolDispatchDescriptor>();
  for (const [name, descriptor] of catalog.dispatchTable) {
    if (descriptor.kind === "server" && decide(descriptor.qn) === "never") continue;
    dispatchTable.set(name, descriptor);
  }
  const tools = catalog.tools.filter((tool) => dispatchTable.has(tool.name));
  return { tools, dispatchTable };
}
