// r.signatureRoute: the feature brings the route, verify() is its only authentication, and it
// reaches no handler outside its allowlist.

import { describe, expect, test } from "bun:test";
import { probeWriteHandler, setupTestStackForSuite } from "@cosmicdrift/kumiko-testing/helpers";
import type { FeatureRegistrar } from "@cosmicdrift/kumiko-types/feature-registrar";
import * as z from "zod";
import { validateBoot } from "../../engine/boot-validator/index.ts";
import { createRegistry, defineFeature, SYSTEM_ROLE } from "../../engine/index.ts";
import { ExtraRouteRejection, signatureRoute } from "../extra-route.ts";
import { withFeatureSignatureRoutes } from "../server-signature-routes.ts";
import { send, TENANT } from "./api-stage.ts";

const PATH = "/api/hooks/provider";
const SIGNED = { "x-signature": "valid" };
const AS_SYSTEM = { as: "system", tenantId: TENANT } as const;
const systemDispatch = { reason: "Test route", allow: ["hooks:write:record"] };

let recorded = 0;
let unlisted = 0;

const route = {
  method: "POST",
  path: PATH,
  systemDispatch,
  verify: async ({ headers }: { headers: Readonly<Record<string, string>> }) => {
    if (headers["x-signature"] !== "valid") {
      throw new ExtraRouteRejection(401, { error: { code: "bad_signature" } });
    }
    return {};
  },
} as const;

const feature = defineFeature("hooks", (r) => {
  const none = z.object({});
  r.writeHandler({
    ...probeWriteHandler("record", none, async () => ({ runs: ++recorded }), [SYSTEM_ROLE]),
    dispatchOnly: true,
  });
  r.writeHandler({
    ...probeWriteHandler("unlisted", none, async () => ({ runs: ++unlisted }), [SYSTEM_ROLE]),
    dispatchOnly: true,
  });
  r.signatureRoute({
    ...route,
    handler: async (c, _verified, { dispatch }) =>
      c.json(await dispatch.write("hooks:write:record", {}, AS_SYSTEM)),
  });
  r.signatureRoute({
    ...route,
    path: "/api/hooks/overreach",
    handler: async (c, _verified, { dispatch }) =>
      c.json(await dispatch.write("hooks:write:unlisted", {}, AS_SYSTEM)),
  });
});

const stack = setupTestStackForSuite(() => ({ features: [feature] }));

const post = (path: string, headers: Record<string, string> = {}) =>
  send(stack, `POST ${path}`, { headers, body: {} });

describe("a signature route of a feature", () => {
  test("serves a signed request without login and without extraRoutes", async () => {
    const before = recorded;

    expect((await post(PATH, SIGNED)).status).toBe(200);
    expect(recorded).toBe(before + 1);
  });

  test("writes nothing when verify refuses", async () => {
    const before = recorded;

    expect((await post(PATH, { "x-signature": "forged" })).status).toBe(401);
    expect(recorded).toBe(before);
  });

  test("leaves the write API behind the login", async () => {
    const response = await send(stack, "POST /api/write", {
      body: { type: "hooks:write:record", payload: {} },
    });

    expect(response.status).toBe(401);
  });

  test("cannot run a handler outside its allowlist", async () => {
    expect((await post("/api/hooks/overreach", SIGNED)).status).toBe(500);
    expect(unlisted).toBe(0);
  });
});

type Declared = Parameters<FeatureRegistrar["signatureRoute"]>[0];

const hooks = (name: string, changed: Partial<Declared> = {}) =>
  defineFeature(name, (r) => {
    r.signatureRoute({ ...route, handler: (c) => c.body(null, 200), ...changed });
  });

const noWiring = () => {
  throw new Error("not reached");
};
const mount = (
  features: Parameters<typeof createRegistry>[0],
  extraRoutes: Parameters<typeof withFeatureSignatureRoutes>[0]["extraRoutes"] = [],
) => withFeatureSignatureRoutes({ registry: createRegistry(features), extraRoutes }, noWiring);

describe("boot errors", () => {
  test("two features on one method and path", () => {
    expect(() => mount([hooks("first"), hooks("second")])).toThrow("already taken");
  });

  test("an extraRoute of the app on the same path names the way out", () => {
    const own = signatureRoute<unknown>({
      method: "POST",
      path: PATH,
      entry: "signature",
      verify: async () => ({}),
      handler: (c) => c.body(null, 200),
    });

    expect(() => mount([hooks("first")], [own])).toThrow("remove it from extraRoutes");
  });

  test("an httpRoute on the same path", () => {
    const web = defineFeature("web", (r) => {
      r.httpRoute({
        method: "POST",
        path: "/hooks/in",
        anonymous: true,
        handler: (c) => c.body(null, 200),
      });
    });

    expect(() => mount([web, hooks("first", { path: "/hooks/:name" })])).toThrow("already taken");
  });

  test.each(["/api/write", "/api/auth/login", "/api/:anything"])(
    "a path that takes over %s",
    (path) => {
      expect(() => mount([hooks("first", { path })])).toThrow();
    },
  );

  test.each(["/api/hooks/:id", "/api/hooks/*", "hooks"])("the path %s", (path) => {
    expect(() => hooks("first", { path })).toThrow("needs a path");
  });

  test("an empty allowlist", () => {
    expect(() => hooks("first", { systemDispatch: { reason: "why", allow: [] } })).toThrow(
      "systemDispatch",
    );
  });

  test("a missing verify", () => {
    expect(() => hooks("first", { verify: undefined })).toThrow("verify()");
  });

  test("an allowed handler that does not exist", () => {
    expect(() => validateBoot([hooks("first")])).toThrow("hooks:write:record");
  });
});
