// Separate from fake-provider-net.ts: importing that module patches globalThis.fetch. Real public
// names, because egress resolves DNS before the fixture answers (the dns.lookup stub does not reach it).
export const RATE_LIMITED_HOST = "api.groq.com";
export const RATE_LIMITED_BRIEFLY_HOST = "api.together.xyz";
