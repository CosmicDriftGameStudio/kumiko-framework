import { beforeAll, beforeEach } from "bun:test";
import { randomBytes } from "node:crypto";
import type { AuthRoutesConfig } from "@cosmicdrift/kumiko-framework/api";
import { configureEntityFieldEncryption } from "@cosmicdrift/kumiko-framework/db";
import type { FeatureDefinition, TenantId } from "@cosmicdrift/kumiko-framework/engine";
import {
  createTestEnvelopeCipher,
  outcomeOf,
  setupTestStackForSuite,
} from "@cosmicdrift/kumiko-testing/helpers";
import type { TestStackOptions } from "@cosmicdrift/kumiko-testing/stack";
import { type Account, PASSWORD, postAnonymously } from "../../__tests__/account-stage.ts";
import { identityFeatures } from "../../__tests__/feature-bundles.ts";
import { createChannelEmailFeature, createInMemoryTransport } from "../../channel-email/index.ts";
import { createConfigResolver } from "../../config/resolver.ts";
import { createDeliveryFeature, createDeliveryTestContext } from "../../delivery/index.ts";
import { createAuthEmailPasswordFeature } from "../feature.ts";
import { AuthErrors, AuthHandlers } from "../web/constants.ts";
import { authMailRendererFeatures, seedAuthMailTemplates } from "./auth-mail-stack.ts";

export const REFUSED = `401 ${AuthErrors.invalidCredentials}`;

export const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });
export const unusedEmail = () => `${crypto.randomUUID()}@example.com`;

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
  readonly auth?: Parameters<typeof createAuthEmailPasswordFeature>[0];
  /** In place of config, user and tenant. */
  readonly identity?: FeatureDefinition[];
  readonly features?: FeatureDefinition[];
  /** Mounts mail delivery; what is sent is in `sentMails`, emptied before each test. */
  readonly mails?: boolean;
  readonly platformBrand?: Parameters<typeof authMailRendererFeatures>[0];
  readonly context?: Record<string, unknown>;
  readonly authConfig?: Partial<AuthRoutesConfig>;
};

/** Password sign-in on one stack, with the steps the tests share. */
export function authStackForSuite(stage: StageOptions = {}) {
  const { auth, identity, features, mails, platformBrand, context, authConfig, ...options } = stage;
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
        ...(mails && createDeliveryTestContext(deps)),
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
        ...authConfig,
      },
    };
  });
  if (mails) beforeAll(() => seedAuthMailTemplates(stack));
  beforeEach(() => {
    transport.sent.length = 0;
  });

  const login = (email: string, password = PASSWORD) =>
    postAnonymously(stack, "/api/auth/login", { email, password });

  return {
    stack,
    sentMails: transport.sent,
    login,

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

    /** The token in the link of the last mail. */
    mailedToken(): string {
      const token = /[?&]token=([^&"'<\s\]]+)/.exec(transport.sent.at(-1)?.text ?? "")?.[1];
      if (token === undefined) throw new Error("the last mail carries no token link");
      return decodeURIComponent(token);
    },
  };
}
