import { SYSTEM_ROLE } from "@cosmicdrift/kumiko-framework/engine";
import {
  type AccessRule,
  ENTITY_CONVENTION_CROSS_TENANT_BRAND,
  type EscapeHatchDeclaration,
} from "@cosmicdrift/kumiko-types/handlers";
import type { RegistryManifestView } from "../types.ts";

/** A token never carries the system role, so such a handler is unreachable from the API. */
export function isSystemOnlyHandler(def: { readonly access: AccessRule }): boolean {
  return (
    "roles" in def.access &&
    def.access.roles.length > 0 &&
    def.access.roles.every((role) => role === SYSTEM_ROLE)
  );
}

type TokenReachDef = {
  readonly escapeHatch?: EscapeHatchDeclaration;
  readonly [ENTITY_CONVENTION_CROSS_TENANT_BRAND]?: true;
};

const TENANT_BOUND_BLOCKED_GRANTS = ["crossTenantReads", "unsafeRaw", "globalWrites"] as const;

/** A token session never leaves its tenant: handlers that need an escape hatch the session is
 *  denied (a convention handler with escapeHatch carries the brand instead of the field), or that run
 *  in a system-scope feature, answer 403, so they do not belong in the token API docs. */
export function isTenantBoundBlockedHandler(
  registry: RegistryManifestView,
  qn: string,
  def: TokenReachDef,
): boolean {
  if (def[ENTITY_CONVENTION_CROSS_TENANT_BRAND] === true) return true;
  const grants: readonly string[] = def.escapeHatch?.grants ?? [];
  if (TENANT_BOUND_BLOCKED_GRANTS.some((grant) => grants.includes(grant))) return true;
  const featureName = registry.getHandlerFeature(qn);
  return featureName !== undefined && registry.features.get(featureName)?.systemScope === true;
}
