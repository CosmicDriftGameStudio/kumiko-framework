// Pure scope helpers + types — client-marked so the web screen (web/) may import
// parseGrant without pulling the feature's server runtime barrel.
//
// App-declared scopes — two axes, like GitHub fine-grained PATs: WHICH API
// (the domain, keyed here) × the permission LEVEL (read vs read+write). Each
// domain declares its read-QN globs and (optionally) its write-QN globs. A
// domain may span features (e.g. a "miete" domain granting ledger + folders).
export type PatScopeDef = {
  readonly label: string;
  // Plain-language line shown under the scope in the create form; read-only scopes get a default.
  readonly description?: string;
  // One sentence per level for the summary of the create screen; without it the level label stands there.
  readonly summary?: { readonly read: string; readonly write?: string };
  readonly read: readonly string[];
  // Omit for a read-only domain — the UI then offers only "no access" / "read".
  readonly write?: readonly string[];
  // Exact webhook event QNs (no globs): a subscriber must know exactly what it gets. Every entry
  // needs a public contract (r.defineWebhookEvent or an entity event); the boot check enforces it.
  readonly events?: readonly string[];
};

export type PatScopeConfig = Readonly<Record<string, PatScopeDef>>;

export type PatLevel = "read" | "write";

// A granted scope is the string "<domain>:<level>" (e.g. "credit:write"). The
// domain key never contains a colon, so split on the LAST one.
export function parseGrant(grant: string): { domain: string; level: string } | null {
  const idx = grant.lastIndexOf(":");
  if (idx <= 0) return null;
  return { domain: grant.slice(0, idx), level: grant.slice(idx + 1) };
}

// Own-property lookup: a grant like "constructor:read" must not resolve to Object.prototype members.
function scopeDefOf(config: PatScopeConfig, domain: string): PatScopeDef | undefined {
  return Object.hasOwn(config, domain) ? config[domain] : undefined;
}

// Union of the webhook events of every granted domain; read level already suffices to subscribe.
export function expandScopeEvents(config: PatScopeConfig, granted: readonly string[]): string[] {
  const out = new Set<string>();
  for (const grant of granted) {
    const parsed = parseGrant(grant);
    if (!parsed) continue;
    for (const qn of scopeDefOf(config, parsed.domain)?.events ?? []) out.add(qn);
  }
  return [...out];
}

// Expand granted "<domain>:<level>" entries into the union of QN globs: read
// always grants the read QNs; write additionally grants the write QNs. Unknown
// domains contribute nothing (fail-closed — a scope dropped from config after a
// token was minted silently loses that capability).
export function expandScopes(config: PatScopeConfig, granted: readonly string[]): string[] {
  const out = new Set<string>();
  for (const grant of granted) {
    const parsed = parseGrant(grant);
    if (!parsed) continue;
    const def = scopeDefOf(config, parsed.domain);
    if (!def) continue;
    for (const q of def.read) out.add(q);
    if (parsed.level === "write") for (const q of def.write ?? []) out.add(q);
  }
  return [...out];
}

// True when the grant names a domain of the catalog at a level that domain offers.
export function isGrantInCatalog(config: PatScopeConfig, grant: string): boolean {
  const parsed = parseGrant(grant);
  if (!parsed) return false;
  const def = scopeDefOf(config, parsed.domain);
  if (!def) return false;
  return parsed.level === "read" || (parsed.level === "write" && def.write !== undefined);
}
