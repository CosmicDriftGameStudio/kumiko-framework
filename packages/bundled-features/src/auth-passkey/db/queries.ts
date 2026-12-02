import type { TenantDb } from "@cosmicdrift/kumiko-framework/db";
import type { TenantId } from "@cosmicdrift/kumiko-framework/engine";
import { userPasskeyTable } from "../schema/user-passkey.ts";

export type UserPasskeyRow = {
  readonly id: string;
  readonly version: number;
  readonly tenantId: TenantId;
  readonly userId: string;
  readonly credentialId: string;
  readonly publicKey: string;
  readonly signCount: number;
  readonly transports: string;
  readonly backedUp: boolean;
  // Stored form: ciphertext while a PII KMS is active, see decryptStoredPii.
  readonly name: string;
  readonly insertedAt: unknown;
  readonly lastUsedAt: unknown;
};

export async function findOwnPasskeyRow(
  db: TenantDb,
  userId: string,
  id: string,
): Promise<UserPasskeyRow | undefined> {
  return db.global(userPasskeyTable).fetchOne<UserPasskeyRow>({ id, userId });
}

export async function listOwnPasskeyRows(
  db: TenantDb,
  userId: string,
): Promise<readonly UserPasskeyRow[]> {
  return db.global(userPasskeyTable).selectMany<UserPasskeyRow>({ userId });
}

// Credential ids are globally unique and the login names no tenant yet; the table is global.
export async function findPasskeyRowByCredentialId(
  db: TenantDb,
  credentialId: string,
): Promise<UserPasskeyRow | undefined> {
  return db.global(userPasskeyTable).fetchOne<UserPasskeyRow>({ credentialId });
}
