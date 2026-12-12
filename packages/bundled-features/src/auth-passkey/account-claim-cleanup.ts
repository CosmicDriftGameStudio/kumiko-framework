import { SYSTEM_TENANT_ID } from "@cosmicdrift/kumiko-framework/engine";
import { createTenantDb } from "@cosmicdrift/kumiko-framework/internal/row-level-security";
import type { AccountClaimCleanup } from "../auth-foundation/index.ts";
import { removePasskeysOfUser } from "./system-passkeys.ts";

// Deletes the user's passkeys when a code login claims the account: they then belong to
// whoever registered the unconfirmed address.
export const passkeyAccountClaimCleanup: AccountClaimCleanup = {
  removeFactorsOfUser: (runner, userId) =>
    removePasskeysOfUser(
      createTenantDb({
        db: runner,
        tenantId: SYSTEM_TENANT_ID,
        mode: "system",
        reason: "an e-mail ownership claim removes the user's global passkey rows",
      }),
      userId,
      "e-mail ownership claim",
    ),
};
