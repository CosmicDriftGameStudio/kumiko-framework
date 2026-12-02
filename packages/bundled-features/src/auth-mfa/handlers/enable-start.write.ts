import { defineWriteHandler } from "@cosmicdrift/kumiko-framework/engine";
import * as z from "zod";
import { UserQueries } from "../../user/index.ts";
import { base32Encode } from "../base32.ts";
import { findUserMfaEmailRow, findUserMfaRow } from "../db/queries.ts";
import { mfaAlreadyEnabled, mfaOtherFactorActive } from "../errors.ts";
import { signMfaSetupToken } from "../mfa-setup-token.ts";
import { buildOtpauthUri } from "../otpauth-uri.ts";
import { generateRecoveryCodes, hashRecoveryCodes } from "../recovery-codes.ts";
import { generateTotpSecret } from "../totp.ts";
import { MFA_SETUP_TOKEN_TTL_MINUTES } from "../web/constants.ts";

export type EnableStartOptions = {
  readonly setupTokenSecret: string;
  readonly issuer: string;
};

const FALLBACK_ACCOUNT_LABEL = "account";

// The authenticator app shows this label, so an internal user id must never leak into it.
function readableAccountLabel(me: unknown): string {
  if (typeof me !== "object" || me === null) return FALLBACK_ACCOUNT_LABEL;
  for (const field of ["email", "displayName"]) {
    const value: unknown = Reflect.get(me, field);
    if (typeof value === "string" && value.length > 0) return value;
  }
  return FALLBACK_ACCOUNT_LABEL;
}

// Stateless setup: no `userMfa` row is created here. The generated secret +
// recovery-code hashes are signed into a short-lived `setupToken` (see
// mfa-setup-token.ts) that `enable-confirm` verifies. An abandoned setup
// (user closes the tab without entering a code) leaves zero trace — no
// cleanup job needed for orphaned "pending MFA" rows.
export function createEnableStartHandler(opts: EnableStartOptions) {
  return defineWriteHandler({
    name: "enable-start",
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
      const existing = await findUserMfaRow(ctx.db, event.user);
      if (existing) return mfaAlreadyEnabled();
      if (await findUserMfaEmailRow(ctx.db, event.user)) {
        return mfaOtherFactorActive();
      }

      let accountLabel = event.payload.accountLabel;
      if (!accountLabel) {
        // The declarative secretMint screen has no client component left to
        // read the session email off — derive the otpauth label server-side.
        accountLabel = readableAccountLabel(
          await ctx.dispatch.queryAs(event.user, UserQueries.me, {}),
        );
      }

      const secret = generateTotpSecret();
      const recoveryCodes = generateRecoveryCodes();
      const recoveryCodeHashes = await hashRecoveryCodes(recoveryCodes);

      const { token: setupToken } = signMfaSetupToken(
        {
          userId: event.user.id,
          totpSecretBase32: base32Encode(secret),
          recoveryCodeHashes,
        },
        MFA_SETUP_TOKEN_TTL_MINUTES,
        opts.setupTokenSecret,
      );

      return {
        isSuccess: true,
        data: {
          setupToken,
          otpauthUri: buildOtpauthUri({ issuer: opts.issuer, accountLabel, secret }),
          // The otpauth URI already carries this secret in its query string —
          // surfaced separately for the reveal screen's manual-entry display.
          totpSecret: base32Encode(secret),
          // Plaintext — this is the one and only time these are shown.
          recoveryCodes,
        },
      };
    },
  });
}
