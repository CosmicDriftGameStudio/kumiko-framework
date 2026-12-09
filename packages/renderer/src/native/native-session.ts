export type NativeAppUser = {
  readonly id: string;
  readonly roles: readonly string[];
  /** Shown on the account row; the server may leave both out. */
  readonly displayName?: string;
  readonly email?: string;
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
