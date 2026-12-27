import {
  defineFeature,
  EXT_USER_DATA,
  type FeatureDefinition,
} from "@cosmicdrift/kumiko-framework/engine";
import { EXT_ACCOUNT_CLAIM_CLEANUP } from "../auth-foundation/index.ts";
import { appleRevocationEntity, revokeQueuedAppleSignIns } from "./apple-revocation.ts";
import { AUTH_EXTERNAL_IDENTITY_FEATURE } from "./constants.ts";
import { createGuestHandler } from "./handlers/create-guest.write.ts";
import { createLinkHandler } from "./handlers/link.write.ts";
import { listExternalIdentitiesQuery } from "./handlers/list.query.ts";
import { featureRightsHandler } from "./handlers/server-step.write.ts";
import { createSignInHandler } from "./handlers/sign-in.write.ts";
import { createUnlinkHandler } from "./handlers/unlink.write.ts";
import { AUTH_EXTERNAL_IDENTITY_TRANSLATION_KEYS } from "./i18n.ts";
import { type AuthExternalIdentityOptions, resolveExternalIdentityOptions } from "./options.ts";
import { externalIdentityEntity } from "./schema/external-identity.ts";
import {
  externalIdentityAccountClaimCleanup,
  externalIdentityDeleteHook,
  externalIdentityExportHook,
} from "./user-data.ts";

export function createAuthExternalIdentityFeature<TStartData = unknown>(
  opts: AuthExternalIdentityOptions<TStartData>,
): FeatureDefinition {
  const options = resolveExternalIdentityOptions(opts);
  return defineFeature(AUTH_EXTERNAL_IDENTITY_FEATURE, (r) => {
    r.describe(
      "Sign-in with Apple and Google for native apps, plus optional guest accounts. The app sends the provider's identity token to the session-exchange route; accounts are matched by provider and subject only, never by e-mail.",
    );
    r.uiHints({
      displayLabel: "Sign in with Apple and Google",
      category: "identity",
      recommended: false,
    });
    r.systemScope();
    r.requires({ features: ["user"] });
    r.requires({ features: ["tenant"] });
    // A guest signs in with the password login.
    if (options.guests) r.requires({ features: ["auth-email-password"] });

    r.entity(externalIdentityEntity);
    r.entity(appleRevocationEntity);
    r.startCheck(() => options.checkStartSettings());
    const revocation = opts.apple?.revocation;
    // A function is only called at start, so the job is there whenever it could be needed.
    if (revocation instanceof Function || (revocation && !("off" in revocation))) {
      // Removing a sign-in only queues, so a deletion never waits for Apple or fails with it.
      r.job({
        name: "revoke-apple-sign-ins",
        trigger: { cron: "*/5 * * * *" },
        concurrency: "skip",
        irreversibleWithoutEntryHandler: "high-risk-or-cron-pipeline",
        handler: async (_payload, ctx) => {
          const apple = options.appleRevocation;
          if (apple) await revokeQueuedAppleSignIns(ctx, apple.client);
        },
      });
    }
    r.applyExtension({
      name: EXT_ACCOUNT_CLAIM_CLEANUP,
      entity: "external-identity",
      ...externalIdentityAccountClaimCleanup,
    });
    r.applyExtension({
      name: EXT_USER_DATA,
      entity: "external-identity",
      export: externalIdentityExportHook,
      delete: externalIdentityDeleteHook,
    });

    const handlers = {
      signIn: r.writeHandler(createSignInHandler(options)),
      link: r.writeHandler(createLinkHandler(options)),
      unlink: r.writeHandler(createUnlinkHandler(options)),
    };
    if (options.guests) r.writeHandler(createGuestHandler(options));
    r.writeHandler(featureRightsHandler);
    const queries = { list: r.queryHandler(listExternalIdentitiesQuery) };

    r.translations({ keys: AUTH_EXTERNAL_IDENTITY_TRANSLATION_KEYS });

    return { handlers, queries };
  });
}
