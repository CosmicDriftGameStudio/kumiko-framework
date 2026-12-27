import { expect } from "bun:test";
import { randomBytes } from "node:crypto";
import { SYSTEM_TENANT_ID, type TenantId } from "@cosmicdrift/kumiko-framework/engine";
import { createTestUser } from "@cosmicdrift/kumiko-framework/seeding";
import { createTenantDb } from "@cosmicdrift/kumiko-testing/helpers";
import type { TestStack } from "@cosmicdrift/kumiko-testing/stack";
import { postAnonymously } from "../../__tests__/account-stage.ts";
import { userTable } from "../../user/schema/user.ts";
import { AuthExternalIdentityHandlers } from "../constants.ts";
import { externalIdentityTable } from "../schema/external-identity.ts";

export function systemDbOf(stack: TestStack) {
  return createTenantDb({
    db: stack.db,
    tenantId: SYSTEM_TENANT_ID,
    mode: "system",
    reason: "test reads the global identity and user rows",
  });
}

export const readIdentityRows = (stack: TestStack, where: { readonly userId?: string } = {}) =>
  systemDbOf(stack).global(externalIdentityTable).selectMany<{
    id: string;
    userId: string;
    provider: string;
    appleRefreshToken: string | null;
    linkedWithoutFreshSignIn: boolean;
  }>(where);

export const readUserIds = async (stack: TestStack) =>
  (await systemDbOf(stack).global(userTable).selectMany<{ id: string }>({})).map((row) => row.id);

export const newSecret = () => randomBytes(32).toString("base64url");

export const requestGuest = (stack: TestStack, payload: object = {}) =>
  postAnonymously(stack, "/api/write", {
    type: AuthExternalIdentityHandlers.createGuest,
    payload: { secret: newSecret(), ...payload },
  });

export async function createGuestId(stack: TestStack, secret = newSecret()): Promise<string> {
  const before = new Set(await readUserIds(stack));
  expect((await requestGuest(stack, { secret })).status).toBe(200);
  const [id] = (await readUserIds(stack)).filter((candidate) => !before.has(candidate));
  if (!id) throw new Error("no guest was created");
  return id;
}

export const freshUser = (tenantId: TenantId, id: string) => ({
  ...createTestUser({ id, tenantId, roles: ["User"] }),
  signedInAt: Math.floor(Date.now() / 1000),
});

export async function userIdOf(response: Response): Promise<string> {
  expect(response.status).toBe(200);
  return ((await response.json()) as { user: { id: string } }).user.id;
}
