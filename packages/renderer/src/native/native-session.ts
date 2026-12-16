import { isRecord } from "../headless/is-record.ts";

export type NativeAppUser = {
  readonly id: string;
  readonly roles: readonly string[];
  /** Shown on the account row; the server may leave both out. */
  readonly displayName?: string;
  readonly email?: string;
  /** The tenant the session works in; an outbox entry is only ever sent there. Older servers leave it out. */
  readonly tenantId?: string;
};

export type NativeSession = { readonly token: string; readonly user: NativeAppUser };

function nonEmptyString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() !== "" ? value.trim() : undefined;
}

/** The optional display fields of a server user object, left out when absent or blank. */
export function identityOf(
  user: Record<string, unknown>,
): Pick<NativeAppUser, "displayName" | "email"> {
  const displayName = nonEmptyString(user["displayName"]);
  const email = nonEmptyString(user["email"]);
  return {
    ...(displayName !== undefined && { displayName }),
    ...(email !== undefined && { email }),
  };
}

/** What a device keeps beside the token to renew the session without a password: the server's session id, the current secret and the last known user. */
export type DeviceSession = {
  readonly sessionId: string;
  readonly deviceSecret: string;
  readonly user: NativeAppUser;
  /** End of the server session (ISO time); renewal never extends it. */
  readonly expiresAt: string;
};

function isStringArray(value: unknown): value is readonly string[] {
  return Array.isArray(value) && value.every((entry) => typeof entry === "string");
}

/** The user of a server answer (`{ id, roles, displayName?, email? }`), undefined when the shape is off. */
export function appUserOf(value: unknown): NativeAppUser | undefined {
  if (!isRecord(value)) return undefined;
  const id = value["id"];
  const roles = value["roles"];
  if (typeof id !== "string" || !isStringArray(roles)) return undefined;
  const tenantId = nonEmptyString(value["tenantId"]);
  return { id, roles, ...identityOf(value), ...(tenantId !== undefined && { tenantId }) };
}
