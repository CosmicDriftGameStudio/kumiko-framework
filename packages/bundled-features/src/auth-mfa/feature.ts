import {
  defineFeature,
  EXT_USER_DATA,
  type FeatureDefinition,
} from "@cosmicdrift/kumiko-framework/engine";
import { type FeatureWithEnvSchema, featureWithEnvSchema } from "@cosmicdrift/kumiko-framework/env";
import { EXT_ACCOUNT_CLAIM_CLEANUP } from "../auth-foundation/index.ts";
import { LOGIN_CODE_MAIL_VARIABLES } from "../shared/index.ts";
import { mfaAccountClaimCleanup } from "./account-claim-cleanup.ts";
import { type MfaRequiredPolicy, mfaRequiredConfigKey } from "./config.ts";
import { mfaEmailCodeLocalizedTemplate } from "./email-code-mail.ts";
import { authMfaEnvSchema } from "./env.ts";
import type { BindMfaTokenSecrets } from "./feature-exports.ts";
import { createChallengeInfoQuery } from "./handlers/challenge-info.query.ts";
import { createDisableHandler } from "./handlers/disable.write.ts";
import { createDisableEmailConfirmHandler } from "./handlers/disable-email-confirm.write.ts";
import { createDisableEmailStartHandler } from "./handlers/disable-email-start.write.ts";
import { createEmailChallengeResendHandler } from "./handlers/email-challenge-resend.write.ts";
import { createEnableConfirmHandler } from "./handlers/enable-confirm.write.ts";
import { createEnableConfirmPreauthHandler } from "./handlers/enable-confirm-preauth.write.ts";
import { createEnableEmailConfirmHandler } from "./handlers/enable-email-confirm.write.ts";
import { createEnableEmailStartPreauthHandler } from "./handlers/enable-email-preauth.write.ts";
import { createEnableEmailStartHandler } from "./handlers/enable-email-start.write.ts";
import { createEnableStartHandler } from "./handlers/enable-start.write.ts";
import { createEnableStartPreauthHandler } from "./handlers/enable-start-preauth.write.ts";
import { createMfaOptionsQuery } from "./handlers/options.query.ts";
import { mfaReencryptJob } from "./handlers/reencrypt.job.ts";
import { createRegenerateRecoveryHandler } from "./handlers/regenerate-recovery.write.ts";
import { mfaStatusQuery } from "./handlers/status.query.ts";
import { createMfaVerifyHandler } from "./handlers/verify.write.ts";
import { AUTH_MFA_FEATURE_I18N } from "./i18n.ts";
import { createMfaCodeVerifier } from "./mfa-code-verifier.ts";
import { resolveMfaFactors } from "./mfa-factors.ts";
import { createMfaStatusChecker } from "./mfa-status-checker.ts";
import { userMfaEntity } from "./schema/user-mfa.ts";
import { userMfaEmailEntity } from "./schema/user-mfa-email.ts";
import {
  mfaDisableEmailScreen,
  mfaDisableScreen,
  mfaEnableEmailScreen,
  mfaEnableScreen,
  mfaEnableScreenWithEmailHint,
  mfaRegenerateRecoveryScreen,
} from "./screens.ts";
import { type ResolvedMfaTokenSecrets, resolveMfaTokenSecretsFromEnv } from "./token-secrets.ts";
import {
  userMfaDeleteHook,
  userMfaEmailDeleteHook,
  userMfaEmailExportHook,
  userMfaExportHook,
} from "./user-data-hooks.ts";
import type { MfaFactor } from "./web/constants.ts";

const REENCRYPT_ESCAPE_HATCH_REASON =
  "re-encrypts MFA secrets of every tenant's users with the new master key";

export type AuthMfaFeatureOptions = {
  // HMAC secret for the stateless enable-flow token (carries the generated
  // TOTP secret + recovery-code hashes between enable.start and
  // enable.confirm). Distinct secret from any other token flow in the app —
  // do not reuse passwordReset.hmacSecret. Unset: MFA_SETUP_TOKEN_SECRET or
  // derived from the master secret when the boot binds the token secrets.
  readonly setupTokenSecret?: string;
  // otpauth:// URI issuer — shown in the user's authenticator app next to
  // the account label ("Kumiko: jane@example.com").
  readonly issuer: string;
  // HMAC secret for the login-flow challenge token (carries {userId,
  // tenantId} between the password-check and /auth/mfa/verify). Distinct
  // secret from setupTokenSecret — a compromised setup-token secret must
  // not also forge login challenges. Unset: same fallback as setupTokenSecret.
  readonly challengeTokenSecret?: string;
  // App-wide MFA enforcement default when no tenant row overrides it.
  // Tenant admins cannot change the policy (system-only write), so this plus
  // system writes is the only way to set it. Defaults to "optional".
  readonly requiredPolicy?: MfaRequiredPolicy;
  // Second factors offered to users, default ["totp"]. A user has at most one
  // active factor; requiredPolicy is met by either. "email" needs `delivery`.
  readonly factors?: readonly MfaFactor[];
};

function hasBothExplicitSecrets(opts: AuthMfaFeatureOptions): boolean {
  return (
    opts.setupTokenSecret !== undefined &&
    opts.setupTokenSecret.trim() !== "" &&
    opts.challengeTokenSecret !== undefined &&
    opts.challengeTokenSecret.trim() !== ""
  );
}

export function createAuthMfaFeature(
  opts: AuthMfaFeatureOptions,
): FeatureWithEnvSchema<FeatureDefinition, typeof authMfaEnvSchema.shape> {
  const factors = resolveMfaFactors(opts.factors);
  const hasTotp = factors.includes("totp");
  const hasEmail = factors.includes("email");
  const feature: FeatureDefinition = defineFeature("auth-mfa", (r) => {
    r.describe(
      "TOTP-based two-factor authentication: enable/disable flow with QR-code setup, 8 single-use recovery codes, and (once wired into a login flow) a second login step after password verification. Secrets are envelope-encrypted at rest via the same MasterKeyProvider as `secrets`/`config`.",
    );
    r.uiHints({
      displayLabel: "2FA / TOTP",
      category: "identity",
      recommended: true,
    });
    r.envSchema(authMfaEnvSchema);
    r.requires({ features: ["user"] });
    r.requires({ features: ["config"] });
    // verify.write.ts dispatches "tenant:query:memberships" — without this
    // the app boots clean and the first MFA login dies at runtime on an
    // unknown handler instead of failing at mount time.
    r.requires({ features: ["tenant"] });
    r.config({ keys: { required: mfaRequiredConfigKey(opts.requiredPolicy) } });

    // Declarative secretMint screen — mint (no input) -> reveal QR/secret/
    // recovery-codes -> confirm with a code. App places it via r.nav in its
    // logged-in settings area (see personal-access-tokens/feature.ts for the
    // same convention).
    if (hasTotp) {
      r.screen(hasEmail ? mfaEnableScreenWithEmailHint : mfaEnableScreen);
      r.screen(mfaDisableScreen);
      r.screen(mfaRegenerateRecoveryScreen);
    }
    if (hasEmail) {
      // The code mail goes out through ctx.notify; fail at boot, not on the first sign-in.
      r.requires({ features: ["delivery"] });
      r.screen(mfaEnableEmailScreen);
      r.screen(mfaDisableEmailScreen);
      r.notification({
        name: "mfa-email-code",
        variables: LOGIN_CODE_MAIL_VARIABLES,
        localizedTemplate: mfaEmailCodeLocalizedTemplate,
      });
    }
    r.translations({ keys: AUTH_MFA_FEATURE_I18N });

    // KEK-rotation for totpSecret (entity-field encryption). Manual
    // trigger — ops runs it once after adding a new master key version,
    // same operator workflow as config's own reencrypt job.
    r.job({
      name: "reencrypt",
      trigger: { manual: true },
      escapeHatch: {
        reason: REENCRYPT_ESCAPE_HATCH_REASON,
        grants: ["unsafeRaw"],
      },
      handler: (payload, ctx) => mfaReencryptJob(payload, ctx, ctx.db.unsafeRawAllTenants()),
    });

    r.entity(userMfaEntity);
    r.applyExtension({
      name: EXT_ACCOUNT_CLAIM_CLEANUP,
      entity: "user-mfa",
      ...mfaAccountClaimCleanup,
    });
    r.applyExtension({
      name: EXT_USER_DATA,
      entity: "user-mfa",
      export: userMfaExportHook,
      delete: userMfaDeleteHook,
    });
    // Registered for every factor set: an empty table is cheaper than branching on
    // its existence in the status query, the challenge check and the enable guards.
    r.entity(userMfaEmailEntity);
    r.applyExtension({
      name: EXT_USER_DATA,
      entity: "user-mfa-email",
      export: userMfaEmailExportHook,
      delete: userMfaEmailDeleteHook,
    });

    // Handlers and the status checker read the secrets through these getters
    // on each call, so the boot can bind them after env validation. Never
    // spread these objects: a spread would read the getter eagerly.
    let boundTokenSecrets: ResolvedMfaTokenSecrets | undefined = hasBothExplicitSecrets(opts)
      ? resolveMfaTokenSecretsFromEnv("", {}, opts)
      : undefined;
    const tokenSecrets = (): ResolvedMfaTokenSecrets => {
      if (boundTokenSecrets === undefined) {
        throw new Error(
          "[auth-mfa] token secrets are not bound: pass setupTokenSecret/challengeTokenSecret, or call bindMfaTokenSecretsFromFeature(feature)(masterSecret, env) in a custom boot (runProdApp, runDevApp and setupTestStack do this).",
        );
      }
      return boundTokenSecrets;
    };
    const bindTokenSecrets: BindMfaTokenSecrets = (masterSecret, env) => {
      boundTokenSecrets = resolveMfaTokenSecretsFromEnv(masterSecret, env, opts);
    };

    const emailPreauthOptions = {
      get challengeTokenSecret() {
        return tokenSecrets().challengeTokenSecret;
      },
      issuer: opts.issuer,
    };

    const handlers = {
      ...(hasTotp && {
        enableStart: r.writeHandler(
          createEnableStartHandler({
            get setupTokenSecret() {
              return tokenSecrets().setupTokenSecret;
            },
            issuer: opts.issuer,
          }),
        ),
        enableStartPreauth: r.writeHandler(
          createEnableStartPreauthHandler({
            get challengeTokenSecret() {
              return tokenSecrets().challengeTokenSecret;
            },
            get setupTokenSecret() {
              return tokenSecrets().setupTokenSecret;
            },
            issuer: opts.issuer,
          }),
        ),
        enableConfirm: r.writeHandler(
          createEnableConfirmHandler({
            get setupTokenSecret() {
              return tokenSecrets().setupTokenSecret;
            },
          }),
        ),
        disable: r.writeHandler(createDisableHandler()),
        regenerateRecovery: r.writeHandler(createRegenerateRecoveryHandler()),
      }),
      ...(hasEmail && {
        enableEmailStart: r.writeHandler(createEnableEmailStartHandler({ issuer: opts.issuer })),
        enableEmailConfirm: r.writeHandler(createEnableEmailConfirmHandler()),
        enableEmailStartPreauth: r.writeHandler(
          createEnableEmailStartPreauthHandler({
            get challengeTokenSecret() {
              return tokenSecrets().challengeTokenSecret;
            },
            get setupTokenSecret() {
              return tokenSecrets().setupTokenSecret;
            },
            issuer: opts.issuer,
          }),
        ),
        disableEmailStart: r.writeHandler(createDisableEmailStartHandler({ issuer: opts.issuer })),
        disableEmailConfirm: r.writeHandler(createDisableEmailConfirmHandler()),
        emailChallengeResend: r.writeHandler(
          createEmailChallengeResendHandler(emailPreauthOptions),
        ),
      }),
      // Serves the framework's single preauth-confirm route for both factors.
      enableConfirmPreauth: r.writeHandler(
        createEnableConfirmPreauthHandler({
          get setupTokenSecret() {
            return tokenSecrets().setupTokenSecret;
          },
        }),
      ),
      verify: r.writeHandler(
        createMfaVerifyHandler({
          get challengeTokenSecret() {
            return tokenSecrets().challengeTokenSecret;
          },
        }),
      ),
    };

    const queries = {
      status: r.queryHandler(mfaStatusQuery),
      // Always registered: the verify screen asks which prompt a challenge needs
      // and the pre-auth setup screen asks which factors to offer, so no app prop
      // has to mirror `factors`.
      challengeInfo: r.queryHandler(createChallengeInfoQuery(emailPreauthOptions)),
      mfaOptions: r.queryHandler(createMfaOptionsQuery(factors)),
    };

    // No late-bind needed — this checker only needs
    // the HandlerContext the CALLER already has (login.write.ts runs it
    // from inside its own dispatcher call), not a raw db handle assembled
    // at app-boot time.
    const checkMfaStatus = createMfaStatusChecker({
      get challengeTokenSecret() {
        return tokenSecrets().challengeTokenSecret;
      },
      issuer: opts.issuer,
      ...(opts.requiredPolicy && { requiredPolicy: opts.requiredPolicy }),
    });

    // No late-bind needed — same reasoning as checkMfaStatus: only needs the
    // HandlerContext the caller already has.
    const verifyMfaCode = createMfaCodeVerifier();

    return {
      handlers,
      queries,
      checkMfaStatus,
      verifyMfaCode,
      bindTokenSecrets,
      mfaFactors: () => factors,
    };
  });
  return featureWithEnvSchema(feature, authMfaEnvSchema);
}
