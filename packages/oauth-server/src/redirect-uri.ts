export const CLAUDE_REDIRECT_URIS: readonly string[] = [
  "https://claude.ai/api/mcp/auth_callback",
  "http://localhost/callback",
  "http://127.0.0.1/callback",
];

const LOOPBACK_HOSTS: ReadonlySet<string> = new Set(["localhost", "127.0.0.1"]);

function parseUrl(value: string): URL | null {
  try {
    return new URL(value);
  } catch {
    return null;
  }
}

function isLoopbackUrl(url: URL): boolean {
  return (
    url.protocol === "http:" &&
    LOOPBACK_HOSTS.has(url.hostname) &&
    url.search === "" &&
    url.hash === "" &&
    url.username === "" &&
    url.password === ""
  );
}

// A loopback client picks its port per run (Claude Code registers http://localhost/callback and
// returns with a port), so only the port is ignored there; everything else compares exactly.
function comparisonKey(redirectUri: string): string {
  const url = parseUrl(redirectUri);
  if (url === null || !isLoopbackUrl(url)) return redirectUri;
  return `${url.protocol}//${url.hostname}${url.pathname}`;
}

export function isRegisteredRedirectUri(
  redirectUri: string,
  registered: readonly string[],
): boolean {
  const key = comparisonKey(redirectUri);
  return registered.some((entry) => comparisonKey(entry) === key);
}

// `host` as `URL.host` returns it, so a port may follow.
export function isLoopbackHost(host: string): boolean {
  return LOOPBACK_HOSTS.has(host.split(":")[0] ?? "");
}

export function redirectHostOf(redirectUri: string): string {
  return parseUrl(redirectUri)?.host ?? "";
}
