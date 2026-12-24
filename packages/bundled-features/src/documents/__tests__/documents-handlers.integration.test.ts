// Writing side of documents: link rights, capture, import and deletion.
import { describe, expect, test } from "bun:test";
import { defineFeature } from "@cosmicdrift/kumiko-framework/engine";
import { documentsStage, FIRST_VERSION } from "./documents-stage.ts";

const savedLinkIds: string[] = [];
const linkProbe = defineFeature("doc-link-probe", (r) => {
  r.requires({ features: ["documents"] });
  r.hook({
    type: "postSave",
    target: { allOf: "filed-document-link" },
    handler: async (result) => {
      savedLinkIds.push(String(result.id));
    },
  });
});

const {
  stack,
  office,
  create,
  upload,
  write,
  fileDocument,
  link,
  unlink,
  links,
  leaseDetail,
  documentDetail,
  visibleTo,
  documentIds,
  documentsOf,
} = documentsStage(undefined, [linkProbe]);

const EDITOR = ["PropertyReader", "PropertyEditor"];

describe("rights", () => {
  test("changing and deleting need write access to a linked host; admins need no link", async () => {
    const { as, admin, propertyId } = await office();
    const id = await fileDocument(admin, "Warranty");
    expect(await link(admin, id, "property", propertyId)).toBe(200);
    const update = { id, version: FIRST_VERSION, changes: { title: "Warranty 2" } };

    // reads the host, cannot edit it
    const reader = as("PropertyReader");
    expect(await write(reader, "filed-document:update", update)).toBe(404);
    const refusedDelete = { id, version: FIRST_VERSION };
    expect(await write(reader, "filed-document:delete", refusedDelete)).toBe(404);
    expect(await documentsOf(reader, "property", propertyId)).toEqual(["Warranty"]);

    const editor = as(...EDITOR);
    expect(await write(editor, "filed-document:update", update)).toBe(200);
    expect(await documentsOf(reader, "property", propertyId)).toEqual(["Warranty 2"]);
    const secondVersion = { id, version: FIRST_VERSION + 1 };
    expect(await write(editor, "filed-document:delete", secondVersion)).toBe(200);

    const unlinked = { ...update, id: await fileDocument(admin, "Unlinked") };
    expect(await write(admin, "filed-document:update", unlinked)).toBe(200);
  });

  test("a new link runs the postSave hooks of the link entity", async () => {
    const { admin, propertyId } = await office();
    const documentId = await fileDocument(admin, "Hooked");
    savedLinkIds.length = 0;
    expect(await link(admin, documentId, "property", propertyId)).toBe(200);
    expect(savedLinkIds).toHaveLength(1);
    expect((await links(admin, documentId)).map(({ id }) => id)).toEqual(savedLinkIds);
  });

  test("linking and unlinking need write access to the target", async () => {
    const { as, admin, propertyId } = await office();
    const id = await fileDocument(admin, "Permit");
    expect(await link(admin, id, "property", propertyId)).toBe(200);

    // the reader may see the document but not edit the property
    const reader = as("PropertyReader");
    expect(await documentsOf(reader, "property", propertyId)).toEqual(["Permit"]);
    expect(await unlink(reader, id, "property", propertyId)).toBe(404);
    expect(await link(reader, id, "lease", propertyId)).toBe(404);

    expect(await unlink(as(...EDITOR), id, "property", propertyId)).toBe(200);
    expect(await documentsOf(reader, "property", propertyId)).toEqual([]);
  });

  test("without an update handler the entity's write roles decide, none refuses all", async () => {
    const { as, admin, propertyId } = await office();
    const id = await fileDocument(admin, "Ledger proof");
    expect(await link(admin, id, "property", propertyId)).toBe(200);
    const editor = as("PropertyReader", "LedgerReader", "LedgerEditor");
    const reader = as("PropertyReader", "LedgerReader");
    const ledgerId = await create(editor, "ledger", { name: "Ledger" });
    const crateId = await create(admin, "crate", { name: "Crate" });

    expect(await link(reader, id, "ledger", ledgerId)).toBe(404);
    expect(await link(editor, id, "ledger", ledgerId)).toBe(200);
    expect(await documentsOf(reader, "ledger", ledgerId)).toEqual(["Ledger proof"]);

    expect(await link(admin, id, "crate", crateId)).toBe(404);
    expect(await unlink(admin, id, "not-a-link-target", ledgerId)).toBe(404);
  });

  test("with a row-bound write rule only the owner of the row may link to it", async () => {
    const { as, admin, propertyId } = await office();
    const id = await fileDocument(admin, "Shelf proof");
    expect(await link(admin, id, "property", propertyId)).toBe(200);
    const [owner, other] = [1, 2].map(() => as("PropertyReader", "LedgerReader", "LedgerEditor"));
    if (!owner || !other) throw new Error("two editors expected");
    const reader = as("PropertyReader", "LedgerReader");
    const foreignShelf = await create(other, "shelf", { name: "Foreign", ownerId: other.id });
    const ownShelf = await create(owner, "shelf", { name: "Own", ownerId: owner.id });

    expect(await link(owner, id, "shelf", foreignShelf)).toBe(404);
    expect(await documentsOf(reader, "shelf", foreignShelf)).toEqual([]);
    expect(await link(owner, id, "shelf", ownShelf)).toBe(200);
    expect(await documentsOf(reader, "shelf", ownShelf)).toEqual(["Shelf proof"]);
  });
});

describe("files of others", () => {
  const stolen = (file: string) => ({ title: "Stolen", category: "id", file });

  test("a file a lease owns cannot be claimed by a document", async () => {
    const { admin, lease } = await office();
    const { file } = await leaseDetail(admin, await lease("Claimed"));
    expect(await write(admin, "filed-document:create", stolen(file))).toBeGreaterThanOrEqual(400);
    expect(await visibleTo(admin)).toEqual(["Lease Claimed"]);
  });

  test("a colleague's pending upload cannot be filed, so the uploader's save works", async () => {
    const { as, admin, lease } = await office();
    const file = await upload(admin, "lease");
    expect(await write(as("PropertyReader"), "filed-document:create", stolen(file))).toBe(404);
    expect(await visibleTo(admin)).toEqual([]);

    await lease("Mine", { file });
    await fileDocument(admin, "Own");
    expect(await visibleTo(admin)).toEqual(["Lease Mine", "Own"]);
  });
});

describe("capture", () => {
  test("an uploaded file yields one document with its links; saving again adds none", async () => {
    const { admin, lease } = await office();
    const leaseId = await lease("Cap");
    const [documentId = ""] = await documentIds(admin);
    const linked = await links(admin, documentId);
    expect(linked).toHaveLength(2); // the lease itself and the property

    const { version } = await leaseDetail(admin, leaseId);
    const again = { id: leaseId, version, changes: { name: "Cap" } };
    await stack.http.writeOk("doc-fixtures:write:lease:update", again, admin);
    expect(await visibleTo(admin)).toEqual(["Lease Cap"]);
    expect(await links(admin, documentId)).toHaveLength(2);
  });

  test.each([
    ["bound by a save arrives through capture", "render-lease-pdf", "Lease Generated"],
    ["bound without a save arrives through the import", "bind-and-import", "Bound"],
  ])("a file a job generated and %s", async (_name, job, title) => {
    const { as, admin, propertyId, runJob } = await office();
    const leaseId = await create(admin, "lease", { name: "Generated", propertyId });
    const { version } = await leaseDetail(admin, leaseId);
    await runJob(job, { leaseId, version });
    expect(await documentsOf(as("LeaseReader"), "lease", leaseId)).toEqual([title]);
  });
});

describe("import", () => {
  test("is reserved for the system user", async () => {
    const { admin, propertyId } = await office();
    const payload = {
      id: crypto.randomUUID(),
      title: "x",
      category: "id",
      fileRefId: crypto.randomUUID(),
      links: [{ entityType: "property", entityId: propertyId }],
    };
    expect(await write(admin, "import", payload)).toBe(403);
  });

  test("keeps the id and changes nothing when repeated, even once archived", async () => {
    const { as, admin, runJob } = await office();
    const id = crypto.randomUUID();
    const expectImportedOnce = async () => {
      expect(await visibleTo(as("PropertyReader"))).toEqual(["Imported"]);
      expect(await documentIds(as("PropertyReader"))).toEqual([id]);
      expect(await links(admin, id)).toHaveLength(1);
    };
    await runJob("import-document", { id });
    await runJob("import-document", { id });
    await expectImportedOnce();

    await runJob("archive-document", { id });
    await runJob("import-document", { id });
    await expectImportedOnce();
  });

  test("can bring in a deleted document", async () => {
    const { admin, runJob } = await office();
    const id = crypto.randomUUID();
    for (const _run of ["first", "repeated"]) {
      await runJob("import-document", { id, deleted: true });
      expect(await documentIds(admin)).toEqual([]);
      expect(await documentIds(admin, { includeDeleted: true })).toEqual([id]);
      expect(await links(admin, id)).toHaveLength(1);
    }
  });

  test("refuses an id that belongs to another record and links nothing", async () => {
    const { admin, propertyId: id, runJob } = await office();
    await expect(runJob("import-document", { id })).rejects.toThrow("belongs to another record");
    expect(await links(admin, id)).toEqual([]);
    expect(await documentIds(admin, { includeDeleted: true })).toEqual([]);
  });
});

test("deleting a document keeps the file with the record it came from", async () => {
  const { admin, lease } = await office();
  const leaseId = await lease("Keep");
  const [id = ""] = await documentIds(admin);
  const { version } = await documentDetail(admin, id);
  expect(await write(admin, "filed-document:delete", { id, version })).toBe(200);
  expect(await visibleTo(admin)).toEqual([]);

  const { file } = await leaseDetail(admin, leaseId);
  const download = await stack.app.request(`/api/files/${file}`, {
    headers: { Authorization: `Bearer ${await stack.jwt.sign(admin)}` },
  });
  expect(download.status).toBe(200);
});
