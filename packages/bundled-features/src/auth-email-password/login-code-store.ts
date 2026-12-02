import { createEmailLoginCodeStore, createGuardedCodeVerifier } from "../shared/index.ts";

export {
  LOGIN_CODE_ATTACK_FAILURES,
  LOGIN_CODE_ATTACK_WINDOW_SECONDS,
  LOGIN_CODE_ATTEMPTS_UNDER_ATTACK,
} from "../shared/index.ts";

export const loginCodeStore = createEmailLoginCodeStore({ purpose: "login-code" });

export const verifyLoginCode = createGuardedCodeVerifier(
  loginCodeStore,
  "kumiko:auth:login-code:failures:",
);
