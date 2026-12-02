// The browser remembers the request it started, so a mail link only pre-fills the code for that
// request: a foreign link with the attacker's own request and code would otherwise sign the
// visitor in to the attacker's account.
const REMEMBERED_REQUEST_KEY = "kumiko:auth:login-code-request-id";

export function rememberLoginCodeRequest(requestId: string): void {
  try {
    window.localStorage.setItem(REMEMBERED_REQUEST_KEY, requestId);
  } catch {
    // Storage blocked: links then never pre-fill, the visitor types the code.
  }
}

export function isRememberedLoginCodeRequest(requestId: string): boolean {
  try {
    return window.localStorage.getItem(REMEMBERED_REQUEST_KEY) === requestId;
  } catch {
    return false;
  }
}
