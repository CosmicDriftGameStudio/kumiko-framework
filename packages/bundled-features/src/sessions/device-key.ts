import { decryptStoredPii } from "../shared/index.ts";

/** Sign-ins with the same user agent from the same address count as one device. Null when the
 *  row carries too little to tell devices apart, so it stays on its own. */
export async function deviceKeyOf(
  row: { readonly userAgent: string | null; readonly ip: string | null },
  reason: string,
): Promise<string | null> {
  if (!row.userAgent || !row.ip) return null;
  const [userAgent, ip] = await Promise.all([
    decryptStoredPii(row.userAgent, "userAgent", reason),
    decryptStoredPii(row.ip, "ip", reason),
  ]);
  return JSON.stringify([userAgent, ip]);
}
