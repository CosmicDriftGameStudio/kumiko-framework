import {
  type AppleRevocationOptions,
  type AuthExternalIdentityOptions,
  adoptIdentity,
  resolveExternalIdentityOptions,
  signInWithIdentity,
  verifyProviderCredential,
} from "@cosmicdrift/kumiko-bundled-features/auth-external-identity";
import {
  defineFeature,
  defineWriteHandler,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import { UnprocessableError, writeFailure } from "@cosmicdrift/kumiko-framework/errors";
import * as z from "zod";
import { APPLE_AUDIENCE, GOOGLE_AUDIENCE } from "./feature.ts";

export const startDataSchema = z.object({ coins: z.number().int().min(0).max(100) });
export type StartData = z.infer<typeof startDataSchema>;

// Stands for the game's own tables.
export type GameData = {
  readonly saveGames: Map<string, StartData | undefined>;
  /** Apple or Google subject to user id, from before the feature. */
  readonly oldAccounts: Map<string, string>;
};

export function ownAccountOptions(
  tenantId: TenantId,
  game: GameData,
  appleRevocation: AppleRevocationOptions,
  keys?: NonNullable<AuthExternalIdentityOptions["google"]>["keys"],
): AuthExternalIdentityOptions<StartData> {
  return {
    apple: { audiences: [APPLE_AUDIENCE], keys, revocation: appleRevocation },
    // Only for a native library that sets a nonce the app cannot read; it allows token replay.
    google: { audiences: [GOOGLE_AUDIENCE], keys, nonce: "when-sent", maxTokenAgeSeconds: 600 },
    newAccountTenantId: tenantId,
    newAccountRoles: ["User"],
    guests: true,
    newAccount: {
      startDataSchema,
      displayName: (_ctx, { claims }) => claims?.name ?? "New player",
      onCreated: (_ctx, { userId, startData }) => {
        game.saveGames.set(userId, startData);
        return undefined;
      },
    },
    // Answered as `appData` next to the session token.
    onSignedIn: (_ctx, { userId, isNewAccount }) => ({
      isNewAccount,
      startData: game.saveGames.get(userId),
    }),
    findExistingUser: async (_ctx, { subject }) => {
      const userId = game.oldAccounts.get(subject);
      // Consumed, so an unlinked sign-in does not come back.
      game.oldAccounts.delete(subject);
      return userId === undefined ? undefined : { userId };
    },
    isTrustedUnverifiedEmail: (email) => email.endsWith("@guest.example.invalid"),
    // Lowers security: only while shipped app versions cannot sign in again before linking.
    freshSignInToLink: { off: "shipped app versions link a guest from a days-old session" },
  };
}

export function ownHandlerFeature(options: AuthExternalIdentityOptions<StartData>) {
  const identity = resolveExternalIdentityOptions(options);
  return defineFeature("own-sign-in", (r) => {
    // An input format older app versions already send.
    r.writeHandler(
      defineWriteHandler({
        name: "google",
        schema: z.object({ idToken: z.string().max(8192) }),
        access: { roles: ["anonymous"], personalData: "public-intake" },
        rateLimit: { per: "ip+handler", limit: 20, windowSeconds: 60 },
        dispatchOnly: true,
        description: "Signs in with Google from the old request format.",
        // Outside the transaction: verifying may ask the provider.
        beforeTransaction: async ({ payload }, ctx) => ({
          isSuccess: true,
          data: await verifyProviderCredential(
            identity,
            { provider: "google", identityToken: payload.idToken },
            ctx.obs.log,
          ),
        }),
        handler: async (event, ctx) => {
          const verified = event.prepared;
          if (!verified) return writeFailure(new UnprocessableError("invalid_identity_token"));
          return signInWithIdentity(ctx, identity, { identity: verified });
        },
      }),
    );
    // Server code only, e.g. a migration run by an operator.
    r.writeHandler(
      defineWriteHandler({
        name: "adopt",
        schema: z.object({
          userId: z.uuid(),
          provider: z.enum(["apple", "google"]),
          subject: z.string().min(1).max(255),
        }),
        access: { roles: ["SystemAdmin"] },
        description: "Maps a subject of the old account table to its user.",
        handler: (event, ctx) => adoptIdentity(ctx, event.payload),
      }),
    );
  });
}
