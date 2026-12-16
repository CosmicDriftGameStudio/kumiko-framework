// WHATWG URL host-parsing always serializes IPv6 into the canonical
// compressed lowercase form (RFC 5952) regardless of the input shape —
// uncompressed groups, embedded IPv4-dotted notation, mixed case all collapse
// to one string. Callers then only handle that one shape.
// Unparsable input comes back unchanged; the caller decides how to treat it.
export function canonicalIPv6(ip: string): string {
  try {
    return new URL(`http://[${ip}]/`).hostname.replace(/^\[/, "").replace(/\]$/, "");
  } catch {
    return ip;
  }
}

export const HEX_GROUP_RE = /^[0-9a-f]{1,4}$/;

// Expands a canonicalized (RFC 5952) IPv6 literal into its 8 explicit
// 16-bit groups. Compression ("::") swallows a variable number of the
// trailing zero groups an embedded IPv4 address produces — e.g.
// `64:ff9b::0.0.0.1` canonicalizes to `64:ff9b::1` (one group, not two) —
// so matching by regex on the compressed string misses those forms; fixed
// group positions do not depend on how much compressed away.
// Returns null for anything that isn't well-formed hex-group IPv6 (e.g. a
// zone id).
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

// Decodes the two 16-bit groups at `at`/`at+1` back into dotted-decimal.
export function decodeEmbeddedV4(groups: readonly number[], at: number): string {
  const hi = groups[at] ?? 0;
  const lo = groups[at + 1] ?? 0;
  return `${hi >>> 8}.${hi & 0xff}.${lo >>> 8}.${lo & 0xff}`;
}
