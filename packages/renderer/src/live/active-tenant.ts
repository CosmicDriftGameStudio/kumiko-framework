// Tenant of the signed-in page, named on every request that carries the session cookie.
//
// The cookie is shared by all tabs of a browser, so a tab that was opened in one tenant keeps
// writing with whatever tenant another tab switched to since. The server refuses a request whose
// X-Tenant disagrees with the cookie (400 tenant_mismatch), which turns that silent write into a
// visible failure.

// Kept in sync with TENANT_HEADER_NAME in api-constants.ts by hand: this package must remain
// server-dep-free (runs in browsers and React Native).
export const TENANT_HEADER_NAME = "X-Tenant";

let activeTenantId: string | undefined;

// SessionProvider sets it from the loaded session and clears it on sign-out.
export function setActiveTenantId(tenantId: string | null): void {
  activeTenantId = tenantId === null || tenantId === "" ? undefined : tenantId;
}

export function readActiveTenantId(): string | undefined {
  return activeTenantId;
}

export function activeTenantHeader(): Record<string, string> {
  return activeTenantId === undefined ? {} : { [TENANT_HEADER_NAME]: activeTenantId };
}
