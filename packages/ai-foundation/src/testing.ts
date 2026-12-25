// Test and demo entry (package subpath `./testing`), kept out of the main barrel; also hosts the mock LLM provider feature that sample apps mount.
import { afterAll, beforeAll } from "bun:test";
import { randomBytes } from "node:crypto";
import {
  createConfigAccessorFactory,
  createConfigResolver,
} from "@cosmicdrift/kumiko-bundled-features/config";
import { createSecretsContext } from "@cosmicdrift/kumiko-bundled-features/secrets";
import type { DbConnection } from "@cosmicdrift/kumiko-framework/db";
import { type Registry, resolveAgentExposure } from "@cosmicdrift/kumiko-framework/engine";
import {
  createEnvelopeCipher,
  createEnvMasterKeyProvider,
} from "@cosmicdrift/kumiko-framework/secrets";
import { ALLOWED_PRIVATE_ENDPOINTS_ENV } from "./providers/private-endpoints.ts";
import { ALLOW_LOOPBACK_ENDPOINTS_ENV } from "./providers/provider-credentials.ts";

// bun runs all test files of a run in one process, so the caller must call the returned
// function (afterAll) to put the previous value back.
function setEnv(name: string, value: string | undefined): () => void {
  const previous = process.env[name];
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
  return () => {
    if (previous === undefined) delete process.env[name];
    else process.env[name] = previous;
  };
}

export function enableLoopbackEndpoints(): () => void {
  return setEnv(ALLOW_LOOPBACK_ENDPOINTS_ENV, "true");
}

/** Opts the whole test file into loopback endpoints and restores the previous value afterwards. */
export function useLoopbackEndpointOptIn(): void {
  let restore: (() => void) | undefined;
  beforeAll(() => {
    restore = enableLoopbackEndpoints();
  });
  afterAll(() => restore?.());
}

/** Sets the opt-in env for one test (`undefined` clears it); the returned function restores it. */
export function withLoopbackOptIn(value: "true" | "false" | undefined): () => void {
  return setEnv(ALLOW_LOOPBACK_ENDPOINTS_ENV, value);
}

/** Sets the allowed private origins env for one test (`undefined` clears it); the returned function restores it. */
export function withAllowedPrivateEndpoints(value: string | undefined): () => void {
  return setEnv(ALLOWED_PRIVATE_ENDPOINTS_ENV, value);
}

function randomMasterKeyProvider() {
  return createEnvMasterKeyProvider({
    env: {
      KUMIKO_SECRETS_MASTER_KEY_V1: randomBytes(32).toString("base64"),
      KUMIKO_SECRETS_MASTER_KEY_CURRENT_VERSION: "1",
    },
  });
}

/** Stack options that wire encrypted config and tenant secrets, with fresh random keys per call. */
export function createConfigAndSecretsTestContext() {
  const cipher = createEnvelopeCipher(randomMasterKeyProvider(), {});
  const resolver = createConfigResolver({ cipher });
  const masterKeyProvider = randomMasterKeyProvider();
  return {
    stackOptions: {
      includeBundled: false,
      masterKeyProvider,
      extraContext: ({ db, registry }: { db: DbConnection; registry: Registry }) => ({
        configResolver: resolver,
        configEncryption: cipher,
        configAccessorFactory: createConfigAccessorFactory(registry, resolver),
        secrets: createSecretsContext({ db, registry, masterKeyProvider }),
      }),
    },
  };
}

/** Agent exposure of a handler looked up on a feature; fails loudly when the handler name is wrong. */
export function resolveRegisteredAgentExposure(
  def: Parameters<typeof resolveAgentExposure>[0] | undefined,
  kind: "query" | "write",
) {
  if (def === undefined) throw new Error("handler is not registered on the feature");
  return resolveAgentExposure(def, kind);
}

export {
  buildE2eScriptAiResponseRoute,
  E2E_SCRIPT_AI_RESPONSE_PATH,
} from "./e2e-script-ai-response-route.ts";
export {
  type AiProviderMockOptions,
  aiProviderMockFeature,
  createAiProviderMockFeature,
  DEFAULT_MOCK_TRANSCRIPTION_TEXT,
  getMockProvider,
  MOCK_MODEL,
} from "./mock-provider-feature.ts";
export { MockProviderHttpError, type MockRequestCondition } from "./providers/mock.ts";

/** A fetch built from a plain handler, with the `preconnect` member the runtime's fetch type carries. */
export function fetchStub(
  handler: (url: string, init?: RequestInit) => Promise<Response> | Response,
) {
  return Object.assign(
    async (input: string | URL | Request, init?: RequestInit) =>
      handler(String(input instanceof Request ? input.url : input), init),
    {
      preconnect: () => {},
    },
  );
}
