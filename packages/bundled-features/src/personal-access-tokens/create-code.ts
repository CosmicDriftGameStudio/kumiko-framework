import { createEmailLoginCodeStore, createGuardedCodeVerifier } from "../shared/index.ts";

// Own purpose: a code mailed for a passkey or a login must not unlock minting a token. Subject = user id.
export const patCreateCodeStore = createEmailLoginCodeStore({ purpose: "pat-create" });

export const verifyPatCreateCode = createGuardedCodeVerifier(
  patCreateCodeStore,
  "kumiko:pat:create:failures:",
);
