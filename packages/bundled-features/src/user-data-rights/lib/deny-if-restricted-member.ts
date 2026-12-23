import type { HandlerContext } from "@cosmicdrift/kumiko-framework/engine";
import type { WriteFailure } from "@cosmicdrift/kumiko-framework/errors";
import { unprocessable } from "../../shared/index.ts";
import { USER_STATUS, userTable } from "../../user/index.ts";

export const RESTRICTED_MEMBER = "restricted_member" as const;

// Cancelling a deletion sets the user back to Active, which would silently lift an Art. 18
// restriction; so deletion is refused while the restriction stands.
export async function denyIfRestrictedMember(
  ctx: HandlerContext,
  targetUserId: string,
): Promise<WriteFailure | undefined> {
  const row = await ctx.db.global(userTable).fetchOne<{ status: string }>({ id: targetUserId });
  if (row?.["status"] !== USER_STATUS.Restricted) return undefined;

  return unprocessable(RESTRICTED_MEMBER, "userDataRights.members.errors.restrictedMember");
}
