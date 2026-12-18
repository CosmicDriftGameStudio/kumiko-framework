import { createHash } from "node:crypto";

const COLLAPSE_KEY_LENGTH = 32;

// The same occasion of the same tenant always gets the same key, and the key says nothing about the occasion
// to Apple or Google. The tenant is part of it: a device receives pushes of every tenant of the person,
// and two tenants may use the same subjectKey.
export function pushCollapseKeyOf(tenantId: string, subjectKey: string): string {
  return createHash("sha256")
    .update(`${tenantId}|${subjectKey}`)
    .digest("hex")
    .slice(0, COLLAPSE_KEY_LENGTH);
}

export function pushTokenHashOf(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}
