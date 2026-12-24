import { afterAll, beforeAll } from "bun:test";
import { tenantMembershipsTable } from "@cosmicdrift/kumiko-bundled-features/tenant";
import { type KumikoServerHandle, runDevApp } from "@cosmicdrift/kumiko-dev-server";
import { createE2eSeedRoutes } from "@cosmicdrift/kumiko-dev-server/testing";
import {
  buildEntityTable,
  type fetchOne,
  selectMany,
  type WhereObject,
} from "@cosmicdrift/kumiko-framework/db";
import {
  createEntity,
  createTextField,
  defineEntityCreateHandler,
  defineEntityUpdateHandler,
  defineFeature,
  type FeatureDefinition,
} from "@cosmicdrift/kumiko-framework/engine";
import { type APIRequestContext, request as playwrightRequest } from "@playwright/test";
import * as z from "zod";
import {
  CLIENT_IP_HEADER,
  createHttpApi,
  loginViaApi,
  syntheticClientIpFor,
} from "../e2e/auth-kit";
import {
  PLAYWRIGHT_DEMO_ENV,
  SEED_ENABLE_ENV,
  SEED_ROUTES,
  SEED_TOKEN_ENV,
  SEED_TOKEN_HEADER,
} from "../e2e/constants";
import { seedTenantResponseSchema, seedUserResponseSchema } from "../e2e/seed-contract";
import type { E2eSeedRoutesOptions } from "../e2e/seed-route";
import {
  type ProvideSeedTenantDeps,
  provideSeedTenant,
  type SeedTenantFixture,
} from "../e2e/seeded-tenant-fixture";
import { freeLoopbackPort } from "../helpers/free-loopback-port.ts";
import { withEnvForSuite } from "../helpers/with-env.ts";

const noteEntity = createEntity({
  name: "note",
  table: "read_testing_notes",
  fields: {
    title: createTextField({ required: true, personal: false, reason: "test_fixture" }),
  },
});
export const noteTable = buildEntityTable(noteEntity);

export const NOTE_CREATE = "testing-notes:write:note:create";
export const NOTE_UPDATE = "testing-notes:write:note:update";
export const NOTE_LIST = "testing-notes:query:list";

// SystemAdmin: the seed routes' extraSeeders write as the tenant's system user.
const noteWriteAccess = { roles: ["TenantAdmin", "Member", "Reviewer", "SystemAdmin"] };

export const noteFeature = defineFeature("testing-notes", (r) => {
  r.entity(noteEntity);
  r.writeHandler(defineEntityCreateHandler("note", noteEntity, { access: noteWriteAccess }));
  r.writeHandler(defineEntityUpdateHandler("note", noteEntity, { access: noteWriteAccess }));
  r.queryHandler({
    name: "list",
    schema: z.object({}),
    access: { roles: ["TenantAdmin", "Member", "Reviewer"] },
    handler: async (_query, ctx) => {
      const rows = await selectMany(ctx.db, noteTable);
      return rows.map((row) => String(row["title"]));
    },
  });
});

const SEED_TOKEN = "testing-package-seed-token";

const ADMIN = {
  email: "seeded-app-admin@example.test",
  password: "seeded-app-admin-pw-1234",
  displayName: "Admin",
  memberships: [],
};

type Credentials = { readonly email: string; readonly password: string };

// One runDevApp with mounted seed routes for the enclosing describe block. Tests share it, so each
// one seeds its own tenants.
export function seededAppForSuite(
  features: readonly FeatureDefinition[] = [noteFeature],
  seedRoutes: E2eSeedRoutesOptions = {},
) {
  withEnvForSuite({
    JWT_SECRET: PLAYWRIGHT_DEMO_ENV.JWT_SECRET,
    KUMIKO_SECRETS_MASTER_KEY_V1: PLAYWRIGHT_DEMO_ENV.KUMIKO_SECRETS_MASTER_KEY_V1,
    KUMIKO_SECRETS_MASTER_KEY_CURRENT_VERSION: "1",
    [SEED_ENABLE_ENV]: "1",
    [SEED_TOKEN_ENV]: SEED_TOKEN,
  });
  let handle: KumikoServerHandle | undefined;
  const contexts: APIRequestContext[] = [];

  beforeAll(async () => {
    handle = await runDevApp({
      features,
      port: await freeLoopbackPort(),
      auth: { admin: ADMIN },
      extraRoutes: createE2eSeedRoutes(seedRoutes),
    });
  });
  afterAll(async () => {
    await Promise.all(contexts.map((context) => context.dispose()));
    await handle?.stop();
  });

  function running(): KumikoServerHandle {
    if (handle === undefined) throw new Error("the app has not booted yet");
    return handle;
  }

  function baseURL(): string {
    const port = running().server?.port;
    if (port === undefined) throw new Error("runDevApp did not open a socket under Bun");
    return `http://localhost:${port}`;
  }

  async function newContext(extraHTTPHeaders?: Record<string, string>) {
    const context = await playwrightRequest.newContext({
      baseURL: baseURL(),
      ...(extraHTTPHeaders && { extraHTTPHeaders }),
    });
    contexts.push(context);
    return context;
  }

  async function newLoggedInContext(user: Credentials, headers?: Record<string, string>) {
    const context = await newContext(headers);
    await loginViaApi(context, user);
    return context;
  }

  // `token: null` sends no seed token at all; no `body` sends an empty one.
  function request(
    method: "GET" | "POST",
    path: string,
    { body, token = SEED_TOKEN }: { body?: unknown; token?: string | null } = {},
  ) {
    return running().fetch(
      new Request(`http://localhost${path}`, {
        method,
        headers: {
          "content-type": "application/json",
          ...(token !== null && { [SEED_TOKEN_HEADER]: token }),
        },
        ...(body !== undefined && { body: JSON.stringify(body) }),
      }),
    );
  }

  const post = (path: string, body: unknown, token?: string | null) =>
    request("POST", path, { body, ...(token !== undefined && { token }) });

  async function postOk<Schema extends z.ZodType>(path: string, body: unknown, schema: Schema) {
    const response = await post(path, body);
    if (response.status !== 200) {
      throw new Error(`${path}: ${response.status} ${await response.text()}`);
    }
    return schema.parse(await response.json());
  }

  return {
    get stack() {
      return running().stack;
    },
    request,
    post,
    newContext,
    newLoggedInContext,
    seedTenant: (body: unknown = {}) =>
      postOk(SEED_ROUTES.seedTenant, body, seedTenantResponseSchema),
    seedUser: (body: { tenantId: string; roles: readonly string[]; [key: string]: unknown }) =>
      postOk(SEED_ROUTES.seedUser, body, seedUserResponseSchema),
    apiOf: async (user: Credentials) => createHttpApi(await newLoggedInContext(user)),
    // Own client address per account: the login route also limits attempts per address.
    login: ({ email, password }: Credentials) =>
      running().fetch(
        new Request("http://localhost/api/auth/login", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            [CLIENT_IP_HEADER]: syntheticClientIpFor(email),
          },
          body: JSON.stringify({ email, password }),
        }),
      ),
    // The Playwright `seedTenant` fixture against this app; `browserRequest` stands in for the
    // browser's cookie jar.
    withSeedFixture: async (
      run: (seedTenant: SeedTenantFixture, browserRequest: APIRequestContext) => Promise<void>,
    ): Promise<void> => {
      const browserRequest = await newContext();
      let ran = false;
      await provideSeedTenant(
        {
          request: await newContext(),
          // @cast-boundary engine-bridge — the fixture only reads context.request and playwright.request.newContext
          context: { request: browserRequest } as unknown as ProvideSeedTenantDeps["context"],
          playwright: {
            request: playwrightRequest,
          } as unknown as ProvideSeedTenantDeps["playwright"],
          baseURL: baseURL(),
        },
        async (seedTenant) => {
          await run(seedTenant, browserRequest);
          ran = true;
        },
      );
      if (!ran) throw new Error("provideSeedTenant never handed out the fixture");
    },
  };
}

// The role list of every matching membership row.
export async function membershipRoles(
  db: Parameters<typeof fetchOne>[0],
  where: WhereObject,
): Promise<unknown[]> {
  const rows = await selectMany<{ roles: string }>(db, tenantMembershipsTable, where);
  return rows.map((row) => JSON.parse(row.roles));
}
