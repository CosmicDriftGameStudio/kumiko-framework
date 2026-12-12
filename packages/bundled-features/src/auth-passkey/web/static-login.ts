// Passkey sign-in for static sites (plain Astro scripts). Like auth-email-password's static-login
// it may import only pure modules: no renderer, React or barrels with import-time side effects.

import type { StaticAuthResult } from "../../auth-email-password/web/index.ts";
import {
  isPasskeySupported,
  type SignInWithPasskeyOptions,
  signInWithPasskeyCore,
} from "./passkey-signin-core.ts";

export { isPasskeySupported };

export type StaticPasskeyResult = StaticAuthResult | { readonly kind: "cancelled" };

export async function signInWithPasskey(
  options: SignInWithPasskeyOptions = {},
): Promise<StaticPasskeyResult> {
  const result = await signInWithPasskeyCore(options);
  if (result.kind === "cancelled") return result;
  if (result.kind === "success") {
    const { landingPath } = result.data;
    return landingPath === undefined ? { kind: "success" } : { kind: "success", landingPath };
  }
  const { reason, retryAfterSeconds } = result.error;
  return {
    kind: "failure",
    reason,
    ...(retryAfterSeconds !== undefined && { retryAfterSeconds }),
  };
}
