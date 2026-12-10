// The credentials-change race of login-with-code: a change that lands while the code is being
// checked must refuse the login. That needs a clock that moves between the start of the handler
// and the end of the code check, so the code verifier is replaced by a module mock.

import { afterEach, describe, expect, setSystemTime, test } from "bun:test";
import { fileURLToPath } from "node:url";
import type { HandlerContext } from "@cosmicdrift/kumiko-framework/engine";
import { mockModuleForFile } from "@cosmicdrift/kumiko-testing/helpers/mock-module";
import type { Redis } from "ioredis";
import { markCredentialsChanged } from "../../shared/credentials-epoch.ts";
import { invalidCredentials } from "../errors.ts";
import { createLoginWithCodeHandler } from "../handlers/login-with-code.write.ts";
import * as realLoginCodeStore from "../login-code-store.ts";

const USER_ID = "00000000-0000-4000-8000-0000000000aa";
const TENANT_ID = "00000000-0000-4000-8000-000000000001";

function inMemoryRedis(): Redis {
  const values = new Map<string, string>();
  const store = {
    get: async (key: string) => values.get(key) ?? null,
    set: async (key: string, value: string) => {
      values.set(key, value);
      return "OK";
    },
  };
  return store as unknown as Redis; // @cast-boundary test-double
}

function handlerContext(redis: Redis): HandlerContext {
  const ctx = {
    services: { redis },
    dispatch: {
      queryAs: async (_user: unknown, name: string) =>
        name.endsWith("find-for-auth")
          ? { id: USER_ID, emailVerified: true, status: "active" }
          : [{ tenantId: TENANT_ID, roles: ["User"] }],
    },
    auth: {
      resolveActiveMembership: async () => ({
        kind: "active",
        membership: { tenantId: TENANT_ID, roles: ["User"] },
      }),
    },
  };
  return ctx as unknown as HandlerContext; // @cast-boundary test-double
}

let codeCheck: () => Promise<{ ok: true; subject: string }> = async () => ({
  ok: true,
  subject: USER_ID,
});

mockModuleForFile(
  fileURLToPath(new URL("../login-code-store.ts", import.meta.url)),
  realLoginCodeStore,
  { verifyLoginCode: () => codeCheck() },
);

afterEach(() => setSystemTime());

describe("login-with-code credentials-change race", () => {
  test("a credentials change during the code check refuses the login", async () => {
    const redis = inMemoryRedis();
    codeCheck = async () => {
      await markCredentialsChanged(redis, USER_ID, Date.now());
      setSystemTime(Date.now() + 50);
      return { ok: true, subject: USER_ID };
    };
    const handler = createLoginWithCodeHandler();

    const result = await handler.handler(
      { payload: { requestId: "request", code: "123456" } } as never,
      handlerContext(redis),
    );

    expect(result).toEqual(invalidCredentials());
  });
});
