import {
  defineFeature,
  defineQueryHandler,
  defineWriteHandler,
} from "@cosmicdrift/kumiko-framework/engine";
import * as z from "zod";
import { queueAppleRevocation } from "../apple-revocation.ts";
import { adoptIdentity, createGuestAccount, linkIdentity, signInWithIdentity } from "../core.ts";
import { verifyProviderCredential } from "../credential.ts";
import { invalidIdentityToken } from "../errors.ts";
import { createKeepAppleCodeHandler } from "../handlers/keep-apple-code.write.ts";
import type { resolveExternalIdentityOptions } from "../options.ts";
import { identitiesOfUsers, isIdentityOfUser, userOfIdentity } from "../server-queries.ts";
import { AUDIENCE, NONCE } from "./test-provider.ts";

type ResolvedOptions = ReturnType<typeof resolveExternalIdentityOptions>;

export function createOwnHandlersApp(
  resolved: ResolvedOptions,
  resolvedWithFormer: ResolvedOptions,
) {
  const subjectInput = z.object({ userId: z.string(), subject: z.string() });

  // Deliberately without r.systemScope().
  const plain = defineFeature("plain", (r) => {
    r.queryHandler(
      defineQueryHandler({
        name: "who",
        schema: subjectInput,
        access: { roles: ["SystemAdmin"] },
        description: "Reads who signs in with a Google subject.",
        handler: async (query, ctx) => {
          const { tenantId } = query.user;
          const { userId, subject } = query.payload;
          const identity = { tenantId, provider: "google" as const, subject };
          return {
            userId: (await userOfIdentity(ctx, identity)) ?? null,
            owns: await isIdentityOfUser(ctx, { ...identity, userId }),
            subjects: (await identitiesOfUsers(ctx, { tenantId, userIds: [userId] })).map(
              (row) => row.subject,
            ),
          };
        },
      }),
    );
  });

  const linkInput = z.object({
    googleToken: z.string(),
    password: z.string(),
    asToken: z.boolean().optional(),
  });

  // The whole block is called from this feature, which has no r.systemScope() either.
  const own = defineFeature("own", (r) => {
    r.writeHandler(
      defineWriteHandler({
        name: "link",
        schema: linkInput,
        access: { roles: ["User"] },
        description: "Links with the account's own password as the proof.",
        handler: async (event, ctx) => {
          const identity = await verifyProviderCredential(
            resolved,
            { provider: "google", identityToken: event.payload.googleToken, nonce: NONCE },
            ctx.obs.log,
          );
          if (!identity) return invalidIdentityToken();
          const pat = { tokenId: "token", scopes: [], allowedQns: [] };
          const user = event.payload.asToken ? { ...event.user, pat } : event.user;
          const { password } = event.payload;
          return linkIdentity(ctx, resolved, { user, identity, password });
        },
      }),
    );
    r.writeHandler(
      defineWriteHandler({
        name: "adopt",
        schema: z.object({ userId: z.string(), subject: z.string(), marked: z.boolean() }),
        access: { roles: ["SystemAdmin"] },
        description: "Maps a subject of unknown origin.",
        handler: async (event, ctx) =>
          adoptIdentity(ctx, {
            userId: event.payload.userId,
            provider: "apple",
            subject: event.payload.subject,
            linkedWithoutFreshSignIn: event.payload.marked,
          }),
      }),
    );
    r.writeHandler(
      defineWriteHandler({
        name: "queue",
        schema: z.object({ refreshToken: z.string() }),
        access: { roles: ["SystemAdmin"] },
        description: "Hands over a token of the app's own revocation queue.",
        handler: async (event, ctx) => {
          await queueAppleRevocation(ctx, { ...event.payload, clientId: AUDIENCE });
          return { isSuccess: true, data: {} };
        },
      }),
    );
    r.writeHandler(createKeepAppleCodeHandler(resolved, { name: "apple:keep" }));
    r.writeHandler(
      defineWriteHandler({
        name: "sign-in",
        schema: z.object({ googleToken: z.string() }),
        access: { roles: ["anonymous"], personalData: "public-intake" },
        rateLimit: { per: "ip+handler", limit: 100, windowSeconds: 60 },
        dispatchOnly: true,
        description: "Signs in from a handler of the app.",
        handler: async (event, ctx) => {
          const identity = await verifyProviderCredential(
            resolved,
            { provider: "google", identityToken: event.payload.googleToken, nonce: NONCE },
            ctx.obs.log,
          );
          if (!identity) return invalidIdentityToken();
          return signInWithIdentity(ctx, resolvedWithFormer, { identity });
        },
      }),
    );
    r.writeHandler(
      defineWriteHandler({
        name: "new-guest",
        schema: z.object({ secret: z.string() }),
        access: { roles: ["SystemAdmin"] },
        description: "Creates a guest account from a handler of the app.",
        handler: async (event, ctx) =>
          createGuestAccount(ctx, resolved, { secret: event.payload.secret }),
      }),
    );
  });

  return { plain, own };
}
