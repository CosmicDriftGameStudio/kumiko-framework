import { defineWriteHandler } from "@cosmicdrift/kumiko-framework/engine";
import { generateAuthenticationOptions } from "@simplewebauthn/server";
import * as z from "zod";
import { newLoginChallengeId, storeLoginChallenge } from "../challenge-store.ts";
import type { AuthPasskeyFeatureOptions } from "../config.ts";
import { passkeyRedisMissing } from "./redis-required.ts";

export function createLoginOptionsHandler(config: AuthPasskeyFeatureOptions) {
  return defineWriteHandler({
    name: "login-options",
    schema: z.object({}),
    access: { roles: ["anonymous"] },
    rateLimit: { per: "ip+handler", limit: 30, windowSeconds: 60 },
    description:
      "Starts a passkey sign-in before anyone is identified: returns WebAuthn request options for a discoverable credential with user verification required, plus a challengeId whose challenge works once within five minutes.",
    agent: { expose: false },
    handler: async (_event, ctx) => {
      if (!ctx.services.redis) return passkeyRedisMissing("login-options");

      const options = await generateAuthenticationOptions({
        rpID: config.rpId,
        userVerification: "required",
      });
      const challengeId = newLoginChallengeId();
      await storeLoginChallenge(ctx.services.redis, challengeId, options.challenge);
      return { isSuccess: true, data: { challengeId, options } };
    },
  });
}
