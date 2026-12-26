import { fetchOne } from "@cosmicdrift/kumiko-framework/db";
import { defineQueryHandler } from "@cosmicdrift/kumiko-framework/engine";
import * as z from "zod";
import { userMfaTable } from "../schema/user-mfa.ts";
import { userMfaEmailEntity, userMfaEmailTable } from "../schema/user-mfa-email.ts";

// "Is MFA enabled for me, and which factor" — the one thing a settings screen
// needs before it can decide whether to show the enrollment flow or the
// disable/regenerate actions. No client-side signal (session/JWT) carries this
// today, so without this query every app builds its own row-existence check via
// a side channel. Plain fetchOne — no need for the entity's decrypting
// executor.detail() (see db/queries.ts's findUserMfaRow), existence is all
// the caller wants.
export const mfaStatusQuery = defineQueryHandler({
  name: "user-mfa:status",
  schema: z.object({}),
  // The type only names the authenticator entity; without this the screens stay
  // stale after the e-mail factor is switched on or off.
  liveEntities: [userMfaEmailEntity.name],
  outputSchema: z.object({
    enabled: z.boolean(),
    method: z.enum(["totp", "email"]).nullable(),
  }),
  access: {
    openToAll: {
      reason:
        "each signed-in user reads only their own MFA status; the query filters " +
        "the factor tables by the caller's own id",
    },
  },
  description:
    "Reports whether the calling user has two-factor authentication enrolled and with which factor (authenticator app or e-mail code); use it before offering either the enrollment flow or the disable and recovery-code actions.",
  handler: async (query, ctx) => {
    const totp = await fetchOne<{ id: string }>(ctx.db, userMfaTable, {
      userId: query.user.id,
    });
    if (totp !== undefined) return { enabled: true, method: "totp" as const };
    const email = await fetchOne<{ id: string }>(ctx.db, userMfaEmailTable, {
      userId: query.user.id,
    });
    return email === undefined
      ? { enabled: false, method: null }
      : { enabled: true, method: "email" as const };
  },
});
