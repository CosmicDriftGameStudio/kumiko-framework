// Names the account behind a signup link before it is confirmed, so someone who opened another
// person's link notices. Never consumes the token.

import { access, defineQueryHandler } from "@cosmicdrift/kumiko-framework/engine";
import * as z from "zod";
import { maskEmailAddress } from "../login-link-mask.ts";
import { getEmailForSignupToken } from "../signup-token-store.ts";

export type SignupLinkInfoData = { readonly maskedEmail?: string };

export const signupLinkInfoQuery = defineQueryHandler({
  name: "signup-link-info",
  schema: z.object({ token: z.string().min(1).max(512) }),
  // Reached only through POST /api/auth/signup-link-info, which dispatches it as SYSTEM.
  access: { roles: access.system },
  agent: { expose: false },
  description:
    "System-only, read-only description of a signup link (the public route is POST /api/auth/signup-link-info): the masked address of a live link, without consuming it; a used, expired or unknown link answers with an empty object.",
  handler: async (query, ctx): Promise<SignupLinkInfoData> => {
    if (!ctx.services.redis) return {};
    const email = await getEmailForSignupToken(ctx.services.redis, query.payload.token);
    const maskedEmail = email === null ? null : maskEmailAddress(email);
    return maskedEmail === null ? {} : { maskedEmail };
  },
});
