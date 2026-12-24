import { describe, expect, test } from "bun:test";
import type { SessionUser } from "@cosmicdrift/kumiko-framework/engine";
import { userOfNewTenant } from "@cosmicdrift/kumiko-testing/helpers";
import { FoldersHandlers } from "../web/constants.ts";
import { foldersStage, twoTeams, UNKNOWN_FOLDER } from "./folders-stage.ts";

const stage = foldersStage();
const { createFolder, deleteFolder, folders, filedDoc, outcome, removeDoc, stored, unfile } = stage;

const update = (user: SessionUser, id: string, changes: object, version = 1) =>
  outcome(FoldersHandlers.updateFolder, { id, version, changes }, user);

describe("the folder tree", () => {
  test("holds a new folder at the root and a nested one under its parent", async () => {
    const admin = userOfNewTenant();
    const root = await createFolder(admin, "Immobilie Berlin");
    expect(await folders(admin)).toMatchObject([
      { id: root, name: "Immobilie Berlin", parentId: null },
    ]);

    const child = await createFolder(admin, "Person Müller", root);
    const listed = await folders(admin);
    expect(listed).toHaveLength(2);
    expect(listed.find(({ id }) => id === child)?.parentId).toBe(root);
  });

  test("renames a folder once per version", async () => {
    const admin = userOfNewTenant();
    const id = await createFolder(admin, "Alt");
    expect(await folders(admin)).toMatchObject([{ id, version: 1 }]);

    expect(await update(admin, id, { name: "Neu" })).toBe("200");
    expect(await update(admin, id, { name: "Too late" })).toBe("409 version_conflict");
    expect(await folders(admin)).toMatchObject([{ id, name: "Neu", version: 2 }]);
  });

  test("moves a folder under another one, never under itself or its own child", async () => {
    const admin = userOfNewTenant();
    const top = await createFolder(admin, "Top");
    const moved = await createFolder(admin, "Moved");
    const parentOf = async (folder: string) =>
      (await folders(admin)).find(({ id }) => id === folder)?.parentId;

    expect(await update(admin, moved, { parentId: top })).toBe("200");
    expect(await parentOf(moved)).toBe(top);

    expect(await update(admin, top, { parentId: moved })).toBe("422 folder_parent_cycle");
    expect(await update(admin, top, { parentId: top })).toBe("422 folder_parent_cycle");
    expect(await parentOf(top)).toBeNull();
  });

  test("refuses a new folder under an unknown parent", async () => {
    const admin = userOfNewTenant();
    const lost = { name: "lost", parentId: UNKNOWN_FOLDER };
    expect(await outcome(FoldersHandlers.createFolder, lost, admin)).toBe(
      "422 folder_parent_not_found",
    );
    expect(await folders(admin)).toEqual([]);
  });
});

describe("deleting a folder", () => {
  test("is refused until its child folder is gone", async () => {
    const admin = userOfNewTenant();
    const parent = await createFolder(admin, "Parent");
    const child = await createFolder(admin, "Child", parent);

    expect(await deleteFolder(admin, parent)).toBe("422 folder_has_children");
    expect(await folders(admin)).toHaveLength(2);

    expect(await deleteFolder(admin, child)).toBe("200");
    expect(await deleteFolder(admin, parent)).toBe("200");
    expect(await folders(admin)).toEqual([]);
  });

  test("is refused until its doc is unfiled", async () => {
    const admin = userOfNewTenant();
    const folder = await createFolder(admin);
    const doc = await filedDoc(admin, folder);

    expect(await deleteFolder(admin, folder)).toBe("422 folder_has_assignments");
    expect(await folders(admin)).toMatchObject([{ id: folder }]);

    expect(await unfile(admin, doc)).toBe("200");
    expect(await deleteFolder(admin, folder)).toBe("200");
    expect(await folders(admin)).toEqual([]);
  });

  test("is refused for a doc the caller cannot see", async () => {
    const { red, blue } = twoTeams();
    const folder = await createFolder(red);
    const doc = await filedDoc(blue, folder);

    expect(await deleteFolder(red, folder)).toBe("422 folder_has_assignments");
    expect(await stored(red)).toEqual([[doc, folder]]);
  });

  // clear-folder needs a visible host, so nobody else could remove these assignments.
  test.each(["delete", "forget"] as const)(
    "takes the assignments along whose docs are gone after a %s",
    async (how) => {
      const { red } = twoTeams();
      const folder = await createFolder(red);
      const docs = [await filedDoc(red, folder), await filedDoc(red, folder)];
      for (const doc of docs) await removeDoc(how, red, doc);
      expect(await stored(red)).toHaveLength(2);

      expect(await deleteFolder(red, folder)).toBe("200");
      expect(await stored(red)).toEqual([]);
      expect(await folders(red)).toEqual([]);
    },
  );

  test("leaves the assignment of a gone doc alone when a live one refuses it", async () => {
    const { red } = twoTeams();
    const folder = await createFolder(red);
    const gone = await filedDoc(red, folder);
    await filedDoc(red, folder);
    await removeDoc("forget", red, gone);

    expect(await deleteFolder(red, folder)).toBe("422 folder_has_assignments");
    expect(await stored(red)).toHaveLength(2);
    expect(await stored(red)).toContainEqual([gone, folder]);
  });
});
