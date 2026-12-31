// #region entry
import type { TenantId } from "@cosmicdrift/kumiko-framework/engine";
import { type RunBootstrapOptions, runBootstrap } from "@cosmicdrift/kumiko-server-runtime";

const ACME = "8c0e1a52-4b7e-4c1d-9a35-0f6a1d2e3b4c" as TenantId;

// Pass the same features, kmsSlots and auth block as the API process.
export const bootstrapAcme = (
  app: Omit<RunBootstrapOptions, "tenants" | "systemAdmins" | "seed">,
) =>
  runBootstrap({
    ...app,
    // #region plan
    tenants: [
      {
        id: ACME,
        key: "acme",
        name: "Acme GmbH",
        invites: [{ email: "office@acme.example", role: "TenantAdmin" }],
      },
    ],
    systemAdmins: [{ email: "ops@example.com", tenantId: ACME, role: "TenantAdmin" }],
    // #endregion plan
  });
// #endregion entry
