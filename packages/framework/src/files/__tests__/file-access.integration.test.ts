// Who may read, list and delete a file within its tenant. A file that exists but is not allowed
// answers 404, exactly like a missing one.

import { describe, expect, test } from "bun:test";
import { colleagueOf, userOfNewTenant } from "@cosmicdrift/kumiko-testing/helpers";
import * as z from "zod";
import { selectMany } from "../../db/query.ts";
import {
  createEntity,
  createFileField,
  defineFeature,
  type SessionUser,
} from "../../engine/index.ts";
import { createSystemUser, SYSTEM_ROLE } from "../../engine/system-user.ts";
import { canCallerReadFileRef } from "../can-caller-read-file-ref.ts";
import { createFileRefFromBytes } from "../create-file-ref-from-bytes.ts";
import { type FileRef, fileRefsTable } from "../index.ts";
import {
  filesStage,
  NONEXISTENT_ID,
  PDF_TEXT,
  pdfFile,
  pngBytes,
  pngFile,
  requiredText,
  textBytes,
} from "./files-stage.ts";

const recordFields = { title: requiredText, attachment: createFileField() };
const EDITOR_ONLY = { access: { roles: ["RecordEditor"] } } as const;
const USERS = { access: { roles: ["User"] } } as const;

const accessFeature = defineFeature("access", (r) => {
  // Nobody but the RecordEditor reads this record, so only the file rules can open its file.
  r.crud(createEntity({ name: "secret", table: "access_secrets", fields: recordFields }), {
    write: EDITOR_ONLY,
    read: EDITOR_ONLY,
  });
  r.crud(createEntity({ name: "note", table: "access_notes", fields: recordFields }), {
    write: USERS,
    read: USERS,
  });
  r.writeHandler({
    name: "render",
    schema: z.object({}),
    access: { roles: [SYSTEM_ROLE] },
    handler: (_event, ctx) =>
      createFileRefFromBytes(ctx, {
        fileName: "rendered.pdf",
        mimeType: "application/pdf",
        data: textBytes(PDF_TEXT),
      }),
  });
  r.queryHandler({
    name: "can-read",
    schema: z.object({ fileRefId: z.string() }),
    access: { roles: ["Admin", "User", "Clerk"] },
    handler: async ({ payload }, ctx) => {
      const [row] = await selectMany<FileRef>(ctx.db, fileRefsTable, { id: payload.fileRefId });
      if (!row) throw new Error(`no file_refs row ${payload.fileRefId}`);
      return canCallerReadFileRef(ctx, row);
    },
  });
});

type Stage = ReturnType<typeof filesStage>;
const files = filesStage({ features: [accessFeature] });

/** A RecordEditor of a new tenant with a file attached to a record only that role reads. */
async function editorWithSecret(stage: Stage, name?: string) {
  const editor = userOfNewTenant(["RecordEditor"]);
  const entityId = await stage.records("access", "secret").create(editor, { title: "secret" });
  const target = { entityType: "secret", entityId, fieldName: "attachment" };
  return { editor, id: await stage.upload(editor, pngFile(name), target) };
}
const deleteStatus = async (stage: Stage, user: SessionUser, id: string) =>
  (await stage.request(user, id, { method: "DELETE" })).status;

describe("the default rules", () => {
  test("only the uploader and an admin get a file whose record they may not read", async () => {
    const { editor, id } = await editorWithSecret(files);
    const readers = [colleagueOf(editor, ["User"]), editor, colleagueOf(editor, ["Admin"])];

    expect(await files.statuses(id, ...readers)).toEqual([404, 200, 200]);
    expect(await files.statuses(`${id}/meta`, ...readers)).toEqual([404, 200, 200]);
    expect(await files.statuses(`${id}/download-url`, ...readers)).toEqual([404, 200, 200]);
    expect(await deleteStatus(files, colleagueOf(editor, ["User"]), id)).toBe(404);
  });

  test("an admin of another tenant gets nothing and cannot delete", async () => {
    const owner = userOfNewTenant();
    const id = await files.upload(owner, pdfFile());
    const stranger = userOfNewTenant(["Admin"]);

    for (const path of [id, `${id}/meta`, `${id}/download-url`]) {
      expect(await files.statuses(path, stranger, owner)).toEqual([404, 200]);
    }
    expect(await deleteStatus(files, stranger, id)).toBe(404);
    expect(await files.statuses(id, owner)).toEqual([200]);
  });
});

describe("rules of the app", () => {
  const supervised = filesStage({
    features: [accessFeature],
    routes: { privilegedRoles: ["Supervisor"] },
  });
  const guardCalls: { operation: string; userId: string }[] = [];
  const guarded = filesStage({
    features: [accessFeature],
    routes: {
      // Everyone in the tenant reads, only the uploader deletes.
      accessGuard: ({ fileRef, user, operation }) => {
        guardCalls.push({ operation, userId: user.id });
        return operation === "read" || fileRef.insertedById === user.id ? "allow" : "deny";
      },
    },
  });

  test("privilegedRoles replaces the default admin roles", async () => {
    const { editor, id } = await editorWithSecret(supervised);
    const users = [colleagueOf(editor, ["Supervisor"]), colleagueOf(editor, ["Admin"])];
    expect(await supervised.statuses(id, ...users)).toEqual([200, 404]);
  });

  test("accessGuard decides, and is told whether it is a read or a delete", async () => {
    const { editor, id } = await editorWithSecret(guarded);
    const other = colleagueOf(editor, ["User"]);

    expect(await guarded.statuses(id, other)).toEqual([200]);
    expect(await deleteStatus(guarded, other, id)).toBe(404);
    expect(await deleteStatus(guarded, editor, id)).toBe(200);
    expect(guardCalls).toEqual([
      { operation: "read", userId: other.id },
      { operation: "delete", userId: other.id },
      { operation: "delete", userId: editor.id },
    ]);
  });
});

describe("GET /files/meta?ids=", () => {
  const batch = (user: SessionUser, ids: readonly string[]) =>
    files.request(user, `meta?ids=${ids.join(",")}`);
  async function listed(user: SessionUser, ids: readonly string[]) {
    const response = await batch(user, ids);
    expect(response.status).toBe(200);
    const body: { files: (Record<string, unknown> & { id: string })[] } = await response.json();
    return body.files.sort((a, b) => a.id.localeCompare(b.id));
  }
  const randomIds = (count: number) => Array.from({ length: count }, () => crypto.randomUUID());

  test("lists each readable file once: no foreign, denied, missing or malformed id", async () => {
    const { editor, id: attached } = await editorWithSecret(files, "attached.png");
    const admin = colleagueOf(editor, ["Admin"]);
    const adminOwn = await files.upload(admin, pngFile("own.png"));
    const foreign = await files.upload(userOfNewTenant(), pngFile());
    const ids = [attached, adminOwn, foreign, NONEXISTENT_ID, "not-a-uuid", attached];

    const forAdmin = await listed(admin, ids);

    expect(forAdmin.map(({ id }) => id)).toEqual([attached, adminOwn].sort());
    expect(forAdmin.find(({ id }) => id === attached)).toMatchObject({
      fileName: "attached.png",
      mimeType: "image/png",
      size: pngBytes().length,
      entityType: "secret",
      fieldName: "attachment",
    });
    expect((await listed(editor, ids)).map(({ id }) => id)).toEqual([attached]);
  });

  test("100 ids are the most one call may ask for", async () => {
    const user = userOfNewTenant();
    const refused = await batch(user, randomIds(101));
    expect(refused.status).toBe(400);
    expect(await refused.json()).toEqual({ error: "too_many_ids" });
    expect(await listed(user, randomIds(100))).toEqual([]);
  });

  test("a user who spends the id budget is answered 429, a colleague is not", async () => {
    const user = userOfNewTenant();
    const ids = randomIds(100);
    for (let call = 0; call < 10; call++) expect((await batch(user, ids)).status).toBe(200);
    expect((await batch(user, ids)).status).toBe(429);
    expect((await batch(colleagueOf(user, user.roles), ids)).status).toBe(200);
  });
});

// The handler-side twin of GET /files/:id.
describe("canCallerReadFileRef", () => {
  const canRead = (user: SessionUser, fileRefId: string) =>
    files.stack.http.queryOk<boolean>("access:query:can-read", { fileRefId }, user);

  test("follows the read right on the bound record", async () => {
    const owner = userOfNewTenant(["User"]);
    const attachment = await files.upload(owner, pdfFile(), {
      entityType: "note",
      fieldName: "attachment",
    });
    await files.records("access", "note").create(owner, { title: "Private", attachment });

    expect(await canRead(owner, attachment)).toBe(true);
    expect(await canRead(colleagueOf(owner, ["User"]), attachment)).toBe(true);
    expect(await canRead(colleagueOf(owner, ["Clerk"]), attachment)).toBe(false);
  });

  test("a system file without a record is for admins only", async () => {
    const user = userOfNewTenant(["User"]);
    const rendered = await files.stack.dispatcher.write(
      "access:write:render",
      {},
      createSystemUser(user.tenantId),
    );
    if (!rendered.isSuccess) throw new Error("render fixture failed");
    const { id } = z.object({ id: z.string() }).parse(rendered.data);

    expect(await canRead(user, id)).toBe(false);
    expect(await canRead(colleagueOf(user, ["Admin"]), id)).toBe(true);
  });
});
