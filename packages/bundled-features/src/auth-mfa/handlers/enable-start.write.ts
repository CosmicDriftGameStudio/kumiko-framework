import { defineWriteHandler } from "@cosmicdrift/kumiko-framework/engine";
import * as z from "zod";
import { readableAccountLabel } from "../../shared/index.ts";
import { UserQueries } from "../../user/index.ts";
import { newTotpSetup, totpEnrollmentBlocked } from "../handler-steps.ts";

export type EnableStartOptions = {
  readonly setupTokenSecret: string;
  readonly issuer: string;
};

// Stateless setup: no `userMfa` row is created here. The generated secret +
// recovery-code hashes are signed into a short-lived `setupToken` (see
// mfa-setup-token.ts) that `enable-confirm` verifies. An abandoned setup
// (user closes the tab without entering a code) leaves zero trace — no
// cleanup job needed for orphaned "pending MFA" rows.
export function createEnableStartHandler(opts: EnableStartOptions) {
  return defineWriteHandler({
    name: "enable-start",
    returnsSecret: true,
    schema: z.object({
      // Optional client-supplied label for the otpauth:// URI / authenticator-
      // app entry. Omitted by the declarative secretMint screen (mint has no
      // input fields) — derived server-side from the caller's own email below.
      accountLabel: z.string().min(1).max(200).optional(),
    }),
    access: {
      openToAll: {
        reason:
          "each signed-in user may begin MFA enrollment for their own account only; nothing is " +
          "persisted until enable-confirm and the label defaults from the caller's own session",
      },
    },
    description:
      "Begins TOTP enrollment for the signed-in user by generating a secret plus recovery codes and returning them as a short-lived setup token, an otpauth:// URI, the base32 secret for manual entry and the one-time plaintext recovery codes; nothing is persisted until enable-confirm. accountLabel defaults to the caller's own email.",
    // The result carries the TOTP secret, the otpauth:// URI and the plaintext
    // recovery codes — an agent turn would put all three in the LLM transcript.
    agent: { expose: false },
    handler: async (event, ctx) => {
      const blocked = await totpEnrollmentBlocked(ctx.db, event.user);
      if (blocked) return blocked;

      const accountLabel =
        event.payload.accountLabel ||
        readableAccountLabel(await ctx.dispatch.queryAs(event.user, UserQueries.me, {}));
      const { totpSecret, setup } = await newTotpSetup(
        { userId: event.user.id },
        accountLabel,
        opts,
      );
      // The otpauth URI already carries this secret; the reveal screen shows it for manual entry.
      return { isSuccess: true, data: { ...setup, totpSecret } };
    },
  });
}
