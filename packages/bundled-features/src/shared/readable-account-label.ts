const FALLBACK_ACCOUNT_LABEL = "account";

// Credential-enrollment UIs (authenticator app, passkey picker) show this label, so an internal user id must never leak into it.
export function readableAccountLabel(me: unknown): string {
  if (typeof me !== "object" || me === null) return FALLBACK_ACCOUNT_LABEL;
  for (const field of ["email", "displayName"]) {
    const value: unknown = Reflect.get(me, field);
    if (typeof value === "string" && value.length > 0) return value;
  }
  return FALLBACK_ACCOUNT_LABEL;
}
