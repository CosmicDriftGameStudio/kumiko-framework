import {
  buildSessionRoles,
  createSystemUser,
  defineWriteHandler,
  SYSTEM_ROLE,
} from "@cosmicdrift/kumiko-framework/engine";
import { parseRoles } from "@cosmicdrift/kumiko-framework/utils";
import { MFA_GATE_PURPOSES } from "@cosmicdrift/kumiko-types/handlers";
import * as z from "zod";
import { UserQueries } from "../../user/index.ts";
import { parseAuthUserRow } from "../auth-user-row.ts";
import { noMembership } from "../errors.ts";
import { gateEnforceMfa, type LoginHandlerOptions } from "./login.write.ts";

const SwitchTenantMfaGateSchema = z.object({
  userId: z.string().min(1),
  tenantId: z.string().min(1),
  purpose: z.enum(MFA_GATE_PURPOSES).default("sign-in"),
});

export type SwitchTenantMfaGateData =
  | { readonly kind: "mfa-gate-clear"; readonly roles: readonly string[] }
  | NonNullable<Awaited<ReturnType<typeof gateEnforceMfa>>>;

// Dispatched by POST /auth/switch-tenant and POST /auth/session/renew with the system identity. The handler
// resolves membership and roles itself, so the gate never trusts caller-supplied
// roles; system-only access keeps it out of reach of /api/write callers.
export function createSwitchTenantMfaGateHandler(
  opts: Pick<LoginHandlerOptions, "mfaStatusChecker">,
) {
  return defineWriteHandler<
    "switch-tenant-mfa-gate",
    typeof SwitchTenantMfaGateSchema,
    SwitchTenantMfaGateData
  >({
    name: "switch-tenant-mfa-gate",
    schema: SwitchTenantMfaGateSchema,
    access: { roles: [SYSTEM_ROLE] },
    escapeHatch: {
      reason:
        "reads the MFA enrollment of the switch target tenant, not the caller's current tenant, via the mfaStatusChecker callback (it uses ctx.db.unsafeRawAllTenants() and pins the target tenant via createTenantDb)",
      grants: ["systemIdentity", "unsafeRaw"],
    },
    agent: { expose: false },
    description:
      "Runs the MFA gate of the login for a tenant switch or a session renewal and answers with an MFA challenge, a setup requirement, or clearance.",
    handler: async (event, ctx) => {
      const { userId, tenantId, purpose } = event.payload;
      const active = await ctx.auth.resolveActiveMembership(userId, tenantId);
      if (active.kind === "rejected") return noMembership();
      const userRow = parseAuthUserRow(
        await ctx.dispatch.queryAs(createSystemUser(tenantId), UserQueries.findForAuth, {
          id: userId,
        }),
      );
      const roles = buildSessionRoles(parseRoles(userRow?.roles ?? null), active.membership.roles);
      const mfaGate = await gateEnforceMfa(ctx, opts, userId, tenantId, roles, undefined, purpose);
      return { isSuccess: true, data: mfaGate ?? { kind: "mfa-gate-clear", roles } };
    },
  });
}
