// WHATWG URL host-parsing always serializes IPv6 into the canonical
// compressed lowercase form (RFC 5952) regardless of the input shape —
// uncompressed groups, embedded IPv4-dotted notation, mixed case all collapse
// to one string. isBlockedV6 below only has to handle that one shape, so any
// caller-supplied IPv6 literal is normalized through `new URL()` first.
export function canonicalIPv6(ip: string): string {
  try {
    return new URL(`http://[${ip}]/`).hostname.replace(/^\[/, "").replace(/\]$/, "");
  } catch {
    return ip; // unparsable — falls through to the (fail-closed) checks below
  }
}

export const HEX_GROUP_RE = /^[0-9a-f]{1,4}$/;

// Expands a canonicalized (RFC 5952) IPv6 literal into its 8 explicit
// 16-bit groups. Compression ("::") swallows a variable number of the
// trailing zero groups an embedded IPv4 address produces — e.g.
// `64:ff9b::0.0.0.1` canonicalizes to `64:ff9b::1` (one group, not two) —
// so matching by regex on the compressed string misses those forms.
// Expanding first lets every embedded-v4 check below match by fixed group
// *position* regardless of how much of the address compressed away.
// Returns null for anything that isn't well-formed hex-group IPv6 (e.g. a
// zone id), which isBlockedV6 treats as fail-closed.
export function expandGroups(ip: string): number[] | null {
  const parts = ip.split("::");
  if (parts.length > 2) return null;
  const toGroups = (segment: string | undefined) => (segment ? segment.split(":") : []);
  const head = toGroups(parts[0]);
  if (parts.length === 1) {
    if (head.length !== 8 || !head.every((g) => HEX_GROUP_RE.test(g))) return null;
    return head.map((g) => Number.parseInt(g, 16));
  }
  const tail = toGroups(parts[1]);
  const missing = 8 - head.length - tail.length;
  if (missing < 0 || ![...head, ...tail].every((g) => HEX_GROUP_RE.test(g))) return null;
  return [...head, ...Array(missing).fill("0"), ...tail].map((g) => Number.parseInt(g, 16));
}

// Decodes the two 16-bit groups at `at`/`at+1` back into dotted-decimal, for
// the v4 range rules.
export function decodeEmbeddedV4(groups: readonly number[], at: number): string {
  const hi = groups[at] ?? 0;
  const lo = groups[at + 1] ?? 0;
  return `${hi >>> 8}.${hi & 0xff}.${lo >>> 8}.${lo & 0xff}`;
}
