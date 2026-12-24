import { expect, test } from "bun:test";
import type { SessionUser } from "@cosmicdrift/kumiko-framework/engine";
import { seedRowViaEventStore, userOfNewTenant } from "@cosmicdrift/kumiko-testing/helpers";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { base32Encode } from "../base32.ts";
import { signMfaSetupToken } from "../mfa-setup-token.ts";
import { encodeRecoveryCodes, userMfaTable } from "../schema/user-mfa.ts";
import { generateTotpSecret } from "../totp.ts";
import { AuthMfaHandlers } from "../web/constants.ts";
import { challengeFor, guestOf, MFA_OPTIONS, mfaStackForSuite } from "./mfa-stage.ts";

const { stack } = mfaStackForSuite({ context: { redis: undefined } });

const setupTokenFor = (owner: { userId: string; tenantId?: SessionUser["tenantId"] }) =>
  signMfaSetupToken(
    {
      ...owner,
      totpSecretBase32: base32Encode(generateTotpSecret()),
      recoveryCodeHashes: [],
    },
    5,
    MFA_OPTIONS.setupTokenSecret,
  ).token;

const asUser = (user: SessionUser) => user;

// Redis holds the attempt cap and the burned codes and tokens: without it an observed code
// could be replayed and codes guessed without limit, so every handler has to refuse.
test.each<[string, (user: SessionUser) => SessionUser, (user: SessionUser) => object]>([
  [AuthMfaHandlers.verify, guestOf, (user) => ({ challengeToken: challengeFor(user) })],
  [
    AuthMfaHandlers.enableConfirmPreauth,
    guestOf,
    ({ id: userId, tenantId }) => ({ setupToken: setupTokenFor({ userId, tenantId }) }),
  ],
  [
    AuthMfaHandlers.enableConfirm,
    asUser,
    ({ id: userId }) => ({ setupToken: setupTokenFor({ userId }) }),
  ],
])("%s fails closed without redis", async (handler, callerFor, tokenFor) => {
  const user = userOfNewTenant();
  await expectClosed(handler, { ...tokenFor(user), code: "123456" }, callerFor(user));
});

test.each([AuthMfaHandlers.disable, AuthMfaHandlers.regenerateRecovery])(
  "%s fails closed without redis for an enrolled user",
  async (handler) => {
    const user = userOfNewTenant();
    await seedRowViaEventStore(stack.db, userMfaTable, {
      userId: user.id,
      tenantId: user.tenantId,
      totpSecret: base32Encode(generateTotpSecret()),
      recoveryCodes: encodeRecoveryCodes([]),
      enabledAt: Temporal.Now.instant(),
      lastUsedAt: null,
    });
    await expectClosed(handler, { code: "123456" }, user);
  },
);

async function expectClosed(handler: string, payload: object, caller: SessionUser) {
  const refusal = await stack.http.writeErr(handler, payload, caller);
  expect(refusal.httpStatus).toBeGreaterThanOrEqual(500);
  expect(refusal.code).toBe("internal_error");
  expect(refusal.message).toContain("requires ctx.services.redis");
}
