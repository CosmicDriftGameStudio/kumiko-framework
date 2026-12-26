import type { Registry } from "@cosmicdrift/kumiko-framework/engine";
import { compareByCodepoint } from "@cosmicdrift/kumiko-types/compare-by-codepoint";
import {
  type AgentManifest,
  buildAgentManifest,
  buildToolCatalog,
  restrictCatalog,
  type ToolCatalog,
  type ToolDispatchDescriptor,
} from "../agent-tools/index.ts";
import { isTenantBoundBlockedHandler } from "../shared/index.ts";
import { isMcpExposable, qnsOfTool } from "./policy.ts";

/** Every role named by a handler access rule: the union catalog the name contract is checked against. */
export function allRolesOf(registry: Registry): readonly string[] {
  const roles = new Set<string>();
  const handlers = [
    ...registry.getAllQueryHandlers().values(),
    ...registry.getAllWriteHandlers().values(),
  ];
  for (const handler of handlers) {
    const access: unknown = handler.access;
    if (
      typeof access === "object" &&
      access !== null &&
      "roles" in access &&
      Array.isArray(access.roles)
    ) {
      for (const role of access.roles) if (typeof role === "string") roles.add(role);
    }
  }
  return [...roles].sort(compareByCodepoint);
}

export function buildMcpManifest(
  registry: Registry,
  roles: readonly string[],
  locale: string,
): AgentManifest {
  return buildAgentManifest(registry, { locale, roles });
}

/** Names come from this full catalog; `restrictCatalog` only cuts it. `strictNames` makes a
 *  collision a boot error, because a hash suffix that depends on manifest order would rename a
 *  tool behind a client's back. */
export function buildFullMcpCatalog(registry: Registry, manifest: AgentManifest): ToolCatalog {
  return buildToolCatalog(registry, manifest, {
    mode: "edit",
    strictNames: true,
    includeChangedSince: true,
    excludePii: true,
  });
}

/** A token session is tenant-bound, so a handler it would be refused with 403 is never offered. */
function isReachableForTokens(registry: Registry, descriptor: ToolDispatchDescriptor): boolean {
  return qnsOfTool(descriptor).every((qn) => {
    const query = registry.getAllQueryHandlers().get(qn);
    if (query !== undefined) return !isTenantBoundBlockedHandler(registry, qn, query);
    const write = registry.getAllWriteHandlers().get(qn);
    return write === undefined || !isTenantBoundBlockedHandler(registry, qn, write);
  });
}

export function restrictToMcp(
  registry: Registry,
  full: ToolCatalog,
  allowlist: ReadonlySet<string>,
  extra?: (descriptor: ToolDispatchDescriptor) => boolean,
  generatedTools = true,
): ToolCatalog {
  return restrictCatalog(
    full,
    (_tool, descriptor) =>
      isMcpExposable(descriptor, allowlist, generatedTools) &&
      isReachableForTokens(registry, descriptor) &&
      (extra?.(descriptor) ?? true),
  );
}
