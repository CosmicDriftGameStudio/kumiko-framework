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
let activeTenantName: string | undefined;

// SessionProvider sets it from the loaded session. It stays while an ended session keeps the app
// and its unsaved input on the screen, and is cleared on sign-out.
export function setActiveTenant(tenantId: string | null, name?: string): void {
  activeTenantId = tenantId === null || tenantId === "" ? undefined : tenantId;
  activeTenantName = activeTenantId === undefined || name?.trim() === "" ? undefined : name;
}

// For messages to the person; undefined when the server sent no name. Never fall back to the id.
export function readActiveTenantName(): string | undefined {
  return activeTenantName;
}

export function readActiveTenantId(): string | undefined {
  return activeTenantId;
}

// The CSRF cookie lives and dies with the session cookie. Without one the request is anonymous: a
// tenant named there could answer tenant_mismatch and hide the 401 that tells the page to sign in.
export function activeTenantHeader(csrfToken: string | undefined): Record<string, string> {
  return activeTenantId === undefined || csrfToken === undefined
    ? {}
    : { [TENANT_HEADER_NAME]: activeTenantId };
}
