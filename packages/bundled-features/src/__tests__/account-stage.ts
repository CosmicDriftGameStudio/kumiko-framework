import {
  type SessionUser,
  SYSTEM_TENANT_ID,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import type { TestStack } from "@cosmicdrift/kumiko-testing/stack";
import { hashPassword } from "../shared/index.ts";
import { seedTenant, seedTenantMembership } from "../tenant/seeding.ts";
import { type SeedUserOptions, seedUser } from "../user/seeding.ts";

export const PASSWORD = "correct-horse-battery-2026"; // gitleaks:allow fake login password for the seeded test user
const passwordHash = hashPassword(PASSWORD);

export type Account = SessionUser & { readonly email: string };

export type AccountOptions = Partial<Omit<SeedUserOptions, "roles">> & {
  /** Roles of the membership in each of `tenants`. */
  readonly roles?: readonly string[];
  readonly globalRoles?: readonly string[];
  readonly tenants?: readonly TenantId[];
};

let accounts = 0;
let callers = 0;

/** A tenant with a row of its own; most tests need only the id of `userOfNewTenant`. */
export async function storedTenant(
  stack: TestStack,
  name = "Stored tenant",
  key?: string,
): Promise<TenantId> {
  const id: TenantId = crypto.randomUUID();
  await seedTenant(stack.db, { id, key: key ?? `tenant-${id}`, name });
  return id;
}

/**
 * A verified account that can sign in with PASSWORD, in a tenant of its own unless `tenants` are
 * given. Its session is in the first of them, without any in the system tenant.
 */
export async function storedAccount(
  stack: TestStack,
  options: AccountOptions = {},
): Promise<Account> {
  accounts += 1;
  const { roles = ["User"], globalRoles = [], tenants = [crypto.randomUUID()], ...user } = options;
  const { email = `member-${accounts}@example.com`, displayName = "Max Member" } = user;
  const { id } = await seedUser(stack.db, {
    passwordHash: await passwordHash,
    emailVerified: true,
    ...user,
    email,
    displayName,
    roles: globalRoles,
  });
  for (const tenantId of tenants) {
    await seedTenantMembership(stack.db, { userId: id, tenantId, roles });
  }
  const [tenantId = SYSTEM_TENANT_ID] = tenants;
  return { id, tenantId, roles: [...roles], email };
}

/** A call without a session, from an address of its own: sign-in attempts are limited per address. */
export async function postAnonymously(
  stack: TestStack,
  path: string,
  payload: unknown,
): Promise<Response> {
  callers += 1;
  const headers = { "content-type": "application/json" };
  const request = { method: "POST", headers, body: JSON.stringify(payload) };
  return stack.app.request(path, request, `10.9.${callers >> 8}.${callers % 256}`);
}
