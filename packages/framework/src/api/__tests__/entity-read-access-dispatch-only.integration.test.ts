// A dispatchOnly query is closed to clients only: its access rule still decides who may read rows
// that hang on its entity.

import { beforeAll, expect, test } from "bun:test";
import { setupTestStackForSuite } from "@cosmicdrift/kumiko-testing/helpers";
import * as z from "zod";
import {
  defineEntityCreateHandler,
  defineEntityQueryHandler,
} from "../../engine/entity-handlers.ts";
import { createEntity, createTextField, defineFeature } from "../../engine/index.ts";
import { createTestUser } from "../../seeding/seed-users.ts";
import { dispatch, refusalOf } from "./api-stage.ts";

const text = (reason: "test_fixture" | "technical_reference") =>
  createTextField({ required: true, personal: false, reason });

const vault = createEntity({
  name: "vault",
  table: "do_read_vaults",
  fields: { name: text("test_fixture") },
});
const note = createEntity({
  name: "note",
  table: "do_read_notes",
  parentRef: { entityTypeField: "entityType", entityIdField: "entityId", allowedTypes: ["vault"] },
  fields: {
    entityType: text("technical_reference"),
    entityId: text("technical_reference"),
    label: text("test_fixture"),
  },
});

const VAULT_LIST = "doread:query:vault:list";
const NOTE_LIST = "doread:query:note:list";

const feature = defineFeature("doread", (r) => {
  r.entity(vault);
  r.entity(note);
  const access = { roles: ["User"] };
  r.writeHandler(defineEntityCreateHandler("vault", vault, { access }));
  r.writeHandler(defineEntityCreateHandler("note", note, { access }));
  const vaultList = defineEntityQueryHandler("vault:list", vault, { access });
  r.queryHandler({ ...vaultList, dispatchOnly: true });
  // A clerk may list notes but has no role of any vault query.
  const noteReaders = { access: { roles: ["User", "Clerk"] } };
  r.queryHandler(defineEntityQueryHandler("note:list", note, noteReaders));
  const overviews = { "vault-overview": VAULT_LIST, "note-overview": NOTE_LIST };
  for (const [name, list] of Object.entries(overviews)) {
    r.queryHandler({
      name,
      schema: z.object({}),
      access,
      handler: async (_query, ctx) => ctx.dispatch.query(list, {}),
    });
  }
});

const stack = setupTestStackForSuite(() => ({ features: [feature] }));
const user = createTestUser({ id: 2, roles: ["User"] });
const clerk = createTestUser({ id: 3, roles: ["Clerk"] });
let entityId: unknown;

beforeAll(async () => {
  const created = await stack.http.writeOk("doread:write:vault:create", { name: "main" }, user);
  entityId = created["id"];
  const onVault = { entityType: "vault", entityId, label: "on-main" };
  await stack.http.writeOk("doread:write:note:create", onVault, user);
});

type Page = { readonly rows: readonly Record<string, unknown>[] };
const rowsOf = async (query: string, as = user) =>
  (await stack.http.queryOk<Page>(query, {}, as)).rows;

test("a client cannot call the dispatchOnly list", async () => {
  const answer = await dispatch(stack, "query", VAULT_LIST, {}, { as: user });
  expect(await refusalOf(answer)).toBe("404 not_found errors.notFound (handler_not_found)");
});

test("a handler gets its rows, and the rows that hang on them", async () => {
  expect(await rowsOf("doread:query:vault-overview")).toMatchObject([{ id: entityId }]);
  expect(await rowsOf("doread:query:note-overview")).toMatchObject([{ label: "on-main" }]);
});

test("a user without a role of the dispatchOnly list does not see the rows below", async () => {
  expect(await rowsOf(NOTE_LIST)).toMatchObject([{ label: "on-main" }]);
  expect(await rowsOf(NOTE_LIST, clerk)).toEqual([]);
});
