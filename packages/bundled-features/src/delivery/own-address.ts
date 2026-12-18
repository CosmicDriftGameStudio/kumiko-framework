import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import { decryptStoredPii, normalizeEmail } from "../shared/index.ts";
import { userTable } from "../user/index.ts";

// Only ever the given person's own address, read for a check against that same person's data.
export async function readOwnEmail(
  db: Parameters<typeof selectMany>[0],
  userId: string,
  purpose: string,
): Promise<string | undefined> {
  const [row] = await selectMany<{ email: string }>(db, userTable, { id: userId });
  if (row === undefined) return undefined;
  return normalizeEmail(await decryptStoredPii(row.email, "email", purpose));
}
