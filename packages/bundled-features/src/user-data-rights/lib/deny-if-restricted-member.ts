import type { HandlerContext } from "@cosmicdrift/kumiko-framework/engine";
import {
  UnprocessableError,
  type WriteFailure,
  writeFailure,
} from "@cosmicdrift/kumiko-framework/errors";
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

  return writeFailure(
    new UnprocessableError(RESTRICTED_MEMBER, {
      i18nKey: "userDataRights.members.errors.restrictedMember",
    }),
  );
}
