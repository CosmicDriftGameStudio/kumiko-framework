import {
  defineFeature,
  EXT_USER_DATA,
  type FeatureDefinition,
} from "@cosmicdrift/kumiko-framework/engine";
import { EXT_ACCOUNT_CLAIM_CLEANUP } from "../auth-foundation/index.ts";
import { passkeyAccountClaimCleanup } from "./account-claim-cleanup.ts";
import { type AuthPasskeyFeatureOptions, validatePasskeyOptions } from "./config.ts";
import { createDeleteHandler } from "./handlers/delete.write.ts";
import { listPasskeysQuery } from "./handlers/list.query.ts";
import { createLoginOptionsHandler } from "./handlers/login-options.write.ts";
import { createLoginVerifyHandler } from "./handlers/login-verify.write.ts";
import { createRegisterOptionsHandler } from "./handlers/register-options.write.ts";
import { createRegisterVerifyHandler } from "./handlers/register-verify.write.ts";
import { createRenameHandler } from "./handlers/rename.write.ts";
import { AUTH_PASSKEY_TRANSLATION_KEYS } from "./i18n.ts";
import { userPasskeyEntity } from "./schema/user-passkey.ts";
import { passkeyMineScreen, passkeyRenameScreen } from "./screens.ts";
import { userPasskeyDeleteHook, userPasskeyExportHook } from "./user-data-hooks.ts";
import { AUTH_PASSKEY_FEATURE } from "./web/constants.ts";

export type { AuthPasskeyFeatureOptions } from "./config.ts";

export function createAuthPasskeyFeature(opts: AuthPasskeyFeatureOptions): FeatureDefinition {
  const config = validatePasskeyOptions(opts);
  return defineFeature(AUTH_PASSKEY_FEATURE, (r) => {
    r.describe(
      "Passkey sign-in (WebAuthn): users register discoverable credentials and sign in with one tap. User verification is required, so a passkey login counts as two factors and skips the MFA step.",
    );
    r.uiHints({
      displayLabel: "Passkeys",
      category: "identity",
      recommended: true,
    });
    r.systemScope();
    r.requires({ features: ["user"] });
    // login-verify dispatches "tenant:query:memberships" through ctx.auth.resolveActiveMembership.
    r.requires({ features: ["tenant"] });

    r.entity(userPasskeyEntity);
    r.applyExtension({
      name: EXT_ACCOUNT_CLAIM_CLEANUP,
      entity: "user-passkey",
      ...passkeyAccountClaimCleanup,
    });
    r.applyExtension({
      name: EXT_USER_DATA,
      entity: "user-passkey",
      export: userPasskeyExportHook,
      delete: userPasskeyDeleteHook,
    });

    const handlers = {
      registerOptions: r.writeHandler(createRegisterOptionsHandler(config)),
      registerVerify: r.writeHandler(createRegisterVerifyHandler(config)),
      rename: r.writeHandler(createRenameHandler()),
      remove: r.writeHandler(createDeleteHandler()),
      loginOptions: r.writeHandler(createLoginOptionsHandler(config)),
      loginVerify: r.writeHandler(createLoginVerifyHandler(config)),
    };
    const queries = { list: r.queryHandler(listPasskeysQuery) };

    r.translations({ keys: AUTH_PASSKEY_TRANSLATION_KEYS });
    r.screen(passkeyMineScreen);
    r.screen(passkeyRenameScreen);

    return { handlers, queries, passkeyOptions: () => config };
  });
}
