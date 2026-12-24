// The wire format of errors: every KumikoError class comes back with the status, code, i18nKey and
// details that the client SDK and the docs promise. Changing the contract starts here.

import { expect, test } from "bun:test";
import { setupTestStackForSuite, withEnv } from "@cosmicdrift/kumiko-testing/helpers";
import * as z from "zod";
import { requiredText } from "../db/__tests__/db-stage.ts";
import {
  createEntity,
  defineFeature,
  type SessionUser,
  type WriteHandlerDef,
} from "../engine/index.ts";
import {
  AccessDeniedError,
  ConflictError,
  InternalError,
  NotFoundError,
  UnprocessableError,
  writeFailure,
} from "../errors/index.ts";
import { TestUsers } from "../seeding/seed-users.ts";
import { entityOverHttp } from "./framework-stage.ts";

const access = { roles: ["Admin"] };
const itemEntity = createEntity({
  name: "item",
  table: "errctr_items",
  fields: { name: requiredText },
});
const raising = (name: string, handler: WriteHandlerDef["handler"]): WriteHandlerDef => ({
  name: `item:${name}`,
  schema: z.object({}),
  access,
  handler,
});

const feature = defineFeature("errctr", (r) => {
  r.crud(itemEntity, { write: { access }, read: { access } });
  r.writeHandler({
    name: "item:strict",
    schema: z.object({ name: z.string().min(3) }),
    handler: async () => writeFailure(new UnprocessableError("unreachable")),
    access,
  });
  r.hook({
    type: "validation",
    target: "item:create",
    handler: ({ name }) =>
      name === "forbidden" ? [{ field: "name", error: "name_is_forbidden" }] : null,
  });
  r.writeHandler(
    raising("conflict", async () =>
      writeFailure(
        new ConflictError({
          message: "would leave dangling references",
          i18nKey: "errctr.errors.dependencyConflict",
          details: { reason: "has_dependencies", blocker: "order" },
        }),
      ),
    ),
  );
  r.writeHandler(
    raising("unprocessable", async () =>
      writeFailure(
        new UnprocessableError("already_fulfilled", {
          i18nKey: "errctr.errors.alreadyFulfilled",
          details: { stage: "ship" },
        }),
      ),
    ),
  );
  r.writeHandler(
    raising("deny", async () =>
      writeFailure(
        new AccessDeniedError({
          message: "manual access deny",
          details: { reason: "manual_deny" },
        }),
      ),
    ),
  );
  r.writeHandler(
    raising("boom", async () => {
      throw new TypeError("cannot_read_prop");
    }),
  );
  r.writeHandler(
    raising("internal", async () =>
      writeFailure(
        new InternalError({
          message: "ledger_config_key_missing",
          i18nParams: { configKey: "ledger_config_key_missing" },
        }),
      ),
    ),
  );
  r.writeHandler(
    raising("caused", async () => {
      throw new ConflictError({
        message: "conflict caused by upstream",
        i18nKey: "errctr.errors.upstream",
        details: { reason: "upstream_blew_up" },
        cause: new Error("upstream_service_blew_up"),
      });
    }),
  );
  r.queryHandler({
    name: "item:missing",
    schema: z.object({ id: z.uuid() }),
    handler: async ({ payload }) => {
      throw new NotFoundError("item", payload.id);
    },
    access,
  });
});

const { admin, user: member } = TestUsers;
const stack = setupTestStackForSuite(() => ({ features: [feature] }));
const items = entityOverHttp(stack, "errctr", "item");

/** Checks what holds for every error, whatever its class, and answers with status and error. */
async function errorOf(response: Response) {
  const { error } = await response.json();
  expect(error.code).toMatch(/./);
  expect(error.i18nKey).toMatch(/^[a-z]/);
  expect(error.message).toBeString();
  expect(error.timestamp).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  // Written now, not copied from anywhere.
  expect(Math.abs(Date.now() - Date.parse(error.timestamp))).toBeLessThan(10_000);
  expect(error).not.toHaveProperty("cause");
  expect(error).not.toHaveProperty("stack");
  return { status: response.status, error };
}

const MISSING_ID = "00000000-0000-4000-8000-000000000999";
const write = (verb: string, payload: unknown = {}, user: SessionUser = admin) =>
  stack.http.write(`errctr:write:item:${verb}`, payload, user);

test.each([
  {
    raised: "ValidationError of the schema",
    answer: () => write("strict", { name: "x" }),
    status: 400,
    error: {
      code: "validation_error",
      details: {
        fields: [{ path: "name", code: "too_small", i18nKey: "errors.validation.too_small" }],
      },
    },
  },
  {
    raised: "ValidationError of a hook",
    answer: () => write("create", { name: "forbidden" }),
    status: 400,
    error: {
      code: "validation_error",
      details: { fields: [{ path: "name", code: "name_is_forbidden" }] },
    },
  },
  {
    raised: "AccessDeniedError of a handler",
    answer: () => write("deny"),
    status: 403,
    error: { code: "access_denied", details: { reason: "manual_deny" } },
  },
  {
    raised: "AccessDeniedError of the role check",
    answer: () => write("create", { name: "x" }, member),
    status: 403,
    error: { code: "access_denied" },
  },
  {
    raised: "NotFoundError thrown by a query",
    answer: () => stack.http.query("errctr:query:item:missing", { id: MISSING_ID }, admin),
    status: 404,
    error: {
      code: "not_found",
      details: { reason: "item_not_found", entity: "item", id: MISSING_ID },
    },
  },
  {
    raised: "NotFoundError for an unknown handler",
    answer: () => write("nope"),
    status: 404,
    error: {
      code: "not_found",
      details: { entity: "handler", id: "errctr:write:item:nope" },
    },
  },
  {
    raised: "ConflictError",
    answer: () => write("conflict"),
    status: 409,
    error: {
      code: "conflict",
      i18nKey: "errctr.errors.dependencyConflict",
      details: { reason: "has_dependencies", blocker: "order" },
    },
  },
  {
    raised: "UnprocessableError",
    answer: () => write("unprocessable"),
    status: 422,
    error: {
      code: "unprocessable",
      i18nKey: "errctr.errors.alreadyFulfilled",
      details: { reason: "already_fulfilled", stage: "ship" },
    },
  },
])("$raised answers $status $error.code", async ({ answer, status, error }) => {
  expect(await errorOf(await answer())).toMatchObject({ status, error });
});

test("VersionConflictError answers 409 with both versions", async () => {
  const row = await items.create({ name: "Widget" });
  await items.update(row, { name: "Widget v2" });
  const stale = { ...row, changes: { name: "Widget stale" } };
  expect(await errorOf(await write("update", stale))).toMatchObject({
    status: 409,
    error: {
      code: "version_conflict",
      details: { entityId: row.id, expectedVersion: 1, currentVersion: 2 },
    },
  });
  expect(await items.detail(row.id)).toMatchObject({ name: "Widget v2", version: 2 });
});

test("an unexpected error answers 500; only development names its cause", async () => {
  const development = await errorOf(await write("boom"));
  expect(development).toMatchObject({
    status: 500,
    error: {
      code: "internal_error",
      details: { causeName: "TypeError", causeMessage: "cannot_read_prop" },
    },
  });
  expect(development.error.message).not.toContain("cannot_read_prop");

  const production = await withEnv({ NODE_ENV: "production" }, async () =>
    errorOf(await write("boom")),
  );
  expect(production).toMatchObject({ status: 500, error: { code: "internal_error" } });
  expect(production.error).not.toHaveProperty("details");
  expect(JSON.stringify(production)).not.toContain("cannot_read_prop");
});

test("in production a batch hides the text of an internal error, also in its results", async () => {
  await withEnv({ NODE_ENV: "production" }, async () => {
    const response = await stack.http.batch(
      [{ type: "errctr:write:item:internal", payload: {} }],
      admin,
    );
    expect(response.status).toBe(500);
    const body = await response.text();
    expect(body).toContain("internal_error");
    expect(body).not.toContain("ledger_config_key_missing");
  });
});

test("the cause of a named error stays on the server", async () => {
  const caused = await errorOf(await write("caused"));
  expect(caused).toMatchObject({
    status: 409,
    error: { i18nKey: "errctr.errors.upstream", details: { reason: "upstream_blew_up" } },
  });
  expect(JSON.stringify(caused)).not.toContain("upstream_service_blew_up");
});

test("an error repeats the request id of the caller", async () => {
  const headers = { "X-Request-ID": "custom-err-req" };
  const response = await stack.http.writeWithHeaders(
    "errctr:write:item:conflict",
    {},
    admin,
    headers,
  );
  expect((await errorOf(response)).error.requestId).toBe("custom-err-req");
});
