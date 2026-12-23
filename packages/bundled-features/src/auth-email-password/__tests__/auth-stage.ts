import { beforeAll, beforeEach } from "bun:test";
import { randomBytes } from "node:crypto";
import type { AuthRoutesConfig } from "@cosmicdrift/kumiko-framework/api";
import { configureEntityFieldEncryption } from "@cosmicdrift/kumiko-framework/db";
import type {
  FeatureDefinition,
  SessionUser,
  TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import {
  createTestEnvelopeCipher,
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
  storedTenant,
} from "../../__tests__/account-stage.ts";
import { identityFeatures } from "../../__tests__/feature-bundles.ts";
import { createChannelEmailFeature, createInMemoryTransport } from "../../channel-email/index.ts";
import { createConfigResolver } from "../../config/resolver.ts";
import { createDeliveryFeature, createDeliveryTestContext } from "../../delivery/index.ts";
import { createAuthEmailPasswordFeature } from "../feature.ts";
import { AuthErrors, AuthHandlers, AuthQueries } from "../web/constants.ts";
import { authMailRendererFeatures, seedAuthMailTemplates } from "./auth-mail-stack.ts";

export const REFUSED = `401 ${AuthErrors.invalidCredentials}`;

export const SIGNUP = { tokenTtlMinutes: 60, appUrl: "https://app.example.com/signup/complete" };
export const INVITE = { tokenTtlMinutes: 60, appUrl: "https://app.example.com/invite/accept" };
const SIGNUP_ROUTES = {
  requestHandler: AuthHandlers.signupRequest,
  confirmHandler: AuthHandlers.signupConfirm,
};
const INVITE_ROUTES = {
  acceptHandler: AuthHandlers.inviteAccept,
  acceptWithLoginHandler: AuthHandlers.inviteAcceptWithLogin,
  signupCompleteHandler: AuthHandlers.inviteSignupComplete,
  infoHandler: AuthQueries.inviteInfo,
};

export const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });
export const unusedEmail = () => `${crypto.randomUUID()}@example.com`;

export const mailsTo = <M extends { readonly to: string }>(mails: readonly M[], email: string) =>
  mails.filter(({ to }) => to === email);

/** `outcomeOf`, also for the /api/auth routes that answer a refusal as plain text. */
export async function answerOf(response: Response): Promise<string> {
  const { error } = await response.clone().json();
  return typeof error === "string" ? `${response.status} ${error}` : outcomeOf(response.clone());
}

/** The answers of `times` calls, one after the other. */
export async function answersInTurn(
  times: number,
  call: (attempt: number) => Promise<Response>,
): Promise<string[]> {
  const answers: string[] = [];
  for (let attempt = 0; attempt < times; attempt++) {
    answers.push(await answerOf(await call(attempt)));
  }
  return answers;
}

type StageOptions = Omit<TestStackOptions, "features" | "extraContext" | "authConfig"> & {
  /** `signup` and `invite` mount their /api/auth routes too. */
  readonly auth?: Parameters<typeof createAuthEmailPasswordFeature>[0];
  /** In place of config, user and tenant. */
  readonly identity?: FeatureDefinition[];
  readonly features?: FeatureDefinition[];
  /** Mounts mail delivery; what is sent is in `sentMails`, emptied before each test. */
  readonly mails?: boolean;
  readonly delivery?: Parameters<typeof createDeliveryTestContext>[1];
  readonly platformBrand?: Parameters<typeof authMailRendererFeatures>[0];
  readonly context?: Record<string, unknown>;
  readonly authConfig?: Partial<AuthRoutesConfig>;
};

/** Password sign-in on one stack, with the steps the tests share. */
export function authStackForSuite(stage: StageOptions = {}) {
  const { auth, identity, features, mails, delivery, platformBrand, context, ...rest } = stage;
  const { authConfig, ...options } = rest;
  const transport = createInMemoryTransport();
  const cipher = createTestEnvelopeCipher(randomBytes(32).toString("base64"));
  const mailFeatures = () => [
    ...authMailRendererFeatures(platformBrand),
    createDeliveryFeature(),
    createChannelEmailFeature({ transport, resolveEmail: async () => "unused@test.local" }),
  ];

  const stack = setupTestStackForSuite(() => {
    configureEntityFieldEncryption(cipher);
    return {
      ...options,
      features: [
        ...(identity ?? identityFeatures()),
        ...(mails ? mailFeatures() : []),
        ...(features ?? []),
        createAuthEmailPasswordFeature(auth),
      ],
      extraContext: (deps) => ({
        ...(mails && createDeliveryTestContext(deps, delivery)),
        configResolver: createConfigResolver({ cipher }),
        configEncryption: cipher,
        ...context,
      }),
      authConfig: {
        membershipQuery: "tenant:query:memberships",
        loginHandler: AuthHandlers.login,
        loginErrorStatusMap: {
          [AuthErrors.invalidCredentials]: 401,
          [AuthErrors.noMembership]: 403,
          [AuthErrors.accountLocked]: 423,
        },
        ...(auth?.signup && { signup: SIGNUP_ROUTES }),
        ...(auth?.invite && { invite: INVITE_ROUTES }),
        ...authConfig,
      },
    };
  });
  if (mails) beforeAll(() => seedAuthMailTemplates(stack));
  beforeEach(() => {
    transport.sent.length = 0;
  });

  const post = (path: string, payload: object) =>
    postAnonymously(stack, `/api/auth/${path}`, payload);
  const login = (email: string, password = PASSWORD) => post("login", { email, password });

  function mailed(pattern: RegExp): string {
    const found = pattern.exec(transport.sent.at(-1)?.text ?? "")?.[1];
    if (found === undefined) throw new Error(`the last mail has nothing like ${pattern}`);
    return decodeURIComponent(found);
  }
  /** The token in the link of the last mail. */
  const mailedToken = () => mailed(/[?&]token=([^&"'<\s\]]+)/);

  /** The token of the one mail that `call` sends; it never reads an older one. */
  async function tokenMailedBy(call: () => Promise<Response>): Promise<string> {
    const before = transport.sent.length;
    const answer = await answerOf(await call());
    const sent = transport.sent.length - before;
    if (answer !== "200" || sent !== 1) throw new Error(`answered ${answer}, sent ${sent} mails`);
    return mailedToken();
  }

  return {
    stack,
    sentMails: transport.sent,
    post,
    login,
    mailedToken,
    /** The six digits in the last mail. */
    mailedCode: () => mailed(/\b(\d{6})\b/),

    /** Requests a signup; the token is that of its activation link. */
    signupToken: (email: string, choices: object = {}) =>
      tokenMailedBy(() => post("signup-request", { email, ...choices })),

    /** What an anonymous visitor learns about the signup. */
    async signupStatus() {
      const type = "auth-email-password:query:signup-registration-status";
      const response = await postAnonymously(stack, "/api/query", { type, payload: {} });
      return (await response.json()).data;
    },

    /** Invites into the tenant of `inviter`; the token is that of the mailed link. */
    inviteToken: (inviter: SessionUser, email: string, role: string) =>
      tokenMailedBy(() => stack.http.write(AuthHandlers.inviteCreate, { email, role }, inviter)),

    acceptInvitation: async (user: SessionUser, token: string) =>
      stack.http.raw(
        "POST",
        "/api/auth/invite-accept",
        { token },
        bearer(await stack.jwt.sign(user)),
      ),

    accountInNewTenant: async (options: AccountOptions = {}) =>
      storedAccount(stack, { tenants: [await storedTenant(stack)], ...options }),

    /** A login that has to succeed. */
    async signIn({ email }: Pick<Account, "email">, password?: string) {
      const response = await login(email, password);
      const { isSuccess, token, user } = await response.json();
      if (response.status !== 200 || isSuccess !== true || typeof token !== "string") {
        throw new Error(`login of ${email} answered ${response.status} without a session`);
      }
      return { token, user, claims: await stack.jwt.verify(token) };
    },

    switchTenant: (token: string, tenantId: TenantId) =>
      stack.http.raw("POST", "/api/auth/switch-tenant", { tenantId }, bearer(token)),
  };
}
