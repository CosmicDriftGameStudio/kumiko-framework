// subjectForgetAfterDeleteHook: the key erase is irreversible, so it must only happen once the
// delete (tenant scope, preDelete hooks) has accepted the row.

import { beforeEach, expect, test } from "bun:test";
import { PII_ERASED_SENTINEL } from "@cosmicdrift/kumiko-framework/crypto";
import {
  createEntity,
  createTextField,
  defineFeature,
  type SessionUser,
} from "@cosmicdrift/kumiko-framework/engine";
import { ConflictError } from "@cosmicdrift/kumiko-framework/errors";
import { outcomeOf, storedEvents, userOfNewTenant } from "@cosmicdrift/kumiko-testing/helpers";
import { subjectForgetAfterDeleteHook } from "../subject-forget-after-delete-hook.ts";
import { forgetSuite, recordSubject } from "./forget-stage.ts";

const DELETE = "after-delete-probe:write:lead:delete";
const PLAINTEXT = "confidential lead note";
const owner = userOfNewTenant(["Owner"]);
const foreignOwner = userOfNewTenant(["Owner"]);

let rejectDelete = false;
let trailingSubjectIds: readonly string[] = [];

const probe = defineFeature("after-delete-probe", (r) => {
  const access = { roles: ["Owner"] };
  const body = createTextField({ required: true, personal: { of: "id" }, find: "none" });
  r.crud(createEntity({ name: "lead", fields: { body } }), {
    write: { access },
    read: { access },
  });
  r.hook(
    subjectForgetAfterDeleteHook({
      target: { allOf: "lead" },
      subjectsOf: (id) => [id, ...trailingSubjectIds].map((each) => recordSubject("lead", each)),
      reason: "probe row deleted: crypto-shred its note",
    }),
  );
  r.hook({
    type: "preDelete",
    target: "lead:delete",
    handler: async () => {
      if (rejectDelete) throw new ConflictError({ message: "delete rejected by hook" });
    },
  });
});

const withToken = (user: SessionUser): SessionUser => ({
  ...user,
  pat: { tokenId: crypto.randomUUID(), scopes: [], allowedQns: [DELETE] },
});
const tokenUsers = new Map([
  ["kpat_owner", withToken(owner)],
  ["kpat_foreign-owner", withToken(foreignOwner)],
]);

const suite = forgetSuite({
  probe,
  authConfig: {
    membershipQuery: "after-delete-probe:query:nonexistent",
    tokenVerifier: async (raw) => tokenUsers.get(raw) ?? null,
  },
});
const { stack } = suite;

beforeEach(() => {
  rejectDelete = false;
  trailingSubjectIds = [];
});

const deleteAs = (user: SessionUser) => (id: string) => suite.delete("lead", id, user);

const deleteWithToken = (token: string) => async (id: string) =>
  stack.app.request("/api/write", {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ type: DELETE, payload: { id } }),
  });

const bodyOf = async (id: string) => (await suite.storedBody("lead", id)).decrypted;

test("a successful delete removes the row and erases the key", async () => {
  const id = await suite.create("lead", { body: PLAINTEXT }, owner);
  expect(await bodyOf(id)).toBe(PLAINTEXT);

  expect((await deleteAs(owner)(id)).status).toBe(200);

  expect(await suite.rowCount("lead", id)).toBe(0);
  await suite.eraseKeys();
  expect(await bodyOf(id)).toBe(PII_ERASED_SENTINEL);
});

test.each<[string, string, (id: string) => Promise<Response>]>([
  [
    "a preDelete hook rejects it",
    "409 conflict",
    (id) => {
      rejectDelete = true;
      return deleteAs(owner)(id);
    },
  ],
  [
    // The forget's own error comes through, not an anonymous internal error.
    "the forget itself is refused",
    "400 validation_error",
    (id) => {
      trailingSubjectIds = ["not-a-uuid"];
      return deleteAs(owner)(id);
    },
  ],
  ["the row is another tenant's", "404 lead_not_found", deleteAs(foreignOwner)],
  ["it comes from a token", "403 token_session_tenant_bound", deleteWithToken("kpat_owner")],
  [
    "it comes from another tenant's token",
    "404 lead_not_found",
    deleteWithToken("kpat_foreign-owner"),
  ],
])("a delete leaves row, key and events alone when %s", async (_case, outcome, attempt) => {
  const id = await suite.create("lead", { body: PLAINTEXT }, owner);
  const eventsBefore = await storedEvents(stack.db, {});

  expect(await outcomeOf(await attempt(id))).toBe(outcome);

  expect(await suite.rowCount("lead", id)).toBe(1);
  expect(await storedEvents(stack.db, {})).toEqual(eventsBefore);
  await suite.eraseKeys();
  expect(await bodyOf(id)).toBe(PLAINTEXT);
});
