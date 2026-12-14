import type { AccessRule, SessionUser } from "@cosmicdrift/kumiko-framework/engine";
import {
  AccessDeniedError,
  FeatureDisabledError,
  NotFoundError,
} from "@cosmicdrift/kumiko-framework/errors";
import { createTestUser } from "@cosmicdrift/kumiko-framework/seeding";
import { isAnySignedInGranted } from "@cosmicdrift/kumiko-types/handlers";
import type { TestStack } from "../stack/test-stack.ts";

// Test-only helper: extracts the role list from a role-based AccessRule,
// narrowing the union safely. Throws when the rule is openToAll or missing —
// the tests that call this always expect roles, and a clear error beats a
// cryptic undefined assertion downstream.
export function rolesOf(access: AccessRule | undefined): readonly string[] {
  if (!access) {
    throw new Error("expected role-based access rule, got undefined");
  }
  if (!("roles" in access)) {
    throw new Error("expected role-based access rule, got openToAll");
  }
  return access.roles;
}

const PROBE_ROLE = "access-contract-probe";

type CheckedHandlerCounts = {
  checkedWriteHandlers: number;
  checkedQueryHandlers: number;
  /** Handlers whose feature is switched off for the probe's tenant: they refused with 403 feature_disabled
   *  before the role check ran, so their role rule was not exercised. Mount the feature for the probe's
   *  tenant (effectiveFeatures) to cover it. */
  featureDisabledHandlers: string[];
};

function isRoleRestricted(access: AccessRule | undefined): boolean {
  return (
    access !== undefined &&
    "roles" in access &&
    access.roles.length > 0 &&
    !isAnySignedInGranted(access)
  );
}

type DeniedAnswer = { status: number; code: string };

type DeniedOutcome = { deviation: string } | { featureDisabled: true } | undefined;

async function deniedOutcome(
  res: Response,
  expected: DeniedAnswer = ACCESS_DENIED,
): Promise<DeniedOutcome> {
  const rawBody = await res.json().catch(() => undefined);
  const body = rawBody as { error?: { code?: unknown } | string } | undefined; // @cast-boundary engine-bridge
  const code =
    typeof body?.error === "object" && typeof body.error.code === "string"
      ? body.error.code
      : undefined;
  if (res.status === expected.status && code === expected.code) return undefined;
  // A switched-off feature is a correct refusal too, but it answers before the role check.
  if (
    expected === ACCESS_DENIED &&
    res.status === FEATURE_DISABLED.status &&
    code === FEATURE_DISABLED.code
  ) {
    return { featureDisabled: true };
  }
  return { deviation: `HTTP ${res.status} ${code ?? "ok"}` };
}

const accessDeniedError = new AccessDeniedError();
const ACCESS_DENIED_CODE = accessDeniedError.code;
const ACCESS_DENIED: DeniedAnswer = {
  status: accessDeniedError.httpStatus,
  code: ACCESS_DENIED_CODE,
};
const featureDisabledError = new FeatureDisabledError("probe", "probe");
const FEATURE_DISABLED: DeniedAnswer = {
  status: featureDisabledError.httpStatus,
  code: featureDisabledError.code,
};
const unknownHandlerError = new NotFoundError("handler");
// The HTTP entry answers a dispatchOnly handler like an unknown one, before any role check.
const DISPATCH_ONLY_UNREACHABLE: DeniedAnswer = {
  status: unknownHandlerError.httpStatus,
  code: unknownHandlerError.code,
};

/**
 * Contract test: every role-restricted write/query handler in the stack rejects
 * a signed-in caller who holds none of its roles with 403 access_denied, over
 * real HTTP. Roles are checked centrally before payload parsing (pre-handler
 * gates / dispatch-query), so an empty payload is enough. A dispatchOnly handler
 * must answer 404 not_found instead, proving HTTP cannot reach it at all. A handler of a feature that is
 * switched off for the probe's tenant answers 403 feature_disabled before the role check; that counts as
 * denied but is only listed in `featureDisabledHandlers`: it is not counted as checked and does not
 * count towards `minimumHandlerCount`, because its role rule never ran. openToAll and
 * anySignedIn handlers and handlers without access are skipped. Throws once with all deviations;
 * `minimumHandlerCount` guards against an empty registry walk passing silently.
 */
export async function expectRoleRestrictedHandlersDenyForeignRole(
  stack: Pick<TestStack, "registry" | "http">,
  options: { minimumHandlerCount?: number; probeUser?: SessionUser } = {},
): Promise<CheckedHandlerCounts> {
  const probe = options.probeUser ?? createTestUser({ roles: [PROBE_ROLE] });
  const minimumHandlerCount = options.minimumHandlerCount ?? 1;
  const deviations: string[] = [];
  let checkedWriteHandlers = 0;
  let checkedQueryHandlers = 0;
  const featureDisabledHandlers: string[] = [];
  // A handler whose feature is off never reached its role check, so it must not count as checked.
  const recordOutcome = (
    outcome: DeniedOutcome,
    label: string,
    handlerName: string,
    countChecked: () => void,
  ): void => {
    if (outcome && "featureDisabled" in outcome) {
      featureDisabledHandlers.push(handlerName);
      return;
    }
    countChecked();
    if (outcome) deviations.push(`${label}: ${outcome.deviation}`);
  };

  for (const [handlerName, handler] of stack.registry.getAllWriteHandlers()) {
    if (!isRoleRestricted(handler.access)) continue;
    const outcome = await deniedOutcome(
      await stack.http.write(handlerName, {}, probe),
      handler.dispatchOnly ? DISPATCH_ONLY_UNREACHABLE : ACCESS_DENIED,
    );
    recordOutcome(outcome, `write ${handlerName}`, handlerName, () => checkedWriteHandlers++);
  }
  for (const [handlerName, handler] of stack.registry.getAllQueryHandlers()) {
    if (!isRoleRestricted(handler.access)) continue;
    const outcome = await deniedOutcome(
      await stack.http.query(handlerName, {}, probe),
      handler.dispatchOnly ? DISPATCH_ONLY_UNREACHABLE : ACCESS_DENIED,
    );
    recordOutcome(outcome, `query ${handlerName}`, handlerName, () => checkedQueryHandlers++);
  }

  const checked = checkedWriteHandlers + checkedQueryHandlers;
  if (checked < minimumHandlerCount) {
    throw new Error(
      `expected at least ${minimumHandlerCount} role-restricted handlers, checked ${checked}`,
    );
  }
  if (deviations.length > 0) {
    throw new Error(
      `${deviations.length} role-restricted handler(s) did not answer 403 ${ACCESS_DENIED_CODE} (dispatchOnly: 404 ${unknownHandlerError.code}):\n${deviations.join("\n")}`,
    );
  }
  return { checkedWriteHandlers, checkedQueryHandlers, featureDisabledHandlers };
}
