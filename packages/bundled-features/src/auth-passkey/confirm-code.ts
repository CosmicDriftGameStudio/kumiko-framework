import { createEmailLoginCodeStore, createGuardedCodeVerifier } from "../shared/index.ts";

// Confirms adding a passkey for an account that has neither a password nor a second factor to
// re-verify with: the code proves the mailbox. Subject = the user id, so a code only fits its owner.
export const passkeyConfirmCodeStore = createEmailLoginCodeStore({ purpose: "passkey-add" });

export const verifyPasskeyConfirmCode = createGuardedCodeVerifier(
  passkeyConfirmCodeStore,
  "kumiko:auth:passkey-add:failures:",
);
