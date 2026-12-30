import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  AuthErrors,
  AuthHandlers,
  createAuthEmailPasswordFeature,
} from "@cosmicdrift/kumiko-bundled-features/auth-email-password";
import { seedUserWithPassword } from "@cosmicdrift/kumiko-bundled-features/auth-email-password/seeding";
import {
  configValuesTable,
  createConfigFeature,
} from "@cosmicdrift/kumiko-bundled-features/config";
import {
  createTenantFeature,
  tenantMembershipsTable,
} from "@cosmicdrift/kumiko-bundled-features/tenant";
import { seedTenantMembership } from "@cosmicdrift/kumiko-bundled-features/tenant/seeding";
import { createUserFeature } from "@cosmicdrift/kumiko-bundled-features/user";
import { configureEntityFieldEncryption } from "@cosmicdrift/kumiko-framework/db";
import { testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { createTestEnvelopeCipher } from "@cosmicdrift/kumiko-testing/helpers";
import {
  setupTestStack,
  type TestStack,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";
import { createKumikoClient } from "../client";
import { notesFeature } from "../feature";

const EMAIL = "ada@example.com";
const PASSWORD = "throwaway-password-1";

let stack: TestStack;

beforeAll(async () => {
  configureEntityFieldEncryption(createTestEnvelopeCipher());
  stack = await setupTestStack({
    features: [
      createConfigFeature(),
      createUserFeature(),
      createTenantFeature(),
      createAuthEmailPasswordFeature(),
      notesFeature,
    ],
    authConfig: {
      membershipQuery: "tenant:query:memberships",
      loginHandler: AuthHandlers.login,
      loginErrorStatusMap: { [AuthErrors.invalidCredentials]: 401 },
    },
  });
  await unsafePushTables(stack.db, { configValuesTable, tenantMembershipsTable });
  const { id } = await seedUserWithPassword(stack.db, {
    email: EMAIL,
    password: PASSWORD,
    displayName: "Ada",
    emailVerified: true,
  });
  await seedTenantMembership(stack.db, { userId: id, tenantId: testTenantId(1), roles: ["User"] });
});

afterAll(async () => {
  await stack.cleanup();
  configureEntityFieldEncryption(undefined);
});

// Plays the browser: keeps the cookies the server sets and sends them back.
function browser() {
  const jar = new Map<string, string>();
  const cookies = () => [...jar].map(([name, value]) => `${name}=${value}`).join("; ");
  const send = async (path: string, init: RequestInit) => {
    const headers = new Headers(init.headers);
    headers.set("Cookie", cookies());
    const response = await stack.app.request(`/api/${path}`, { ...init, headers });
    for (const cookie of response.headers.getSetCookie()) {
      const [pair = ""] = cookie.split(";");
      const split = pair.indexOf("=");
      const name = pair.slice(0, split);
      if (/max-age=0/i.test(cookie)) jar.delete(name);
      else jar.set(name, pair.slice(split + 1));
    }
    return response;
  };
  return { send, cookies };
}

describe("own frontend client", () => {
  test("signs in, writes and reads back", async () => {
    const { send, cookies } = browser();
    const client = createKumikoClient(send, cookies);
    await client.login(EMAIL, PASSWORD);
    await client.write("notes:write:note:add", { text: "hello" });
    expect(await client.query<object[]>("notes:query:note:list", {})).toMatchObject([
      { text: "hello" },
    ]);
  });

  test("a write without the CSRF header is rejected", async () => {
    const { send, cookies } = browser();
    await createKumikoClient(send, cookies).login(EMAIL, PASSWORD);
    const withoutToken = createKumikoClient(send, () => "");
    await expect(withoutToken.write("notes:write:note:add", { text: "nope" })).rejects.toThrow(
      "403",
    );
  });
});
