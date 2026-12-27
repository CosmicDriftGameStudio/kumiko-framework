import { randomUUID } from "node:crypto";
import {
  createSystemUser,
  type HandlerContext,
  SYSTEM_TENANT_ID,
  type WriteResult,
} from "@cosmicdrift/kumiko-framework/engine";
import { InternalError } from "@cosmicdrift/kumiko-framework/errors";
import * as z from "zod";
import { parseAuthUserRow } from "../auth-email-password/index.ts";
import { TenantHandlers } from "../tenant/index.ts";
import { UserHandlers, UserQueries } from "../user/index.ts";
import type { NewAccountDetails, ResolvedExternalIdentityOptions } from "./options.ts";

// ".invalid" never resolves: no mail can reach it and it cannot collide with a real address.
const SYNTHETIC_EMAIL_DOMAIN = "accounts.invalid";

const createdUserSchema = z.object({ id: z.string() });

export type NewAccount = { readonly userId: string; readonly email: string };

// The token's e-mail is deliberately unused: accounts are never matched or addressed by it.
export async function createAccount(
  ctx: HandlerContext,
  options: ResolvedExternalIdentityOptions,
  input: NewAccountDetails<unknown> & { readonly passwordHash?: string },
): Promise<WriteResult<NewAccount>> {
  const { passwordHash, ...details } = input;
  const displayName =
    (await options.newAccount?.displayName?.(ctx, details)) ??
    (details.provider === "guest" ? "Guest" : "New user");
  const system = createSystemUser(options.newAccountTenantId);
  const email = `${randomUUID()}@${SYNTHETIC_EMAIL_DOMAIN}`;
  const created = await ctx.dispatch.writeAs(system, UserHandlers.create, {
    email,
    displayName,
    ...(passwordHash !== undefined && { passwordHash }),
  });
  if (!created.isSuccess) return created;
  const parsed = createdUserSchema.safeParse(created.data);
  if (!parsed.success) throw new InternalError({ message: "user:create returned no id" });
  const userId = parsed.data.id;
  const member = await ctx.dispatch.writeAs(system, TenantHandlers.addMember, {
    userId,
    tenantId: options.newAccountTenantId,
    roles: [...options.newAccountRoles],
  });
  if (!member.isSuccess) return member;

  // Nobody can ever confirm the synthetic address, and nobody else can register it.
  const operator = createSystemUser(SYSTEM_TENANT_ID);
  const row = parseAuthUserRow(
    await ctx.dispatch.queryAs(operator, UserQueries.findForAuth, { id: userId }),
  );
  if (row?.version === undefined) {
    throw new InternalError({ message: "new user has no readable version" });
  }
  const verified = await ctx.dispatch.writeAs(operator, UserHandlers.update, {
    id: userId,
    version: row.version,
    changes: { emailVerified: true },
  });
  if (!verified.isSuccess) return verified;
  const refused = await options.newAccount?.onCreated?.(ctx, { ...details, userId });
  if (refused) return refused;
  return { isSuccess: true, data: { userId, email } };
}
