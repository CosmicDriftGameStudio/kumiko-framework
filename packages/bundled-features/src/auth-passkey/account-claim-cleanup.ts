import type { AccountClaimCleanup } from "../auth-foundation/index.ts";
import { removePasskeysOfUser } from "./system-passkeys.ts";

// Deletes the user's passkeys when a code login claims the account: they then belong to
// whoever registered the unconfirmed address.
export const passkeyAccountClaimCleanup: AccountClaimCleanup = {
  removeFactorsOfUser: (runner, userId) =>
    removePasskeysOfUser(
      runner,
      userId,
      "an e-mail ownership claim removes the user's global passkey rows",
      "e-mail ownership claim",
    ),
};
