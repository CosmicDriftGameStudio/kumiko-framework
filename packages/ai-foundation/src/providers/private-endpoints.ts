// Operator allowlist of exact private-network origins for AI providers, read from the env at
// request time. Names are not resolved: an allowed name trusts the operator's DNS.
//
// Server-only, like provider-credentials.ts; kept out of providers/index.ts.

import { BlockList, isIP } from "node:net";

export const ALLOWED_PRIVATE_ENDPOINTS_ENV = "KUMIKO_AI_ALLOWED_PRIVATE_ENDPOINTS";

// Lists what may be allowed instead of what is blocked, so link-local (cloud metadata), unspecified
// and multicast literals are refused.
const ALLOWABLE_ADDRESSES = new BlockList();
ALLOWABLE_ADDRESSES.addSubnet("10.0.0.0", 8, "ipv4");
ALLOWABLE_ADDRESSES.addSubnet("172.16.0.0", 12, "ipv4");
ALLOWABLE_ADDRESSES.addSubnet("192.168.0.0", 16, "ipv4");
ALLOWABLE_ADDRESSES.addSubnet("100.64.0.0", 10, "ipv4");
ALLOWABLE_ADDRESSES.addSubnet("127.0.0.0", 8, "ipv4");
ALLOWABLE_ADDRESSES.addAddress("::1", "ipv6");
ALLOWABLE_ADDRESSES.addSubnet("fc00::", 7, "ipv6");

// Cloud metadata services that sit inside the ranges above (AWS over IPv6, Alibaba Cloud).
const METADATA_ADDRESSES = new BlockList();
METADATA_ADDRESSES.addAddress("fd00:ec2::254", "ipv6");
METADATA_ADDRESSES.addAddress("100.100.100.200", "ipv4");

function isAllowableAddress(address: string, family: "ipv4" | "ipv6"): boolean {
  return ALLOWABLE_ADDRESSES.check(address, family) && !METADATA_ADDRESSES.check(address, family);
}

// Scheme, host (name, IPv4 or bracketed IPv6) and a mandatory port; one trailing slash is fine.
const ORIGIN_FORM = /^https?:\/\/(?:\[[0-9a-fA-F:.]+\]|[^\s/?#@\\*:[\]]+):\d{1,5}\/?$/i;

export type AllowedPrivateEndpoints = {
  readonly origins: readonly string[];
  /** 1-based positions among the non-empty entries. */
  readonly invalidPositions: readonly number[];
};

function allowedOriginOf(entry: string): string | undefined {
  if (!ORIGIN_FORM.test(entry)) return undefined;
  try {
    const url = new URL(entry);
    if (url.port === "0") return undefined;
    const host = url.hostname.replace(/^\[/, "").replace(/\]$/, "");
    const family = isIP(host);
    if (family !== 0 && !isAllowableAddress(host, family === 4 ? "ipv4" : "ipv6")) {
      return undefined;
    }
    return url.origin;
  } catch {
    return undefined;
  }
}

export function parseAllowedPrivateEndpoints(raw: string | undefined): AllowedPrivateEndpoints {
  const origins: string[] = [];
  const invalidPositions: number[] = [];
  const entries = (raw ?? "")
    .split(",")
    .map((entry) => entry.trim())
    .filter((entry) => entry !== "");
  entries.forEach((entry, index) => {
    const origin = allowedOriginOf(entry);
    if (origin === undefined) invalidPositions.push(index + 1);
    else origins.push(origin);
  });
  return { origins, invalidPositions };
}

/** The allowed origin the target belongs to (`ws:`/`wss:` count as `http:`/`https:`), if any. */
export function allowedPrivateOriginOf(target: string): string | undefined {
  const origin = new URL(target.replace(/^ws(s?):/i, "http$1:")).origin;
  return parseAllowedPrivateEndpoints(process.env[ALLOWED_PRIVATE_ENDPOINTS_ENV]).origins.find(
    (allowed) => allowed === origin,
  );
}
