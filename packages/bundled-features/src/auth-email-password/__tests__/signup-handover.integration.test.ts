// Data tried out before the signup follows into the new tenant. The activation link may be opened
// in a browser that never had the grant, so signup-request checks it and binds it to the token on
// the server, and signup-confirm redeems that binding.

import { beforeAll, expect, test } from "bun:test";
import {
  buildEntityTable,
  createEventStoreExecutor,
  selectMany,
} from "@cosmicdrift/kumiko-framework/db";
import {
  createEntity,
  createSystemUser,
  createTextField,
  defineFeature,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import { fileRefEntity } from "@cosmicdrift/kumiko-framework/files";
import { createTenantDb } from "@cosmicdrift/kumiko-framework/internal/row-level-security";
import { storedEvents, userOfNewTenant } from "@cosmicdrift/kumiko-testing/helpers";
import { unsafeCreateEntityTable } from "@cosmicdrift/kumiko-testing/stack";
import { PASSWORD } from "../../__tests__/account-stage.ts";
import { signTenantHandoverGrant } from "../../tenant-handover/grant.ts";
import { createTenantHandoverFeature } from "../../tenant-handover/index.ts";
import { userTable } from "../../user/schema/user.ts";
import { AuthErrors } from "../web/constants.ts";
import { answerOf, authStackForSuite, SIGNUP, unusedEmail } from "./auth-stage.ts";

const GRANT_SECRET = "signup-handover-test-secret-min-32-chars-long-enough";
const text = createTextField({ required: true, personal: false, reason: "technical_reference" });
const childOfRun = {
  parentRef: { entityTypeField: "hostType", entityIdField: "hostId", allowedTypes: ["run"] },
  fields: { hostType: text, hostId: text },
};

const run = createEntity({
  name: "run",
  table: "signup_handover_run",
  idType: "uuid",
  transferable: true,
  fields: { name: text },
});
const photo = createEntity({
  name: "photo",
  table: "signup_handover_photo",
  idType: "uuid",
  transferable: true,
  ...childOfRun,
});
// Not `transferable`: a claim has to refuse it in the middle of the graph.
const note = createEntity({
  name: "note",
  table: "signup_handover_note",
  idType: "uuid",
  ...childOfRun,
});
const tables = {
  run: buildEntityTable(run),
  photo: buildEntityTable(photo),
  note: buildEntityTable(note),
};
const executors = {
  run: createEventStoreExecutor(tables.run, run, { entityName: "run" }),
  photo: createEventStoreExecutor(tables.photo, photo, { entityName: "photo" }),
  note: createEventStoreExecutor(tables.note, note, { entityName: "note" }),
};

const { stack, post, login, signupToken } = authStackForSuite({
  mails: true,
  features: [
    createTenantHandoverFeature({ grantSecret: GRANT_SECRET }),
    defineFeature("signup-handover-fixtures", (r) => {
      r.entity(run);
      r.entity(photo);
      r.entity(note);
    }),
  ],
  auth: { signup: SIGNUP },
  authConfig: {
    postAuthLanding: ({ handover }) =>
      handover !== undefined ? `/a/run/${encodeURIComponent(handover.id)}` : "/a/profile",
  },
});
beforeAll(() => unsafeCreateEntityTable(stack.db, fileRefEntity));

async function stored(
  kind: keyof typeof executors,
  tenantId: TenantId,
  fields: Record<string, string>,
): Promise<string> {
  const db = createTenantDb({
    db: stack.db,
    tenantId,
    mode: "system",
    reason: "test seeds the handover tenant's rows from outside its request scope",
  });
  const result = await executors[kind].create(fields, createSystemUser(tenantId), db);
  if (!result.isSuccess) throw new Error(`storing a ${kind} failed: ${result.error.message}`);
  return String(result.data.id);
}

/** A run of its own tenant, with the grant that hands it over. */
async function runToHandOver(secret = GRANT_SECRET) {
  const sourceTenantId: TenantId = crypto.randomUUID();
  const rowId = await stored("run", sourceTenantId, { name: "my run" });
  const grant = { entityType: "run", rowId, sourceTenantId, ttlMinutes: 30, secret };
  const handover = { entityType: "run", token: signTenantHandoverGrant(grant).token };
  return { rowId, sourceTenantId, handover };
}

const tenantOf = async (kind: keyof typeof tables, id: string) =>
  (await selectMany(stack.db, tables[kind], { id }))[0]?.["tenantId"];
const confirm = (token: string) => post("signup-confirm", { token, password: PASSWORD });

test("the confirmation brings the run and its photo along, without having the grant", async () => {
  const { rowId, sourceTenantId, handover } = await runToHandOver();
  const photoId = await stored("photo", sourceTenantId, { hostType: "run", hostId: rowId });

  const response = await confirm(await signupToken(unusedEmail(), { handover }));

  expect(response.status).toBe(200);
  const body = await response.json();
  const { tenantId } = body.user;
  expect(tenantId).toBeTypeOf("string");
  expect(body.handover).toEqual({ entityType: "run", id: rowId });
  expect(body.landingPath).toBe(`/a/run/${rowId}`);
  expect(await tenantOf("run", rowId)).toBe(tenantId);
  expect(await tenantOf("photo", photoId)).toBe(tenantId);
  const type = "tenant-handover:event:claimed";
  expect(await storedEvents(stack.db, { type, tenantId })).toEqual([
    expect.objectContaining({
      payload: expect.objectContaining({
        entityType: "run",
        rootRowId: rowId,
        sourceTenantId,
        destinationTenantId: tenantId,
      }),
    }),
  ]);
});

test("a run that someone else claimed first stays theirs, the signup still works", async () => {
  const { rowId, handover } = await runToHandOver();
  const email = unusedEmail();
  const token = await signupToken(email, { handover });
  const firstClaimer = userOfNewTenant(["User"]);
  const { tenantId } = firstClaimer;
  expect(
    await stack.http.writeOk("tenant-handover:write:claim", handover, firstClaimer),
  ).toMatchObject({ destinationTenantId: tenantId });

  const response = await confirm(token);

  expect(response.status).toBe(200);
  const body = await response.json();
  expect(body).toMatchObject({ isSuccess: true, landingPath: "/a/profile" });
  expect(body.token).toBeTypeOf("string");
  expect(body.handover).toBeUndefined();
  expect(await answerOf(await login(email))).toBe("200");
  expect(body.user.tenantId).not.toBe(tenantId);
  expect(await tenantOf("run", rowId)).toBe(tenantId);
});

test("a forged grant moves nothing, and neither request nor confirmation tells", async () => {
  const { rowId, sourceTenantId, handover } = await runToHandOver(
    "wrong-secret-min-32-chars-long-enough!!",
  );
  const response = await confirm(await signupToken(unusedEmail(), { handover }));
  expect(response.status).toBe(200);
  expect((await response.json()).handover).toBeUndefined();
  expect(await tenantOf("run", rowId)).toBe(sourceTenantId);
});

test("a second request without the grant keeps it for the new link, the old one ends", async () => {
  const { rowId, handover } = await runToHandOver();
  const email = unusedEmail();
  const first = await signupToken(email, { handover });
  const second = await signupToken(email);
  expect(second).not.toBe(first);
  expect(await answerOf(await confirm(first))).toBe(`422 ${AuthErrors.invalidSignupToken}`);

  const response = await confirm(second);
  expect(response.status).toBe(200);
  const body = await response.json();
  expect(body.handover).toEqual({ entityType: "run", id: rowId });
  expect(body.user.tenantId).toBeTypeOf("string");
  expect(await tenantOf("run", rowId)).toBe(body.user.tenantId);
});

test("the answer to the request never contains the grant", async () => {
  const { handover } = await runToHandOver();
  const response = await post("signup-request", { email: unusedEmail(), handover });
  expect(response.status).toBe(200);
  expect(await response.text()).not.toContain(handover.token);
});

test("a child that cannot move fails the signup as a whole, the link can be retried", async () => {
  const { rowId, sourceTenantId, handover } = await runToHandOver();
  await stored("note", sourceTenantId, { hostType: "run", hostId: rowId });
  const email = unusedEmail();
  const token = await signupToken(email, { handover });

  expect(await answerOf(await confirm(token))).toBe("422 entity_not_transferable");
  expect(await selectMany(stack.db, userTable, { email })).toEqual([]);
  expect(await tenantOf("run", rowId)).toBe(sourceTenantId);
  // The same refusal again, not an invalid token: the failure came before the token was used up.
  expect(await answerOf(await confirm(token))).toBe("422 entity_not_transferable");
});
