export type LoginResponse = {
  readonly token: string;
  readonly user: {
    readonly id: string;
    readonly tenantId: string;
    readonly roles: readonly string[];
  };
  // Present only when the server's auth.postAuthLanding resolver returned a
  // valid path — see auth-routes.ts. Screens prefer this over loggedInHref.
  readonly landingPath?: string;
};

export function toLoginResponse(
  token: string,
  user: LoginResponse["user"],
  landingPath: unknown,
): LoginResponse {
  return typeof landingPath === "string" ? { token, user, landingPath } : { token, user };
}
