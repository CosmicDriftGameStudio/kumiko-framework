import { propertyOf } from "@cosmicdrift/kumiko-types/type-guards";

const FALLBACK_ACCOUNT_LABEL = "account";

// Credential-enrollment UIs (authenticator app, passkey picker) show this label, so an internal user id must never leak into it.
export function readableAccountLabel(me: unknown): string {
  for (const field of ["email", "displayName"]) {
    const value = propertyOf(me, field);
    if (typeof value === "string" && value.length > 0) return value;
  }
  return FALLBACK_ACCOUNT_LABEL;
}
