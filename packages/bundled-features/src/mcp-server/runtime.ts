import { type McpRouteDeps, normalizeOrigin } from "@cosmicdrift/kumiko-framework/api";
import type { SessionUser } from "@cosmicdrift/kumiko-framework/engine";
import { createFallbackLogger } from "@cosmicdrift/kumiko-framework/logging";
import { compareByCodepoint } from "@cosmicdrift/kumiko-types/compare-by-codepoint";
import type { ToolCatalog, ToolDispatchDescriptor } from "../agent-tools/index.ts";
import { createTokenAudit } from "../audit/index.ts";
import { allRolesOf, buildFullMcpCatalog, buildMcpManifest, restrictToMcp } from "./catalog.ts";
import {
  DEFAULT_CALL_DEADLINE_MS,
  DEFAULT_MAX_RESULT_BYTES,
  MCP_SERVER_FEATURE_NAME,
} from "./constants.ts";
import type { McpServerOptions } from "./options.ts";
import { collectPiiFieldNames } from "./pii.ts";
import { isInTokenScope } from "./policy.ts";

export const log = createFallbackLogger("mcp-server");

export type McpRuntime = ReturnType<typeof createMcpRuntime>;

export function rolesKey(roles: readonly string[]): string {
  return [...roles].sort(compareByCodepoint).join(",");
}

// Dropped as a whole when full: roles and locales come from the caller.
export function getOrBuildBounded<T>(cache: Map<string, T>, key: string, build: () => T): T {
  const cached = cache.get(key);
  if (cached !== undefined) return cached;
  if (cache.size > 50) cache.clear();
  const built = build();
  cache.set(key, built);
  return built;
}

function createRoleCatalogs(deps: McpRouteDeps, options: McpServerOptions) {
  const { registry } = deps;
  // Query and write QNs never collide (`:query:` vs `:write:`), so one set serves both lists.
  const writeAllowlist = new Set([
    ...(options.writeAllowlist ?? []),
    ...(options.queryAllowlist ?? []),
  ]);
  const restrict = (full: ToolCatalog, inScope?: (tool: ToolDispatchDescriptor) => boolean) =>
    restrictToMcp(registry, full, writeAllowlist, inScope, options.generatedTools);

  // Boot: a name collision throws here, before the first request. The union-of-roles catalog is
  // what the committed snapshot is checked against.
  const unionManifest = buildMcpManifest(registry, allRolesOf(registry), "en");
  if (restrict(buildFullMcpCatalog(registry, unionManifest)).tools.length === 0) {
    log.warn("no handler is exposed over MCP: tokens will see an empty tool list", {
      hint:
        options.generatedTools === false
          ? "generatedTools is off: name a low-risk query in queryAllowlist or a proposal write in writeAllowlist"
          : "give a query a description and keep its risk low, or allowlist a proposal write",
    });
  }

  const fullByRoles = new Map<string, ToolCatalog>();
  const fullCatalogFor = (roles: readonly string[]): ToolCatalog =>
    getOrBuildBounded(fullByRoles, rolesKey(roles), () =>
      buildFullMcpCatalog(registry, buildMcpManifest(registry, roles, "en")),
    );
  // The scope-free view of a role catalog only depends on that catalog, so an unknown-tool loop
  // does not filter the whole catalog again on every call.
  const unscopedByFull = new WeakMap<ToolCatalog, ToolCatalog>();
  const unscopedFor = (full: ToolCatalog): ToolCatalog =>
    unscopedByFull.getOrInsertComputed(full, () => restrict(full));
  const restrictedFor = (user: SessionUser, full: ToolCatalog): ToolCatalog => {
    const allowed = user.pat?.allowedQns ?? [];
    return restrict(full, (descriptor) => isInTokenScope(descriptor, allowed));
  };
  return { fullCatalogFor, unscopedFor, restrictedFor };
}

export function createMcpRuntime(deps: McpRouteDeps, options: McpServerOptions) {
  const { registry } = deps;
  if (deps.redis === undefined) {
    throw new Error(
      `feature "${MCP_SERVER_FEATURE_NAME}" needs Redis (access-log throttling); the app has none`,
    );
  }
  if (deps.db === undefined) {
    throw new Error(`feature "${MCP_SERVER_FEATURE_NAME}" needs a database connection`);
  }
  const { checkTokenRowBudget, recordTokenAccess, recordTokenRejection } = createTokenAudit({
    db: deps.db,
    redis: deps.redis,
    meter: deps.meter,
    ...(deps.configResolver && { config: { resolver: deps.configResolver, registry } }),
  });

  async function reject(
    user: SessionUser,
    reason: "scope" | "feature_disabled" | "budget" | "origin",
    tool?: string,
  ): Promise<void> {
    // recordTokenRejection logs its own failures and never throws.
    await recordTokenRejection({
      tenantId: user.tenantId,
      userId: user.id,
      ...(user.pat !== undefined && { tokenId: user.pat.tokenId }),
      reason,
      ...(tool !== undefined && { tool }),
    });
  }

  return {
    deps,
    checkTokenRowBudget,
    recordTokenAccess,
    reject,
    originAllowlist: new Set(
      (options.originAllowlist ?? []).map((origin) => normalizeOrigin(origin)),
    ),
    callDeadlineMs: options.limits?.callDeadlineMs ?? DEFAULT_CALL_DEADLINE_MS,
    maxResultBytes: options.limits?.maxResultBytes ?? DEFAULT_MAX_RESULT_BYTES,
    pii: collectPiiFieldNames(registry.getAllEntities()),
    ...createRoleCatalogs(deps, options),
  };
}
