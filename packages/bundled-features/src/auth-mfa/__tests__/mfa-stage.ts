import { beforeAll, beforeEach } from "bun:test";
import { randomBytes } from "node:crypto";
import { createAuthFoundationFeature } from "@cosmicdrift/kumiko-bundled-features/auth-foundation";
import type { AuthRoutesConfig } from "@cosmicdrift/kumiko-framework/api";
import { configureEntityFieldEncryption } from "@cosmicdrift/kumiko-framework/db";
import {
  createAnonymousUser,
  createSystemUser,
  type FeatureDefinition,
  type SessionUser,
  SYSTEM_TENANT_ID,
} from "@cosmicdrift/kumiko-framework/engine";
import {
  createTestEnvelopeCipher,
  expectSuccess,
  outcomeOf,
  setupTestStackForSuite,
} from "@cosmicdrift/kumiko-testing/helpers";
import type { TestStackOptions } from "@cosmicdrift/kumiko-testing/stack";
import {
  type Account,
  type AccountOptions,
  PASSWORD,
  postAnonymously,
  storedAccount,
} from "../../__tests__/account-stage.ts";
import { identityFeatures } from "../../__tests__/feature-bundles.ts";
import {
  authMailRendererFeatures,
  seedAuthMailTemplates,
} from "../../auth-email-password/__tests__/auth-mail-stack.ts";
import { createAuthEmailPasswordFeature } from "../../auth-email-password/feature.ts";
import { AuthErrors, AuthHandlers } from "../../auth-email-password/web/constants.ts";
import { createChannelEmailFeature, createInMemoryTransport } from "../../channel-email/index.ts";
import { ConfigHandlers } from "../../config/index.ts";
import { createConfigResolver } from "../../config/resolver.ts";
import { createDeliveryFeature, createDeliveryTestContext } from "../../delivery/index.ts";
import { createSessionsFeature } from "../../sessions/feature.ts";
import { createSessionCallbacks } from "../../sessions/session-callbacks.ts";
import { withMintedSession } from "../../sessions/testing.ts";
import { base32Decode } from "../base32.ts";
import { mfaRequiredConfigHandle } from "../config.ts";
import { createAuthMfaFeature } from "../feature.ts";
import { mfaStatusCheckerFromFeature } from "../feature-exports.ts";
import type { AuthMfaFeatureOptions } from "../feature-options.ts";
import { signMfaChallengeToken } from "../mfa-challenge-token.ts";
import { currentTotpCode } from "../totp.ts";
import { AuthMfaHandlers, AuthMfaQueries } from "../web/constants.ts";

export const MFA_OPTIONS = {
  setupTokenSecret: "test-mfa-setup-token-secret-at-least-32-bytes!!",
  challengeTokenSecret: "test-mfa-challenge-secret-at-least-32-bytes!!",
  issuer: "Kumiko Test",
};
export { PASSWORD };

export type TotpStart = {
  readonly setupToken: string;
  readonly otpauthUri: string;
  readonly totpSecret: string;
  readonly recoveryCodes: readonly string[];
};

/** What the /api/auth routes answer; which fields are set depends on the step. */
export type AuthAnswer = Partial<TotpStart> & {
  readonly status: number;
  readonly isSuccess?: boolean;
  readonly token?: string;
  readonly challengeToken?: string;
  readonly preauthSetupToken?: string;
  readonly mfaSetupRequired?: boolean;
  readonly user?: { readonly tenantId: string; readonly roles: readonly string[] };
  readonly error?: { readonly details?: { readonly reason?: string } };
};

export const secretOf = ({ otpauthUri = "" }: Partial<TotpStart>): Buffer =>
  base32Decode(new URLSearchParams(otpauthUri.split("?")[1]).get("secret") ?? "");

/** The setup token with the code an authenticator app shows for it now. */
export const confirmationOf = (start: Partial<TotpStart>) => ({
  setupToken: start.setupToken,
  code: currentTotpCode(secretOf(start)),
});

export const wrongCodeFor = (code: string) => (code === "000000" ? "111111" : "000000");

export const challengeFor = ({ id, tenantId }: Pick<SessionUser, "id" | "tenantId">) =>
  signMfaChallengeToken({ userId: id, tenantId }, 10, MFA_OPTIONS.challengeTokenSecret).token;

/** Anonymous on the user's tenant: the system tenant refuses the write before the handler runs. */
export const guestOf = ({ tenantId }: SessionUser) => createAnonymousUser(tenantId);

export const requiredPolicy = (value: string) => ({ key: mfaRequiredConfigHandle.name, value });

type StageOptions = Pick<TestStackOptions, "masterKeyProvider"> & {
  readonly mfa?: Partial<AuthMfaFeatureOptions>;
  readonly sessions?: FeatureDefinition;
  readonly features?: (mfaFeature: FeatureDefinition) => FeatureDefinition[];
  readonly context?: Record<string, unknown>;
  readonly authConfig?: Partial<AuthRoutesConfig>;
  readonly cipher?: ReturnType<typeof createTestEnvelopeCipher>;
};

/** Password sign-in, sessions, mail and auth-mfa on one stack, with the steps the tests share. */
export function mfaStackForSuite(options: StageOptions = {}) {
  const transport = createInMemoryTransport();
  const cipher = options.cipher ?? createTestEnvelopeCipher(randomBytes(32).toString("base64"));

  const stack = setupTestStackForSuite(() => {
    configureEntityFieldEncryption(cipher);
    const mfaFeature = createAuthMfaFeature({ ...MFA_OPTIONS, ...options.mfa });
    return {
      features: [
        ...identityFeatures(),
        ...authMailRendererFeatures(),
        createDeliveryFeature(),
        createChannelEmailFeature({
          transport,
          resolveEmail: async (userId) => `${userId}@delivery.test`,
        }),
        createAuthFoundationFeature(),
        options.sessions ?? createSessionsFeature(),
        mfaFeature,
        createAuthEmailPasswordFeature({
          mfaStatusChecker: mfaStatusCheckerFromFeature(mfaFeature),
        }),
        ...(options.features?.(mfaFeature) ?? []),
      ],
      ...(options.masterKeyProvider && { masterKeyProvider: options.masterKeyProvider }),
      anonymousAccess: { defaultTenantId: SYSTEM_TENANT_ID },
      extraContext: (deps) => ({
        ...createDeliveryTestContext(deps),
        configResolver: createConfigResolver({ cipher }),
        configEncryption: cipher,
        ...options.context,
      }),
      authConfig: {
        membershipQuery: "tenant:query:memberships",
        loginHandler: AuthHandlers.login,
        loginErrorStatusMap: {
          [AuthErrors.invalidCredentials]: 401,
          [AuthErrors.noMembership]: 403,
        },
        mfaPreauthEnableStartHandler: AuthMfaHandlers.enableStartPreauth,
        mfaPreauthConfirmHandler: AuthMfaHandlers.enableConfirmPreauth,
        ...options.authConfig,
      },
    };
  });

  beforeAll(() => seedAuthMailTemplates(stack));
  beforeEach(async () => {
    await stack.redis.flushNamespace();
    transport.sent.length = 0;
  });

  const sessions = () => createSessionCallbacks({ db: stack.db });

  /** The data of a successful write, or the refusal: "422 invalid_totp_code". */
  async function send(type: string, payload: unknown, user: SessionUser): Promise<unknown> {
    const response = await stack.http.write(type, payload, user);
    if (!response.ok) return outcomeOf(response);
    return (await response.json()).data;
  }

  async function authPost(path: string, payload: unknown): Promise<AuthAnswer> {
    const response = await postAnonymously(stack, `/api/auth/${path}`, payload);
    return { ...(await response.json()), status: response.status };
  }

  const startTotp = (user: SessionUser, accountLabel = `${user.id}@example.com`) =>
    stack.http.writeOk<TotpStart>(AuthMfaHandlers.enableStart, { accountLabel }, user);
  const confirmTotp = (start: TotpStart, user: SessionUser) =>
    send(AuthMfaHandlers.enableConfirm, confirmationOf(start), user);

  function lastMailedCode(): string {
    const match = /\b(\d{3}) (\d{3})\b/.exec(transport.sent.at(-1)?.text ?? "");
    if (!match?.[1] || !match[2]) throw new Error("no mailed code found");
    return `${match[1]}${match[2]}`;
  }

  const startEmailFactor = (user: SessionUser) =>
    stack.http.writeOk<{ requestId: string; maskedEmail: string }>(
      AuthMfaHandlers.enableEmailStart,
      {},
      user,
    );

  const mfaStatus = (user: SessionUser) =>
    stack.http.queryOk<{ enabled: boolean; method: string | null }>(
      AuthMfaQueries.status,
      {},
      user,
    );

  return {
    stack,
    sentMails: transport.sent,
    send,
    authPost,
    startTotp,
    confirmTotp,
    lastMailedCode,
    startEmailFactor,
    mfaStatus,

    seedMember: (member?: AccountOptions) => storedAccount(stack, member),

    login: ({ email }: Pick<Account, "email">) => authPost("login", { email, password: PASSWORD }),

    /** What the operator sets for a tenant; people may only do so where the app allows it. */
    async setPolicyAsSystem({ tenantId }: SessionUser, value: string): Promise<void> {
      const system = createSystemUser(tenantId);
      expectSuccess(
        await stack.dispatcher.write(ConfigHandlers.set, requiredPolicy(value), system),
      );
    },

    async enrollTotp(user: SessionUser) {
      const start = await startTotp(user);
      await stack.http.writeOk(AuthMfaHandlers.enableConfirm, confirmationOf(start), user);
      const [recoveryCode = ""] = start.recoveryCodes;
      return { secret: secretOf(start), recoveryCodes: start.recoveryCodes, recoveryCode };
    },

    async enrollEmailFactor(user: SessionUser): Promise<void> {
      const { requestId } = await startEmailFactor(user);
      const confirmation = { requestId, code: lastMailedCode() };
      await stack.http.writeOk(AuthMfaHandlers.enableEmailConfirm, confirmation, user);
    },

    disable: (user: SessionUser, code: string) => send(AuthMfaHandlers.disable, { code }, user),

    verify: (user: SessionUser, challengeToken: string, code: string) =>
      send(AuthMfaHandlers.verify, { challengeToken, code }, guestOf(user)),

    anonymousWrite: (type: string, payload: unknown) =>
      postAnonymously(stack, "/api/write", { type, payload }),

    signIn: (user: SessionUser) => withMintedSession(sessions().sessionCreator, user),

    async sessionState({ sid = "", id }: SessionUser): Promise<string> {
      const result = await sessions().sessionChecker(sid, id);
      return typeof result === "string" ? result : result.status;
    },
  };
}
