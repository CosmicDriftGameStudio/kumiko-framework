import { describe, expect, test } from "bun:test";
import { from } from "@cosmicdrift/kumiko-framework/engine";
import {
  seedRowViaEventStore,
  storedEvents,
  userOfNewTenant,
} from "@cosmicdrift/kumiko-testing/helpers";
import { FoldersHandlers } from "../web/constants.ts";
import { assignmentTable, foldersStage, twoTeams, UNKNOWN_FOLDER } from "./folders-stage.ts";

const HIDDEN = "404 doc_not_found";

const stage = foldersStage();
const { stack, assignments, createFolder, docOf, file, filedDoc, folders, stored, unfile } = stage;

describe("a doc sits in at most one folder", () => {
  test("is filed, moved to another folder and unfiled", async () => {
    const admin = userOfNewTenant();
    const [first, second] = [await createFolder(admin, "A"), await createFolder(admin, "B")];
    const doc = await filedDoc(admin, first);
    const listed = async () => (await assignments(admin, "entityId", doc)).rows;
    expect(await listed()).toMatchObject([{ folderId: first, entityType: "doc", entityId: doc }]);

    expect(await file(admin, doc, second)).toBe("200");
    expect(await listed()).toMatchObject([{ folderId: second }]);
    expect(await stored(admin)).toEqual([[doc, second]]);

    expect(await unfile(admin, doc)).toBe("200");
    expect(await listed()).toEqual([]);
    expect(await stored(admin)).toEqual([]);
  });

  test("filing it twice into one folder writes once", async () => {
    const admin = userOfNewTenant();
    const folder = await createFolder(admin);
    const doc = await filedDoc(admin, folder);
    expect(await file(admin, doc, folder)).toBe("200");

    expect(await stored(admin)).toEqual([[doc, folder]]);
    const { tenantId } = admin;
    const aggregateType = "folder-assignment";
    expect(await storedEvents(stack.db, { tenantId, aggregateType })).toHaveLength(1);
  });

  test("unfiling a doc that was never filed succeeds", async () => {
    const admin = userOfNewTenant();
    expect(await unfile(admin, await docOf(admin))).toBe("200");
    expect(await stored(admin)).toEqual([]);
  });

  // The id of an assignment follows from the doc, so filing again has to restore its event stream.
  test("can be filed again after unfiling, into the same or another folder", async () => {
    const admin = userOfNewTenant();
    const [first, second] = [await createFolder(admin, "A"), await createFolder(admin, "B")];
    const doc = await filedDoc(admin, first);
    for (const folder of [first, second]) {
      expect(await unfile(admin, doc)).toBe("200");
      expect(await stored(admin)).toEqual([]);
      expect(await file(admin, doc, folder)).toBe("200");
      expect(await stored(admin)).toEqual([[doc, folder]]);
    }
  });

  test("is not filed into an unknown folder", async () => {
    const admin = userOfNewTenant();
    expect(await file(admin, await docOf(admin), UNKNOWN_FOLDER)).toBe("404 folder_not_found");
    expect(await stored(admin)).toEqual([]);
  });

  test("shows neither folder nor assignment to another tenant", async () => {
    const [admin, stranger] = [userOfNewTenant(), userOfNewTenant()];
    const folder = await createFolder(admin);
    const doc = await filedDoc(admin, folder);

    expect(await folders(stranger)).toEqual([]);
    expect(await assignments(stranger, "entityId", doc)).toMatchObject({ rows: [], total: 0 });
    expect(await stored(stranger)).toEqual([]);
    expect(await folders(admin)).toHaveLength(1);
    expect(await stored(admin)).toEqual([[doc, folder]]);
  });
});

describe("a doc the caller cannot see", () => {
  test("is not filed; its own team can", async () => {
    const { red, blue } = twoTeams();
    const folder = await createFolder(red);
    const doc = await docOf(red);
    expect(await file(blue, doc, folder)).toBe(HIDDEN);
    expect(await stored(red)).toEqual([]);

    expect(await file(red, doc, folder)).toBe("200");
    expect(await stored(red)).toEqual([[doc, folder]]);
  });

  test("is not unfiled; its own team can", async () => {
    const { red, blue } = twoTeams();
    const folder = await createFolder(red);
    const doc = await filedDoc(red, folder);
    expect(await unfile(blue, doc)).toBe(HIDDEN);
    expect(await stored(red)).toEqual([[doc, folder]]);

    expect(await unfile(red, doc)).toBe("200");
    expect(await stored(red)).toEqual([]);
  });

  test("answers alike whether the folder exists and whether it is filed", async () => {
    const { red, blue } = twoTeams();
    const folder = await createFolder(red);
    const [filed, unfiled] = [await filedDoc(red, folder), await docOf(red)];
    for (const target of [folder, UNKNOWN_FOLDER]) {
      expect(await file(blue, unfiled, target)).toBe(HIDDEN);
    }
    for (const doc of [filed, unfiled]) expect(await unfile(blue, doc)).toBe(HIDDEN);
    expect(await stored(red)).toEqual([[filed, folder]]);
  });

  test("is missing from the listed folder, and so is its count", async () => {
    const { red, blue } = twoTeams();
    const folder = await createFolder(red);
    const [redDoc, blueDoc] = [await filedDoc(red, folder), await filedDoc(blue, folder)];

    for (const [user, own, foreign] of [
      [red, redDoc, blueDoc],
      [blue, blueDoc, redDoc],
    ] as const) {
      const listed = { rows: [{ entityId: own }], total: 1 };
      expect(await assignments(user, "folderId", folder)).toMatchObject(listed);
      expect(await assignments(user, "entityId", own)).toMatchObject(listed);
      const nothing = { rows: [], total: 0 };
      expect(await assignments(user, "entityId", foreign)).toMatchObject(nothing);
    }
  });
});

describe("an entity that cannot hold a folder", () => {
  test("is neither filed nor unfiled when its type is not registered", async () => {
    const UNREGISTERED = "404 unknown_entity_not_found";
    const { red } = twoTeams();
    const folder = await createFolder(red);
    const doc = await docOf(red);
    expect(await file(red, doc, folder, "unknown-entity")).toBe(UNREGISTERED);
    expect(await unfile(red, doc, "unknown-entity")).toBe(UNREGISTERED);
    expect(await stored(red)).toEqual([]);
  });

  test("with a malformed id is refused before a query could break the connection", async () => {
    const { red } = twoTeams();
    const folder = await createFolder(red);
    expect(await file(red, "not-a-uuid", folder)).toBe(HIDDEN);
    expect(await file(red, await docOf(red), folder)).toBe("200");
  });

  test("stays invisible to everyone when an assignment names it", async () => {
    const { red, blue } = twoTeams();
    const { tenantId } = red;
    const folderId = await createFolder(red);
    const entityId = crypto.randomUUID();
    // The handler rejects an unknown host type, so the row goes in below it.
    const orphan = { id: crypto.randomUUID(), tenantId, folderId, entityId };
    await seedRowViaEventStore(stack.db, assignmentTable, { ...orphan, entityType: "unknown" });

    for (const user of [red, blue]) {
      const listed = await assignments(user, "entityId", entityId);
      expect(listed).toMatchObject({ rows: [], total: 0 });
    }
    expect(await stored(red)).toEqual([[entityId, folderId]]);
  });
});

describe("the options of the feature", () => {
  const open = foldersStage({
    access: { openToAll: { reason: "test handler callable by any signed-in test user" } },
    ownership: { write: { Viewer: "all", TenantMember: from("user:id", "entityId") } },
  });

  test("openToAll lets a role in that the default roles refuse", async () => {
    const viewer = userOfNewTenant(["Viewer"]);
    const create = FoldersHandlers.createFolder;
    expect(await stage.outcome(create, { name: "nope" }, viewer)).toBe("403 access_denied");

    const folder = await open.createFolder(viewer);
    const doc = await open.filedDoc(viewer, folder);
    expect(await open.folders(viewer)).toHaveLength(1);
    expect(await open.stored(viewer)).toEqual([[doc, folder]]);
    expect(await open.unfile(viewer, doc)).toBe("200");
    expect(await open.stored(viewer)).toEqual([]);
  });

  // Here a member may write only the assignment whose doc id is their own user id.
  test("ownership.write decides who files, unfiles and files again", async () => {
    const { red: allowed, redColleague: refused } = twoTeams();
    const folder = await open.createFolder(allowed);
    const doc = await open.docOf(allowed, allowed.id);
    const DENIED = "422 ownership_denied";

    expect(await open.file(refused, doc, folder)).toBe(DENIED);
    expect(await open.stored(allowed)).toEqual([]);

    expect(await open.file(allowed, doc, folder)).toBe("200");
    expect(await open.unfile(refused, doc)).toBe(DENIED);
    expect(await open.stored(allowed)).toEqual([[doc, folder]]);

    expect(await open.unfile(allowed, doc)).toBe("200");
    expect(await open.file(refused, doc, folder)).toBe(DENIED);
    expect(await open.stored(allowed)).toEqual([]);
  });
});
