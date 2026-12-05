import type { Session } from "./session.ts";

export type LoginOutcome =
  | { readonly kind: "signed-in"; readonly session: Session }
  | { readonly kind: "mfa-required" }
  | { readonly kind: "wrong-credentials" }
  | { readonly kind: "no-membership" }
  | { readonly kind: "account-locked" }
  | { readonly kind: "rate-limited" }
  | { readonly kind: "unexpected" };

type LoginFailureKind = "wrong-credentials" | "no-membership" | "account-locked" | "rate-limited";

const LOGIN_FAILURE_BY_STATUS: Readonly<Record<number, LoginFailureKind>> = {
  401: "wrong-credentials",
  403: "no-membership",
  423: "account-locked",
  429: "rate-limited",
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isStringArray(value: unknown): value is readonly string[] {
  return Array.isArray(value) && value.every((entry) => typeof entry === "string");
}

/** POST /api/auth/login answers `{ isSuccess, token, user: { id, roles } }`. */
export function interpretLoginReply(status: number, body: unknown): LoginOutcome {
  const failure = LOGIN_FAILURE_BY_STATUS[status];
  if (failure !== undefined) return { kind: failure };
  if (status < 200 || status >= 300 || !isRecord(body) || body["isSuccess"] !== true) {
    return { kind: "unexpected" };
  }
  if (body["mfaRequired"] === true || body["mfaSetupRequired"] === true) {
    return { kind: "mfa-required" };
  }
  const token = body["token"];
  const user = body["user"];
  if (typeof token !== "string" || token === "" || !isRecord(user)) return { kind: "unexpected" };
  const id = user["id"];
  const roles = user["roles"];
  if (typeof id !== "string" || !isStringArray(roles)) return { kind: "unexpected" };
  return { kind: "signed-in", session: { token, user: { id, roles } } };
}

export function loginMessage(outcome: Exclude<LoginOutcome, { kind: "signed-in" }>): string {
  switch (outcome.kind) {
    case "wrong-credentials":
      return "E-Mail oder Passwort stimmt nicht.";
    case "no-membership":
      return "Dieses Konto hat keinen Zugang zu dieser App.";
    case "account-locked":
      return "Das Konto ist gesperrt. Versuche es später noch einmal.";
    case "rate-limited":
      return "Zu viele Versuche. Warte kurz und versuche es noch einmal.";
    case "mfa-required":
      return "Dieses Konto braucht einen zweiten Faktor (MFA). Die Hülle kann den noch nicht abfragen.";
    case "unexpected":
      return "Die Anmeldung hat nicht geklappt. Prüfe, ob der Server läuft.";
  }
}
