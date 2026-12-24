// Who sees a filed document: the gate needs a readable linked record AND a readable file owner.
// Whoever cannot see a document cannot write it either.
import { beforeAll, describe, expect, test } from "bun:test";
import { documentIdForFile } from "../aggregate-id.ts";
import { DocumentsQueries } from "../constants.ts";
import { type DocumentsStage, documentsStage } from "./documents-stage.ts";

type Office = Awaited<ReturnType<DocumentsStage["office"]>>;
type User = Office["admin"];

const stage = documentsStage();
const { stack, office, create, upload, fileDocument, link, visibleTo, documentsOf } = stage;

const expiryCounts = (user: User, payload: Record<string, unknown> = {}) =>
  stack.http.queryOk("documents:query:expiry-overview", payload, user);
const NOTHING = { expired: 0, expiring: 0, valid: 0, none: 0 };

describe("documents visibility", () => {
  test("a contract captured from a lease stays hidden from a property-only reader", async () => {
    const { as, admin, propertyId, lease } = await office();
    const leaseId = await lease("L1");

    // linked to lease AND property, but the file belongs to the lease
    const propertyReader = as("PropertyReader");
    expect(await documentsOf(propertyReader, "property", propertyId)).toEqual([]);
    expect(await visibleTo(propertyReader)).toEqual([]);
    expect(await expiryCounts(propertyReader)).toEqual(NOTHING);

    const leaseReader = as("LeaseReader");
    expect(await documentsOf(leaseReader, "lease", leaseId)).toEqual(["Lease L1"]);
    expect(await visibleTo(leaseReader)).toEqual(["Lease L1"]);
    expect(await visibleTo(admin)).toEqual(["Lease L1"]);
  });

  test("a directly uploaded document is visible through its linked record only", async () => {
    const { as, admin, propertyId, lease } = await office();
    const documentId = await fileDocument(admin, "Insurance");
    const propertyReader = as("PropertyReader");

    // unlinked: admin roles only
    expect(await visibleTo(admin)).toEqual(["Insurance"]);
    expect(await visibleTo(propertyReader)).toEqual([]);

    expect(await link(admin, documentId, "property", propertyId)).toBe(200);
    expect(await documentsOf(propertyReader, "property", propertyId)).toEqual(["Insurance"]);
    expect(await visibleTo(as("Nobody"))).toEqual([]);
    expect(await documentsOf(as("Nobody"), "property", propertyId)).toEqual([]);

    // anyLink (default): one readable link is enough, a further link to a lease changes nothing
    expect(await link(admin, documentId, "lease", await lease("L-any"))).toBe(200);
    expect(await documentsOf(propertyReader, "property", propertyId)).toEqual(["Insurance"]);
  });

  test("a file in a field the viewer may not read hides the document", async () => {
    const { as, admin, lease } = await office();
    const leaseId = await lease("L2", { secret: await upload(admin, "lease", "secret") });

    const both = ["Lease L2", "Secret"];
    expect(await documentsOf(as("LeaseReader", "SecretReader"), "lease", leaseId)).toEqual(both);
    expect(await documentsOf(as("LeaseReader"), "lease", leaseId)).toEqual(["Lease L2"]);
    expect(await visibleTo(admin)).toEqual(both);
  });

  test.each([
    // no query handler at all: hidden from every role
    ["memo", ["PropertyReader", "MemoReader"], []],
    // an open liveEntities query names it, but only its admin-only detail query counts
    ["vault", ["PropertyReader"], ["Vault"]],
  ])("a file of a %s follows the query handlers of its owner", async (entity, roles, forAdmin) => {
    const { as, admin, propertyId } = await office();
    await create(admin, entity, { name: "X", propertyId, file: await upload(admin, entity) });

    expect(await documentsOf(as(...roles), "property", propertyId)).toEqual([]);
    expect(await visibleTo(as(...roles))).toEqual([]);
    expect(await visibleTo(admin)).toEqual(forAdmin);
  });

  test("deleting the owner record removes its document from every list", async () => {
    const { as, admin, lease } = await office();
    const id = await lease("L3");
    expect(await visibleTo(as("LeaseReader"))).toEqual(["Lease L3"]);

    const { version } = await stage.leaseDetail(admin, id);
    await stack.http.writeOk("doc-fixtures:write:lease:delete", { id, version }, admin);

    expect(await visibleTo(as("LeaseReader"))).toEqual([]);
    expect(await visibleTo(admin)).toEqual([]);
  });
});

describe("expiry at 2026-06-15", () => {
  const EXPIRING = { field: "expiry", op: "in", value: ["expiring"] };
  const dates = ["2026-06-14", "2026-06-15", "2026-07-15", "2026-07-16", undefined];
  let home: Office;

  beforeAll(async () => {
    home = await office();
    for (const validUntil of dates) {
      await home.runJob("import-document", { id: crypto.randomUUID(), validUntil });
    }
    // An expired document whose file belongs to a lease: property readers must not count it.
    await home.lease("Hidden");
    const filters = [{ field: "title", op: "eq", value: "Lease Hidden" }];
    const [id = ""] = await stage.documentIds(home.admin, { filters });
    const { version } = await stage.documentDetail(home.admin, id);
    const changes = { validUntil: "2026-06-01" };
    expect(await stage.write(home.admin, "filed-document:update", { id, version, changes })).toBe(
      200,
    );
  });

  /** "2026-06-14 expired" for each row of the overview, sorted. */
  async function overview(user: User, filters: readonly object[] = []) {
    const page = await stack.http.queryOk<{
      rows: readonly { validUntil?: string | null; expiry: string }[];
      total: number;
    }>(DocumentsQueries.overview, { limit: 100, totalCount: true, filters }, user);
    expect(page.total).toBe(page.rows.length);
    return page.rows.map(({ validUntil, expiry }) => `${validUntil ?? "undated"} ${expiry}`).sort();
  }

  test("each row carries its state, with the boundary days on the expiring side", async () => {
    expect(await overview(home.as("PropertyReader"))).toEqual([
      "2026-06-14 expired",
      "2026-06-15 expiring",
      "2026-07-15 expiring",
      "2026-07-16 valid",
      "undated none",
    ]);
  });

  test("the expiring filter returns exactly the expired and the expiring documents", async () => {
    const expired = "2026-06-14 expired";
    const expiring = ["2026-06-15 expiring", "2026-07-15 expiring"];
    const reader = home.as("PropertyReader");
    expect(await overview(reader, [EXPIRING])).toEqual([expired, ...expiring]);
    // other filter clauses pass through next to it
    const fromToday = { field: "validUntil", op: "gte", value: "2026-06-15" };
    expect(await overview(reader, [EXPIRING, fromToday])).toEqual(expiring);
  });

  test("a document behind a host or file owner the role cannot read never appears", async () => {
    for (const filters of [[], [EXPIRING]]) {
      expect(await overview(home.as("Nobody"), filters)).toEqual([]);
      expect(await overview(home.admin, filters)).toContain("2026-06-01 expired");
    }
    expect(await visibleTo(home.as("PropertyReader"))).toEqual(Array(5).fill("Imported"));
  });

  test("the counts of a record follow the viewer's gate", async () => {
    const record = { entityType: "property", entityId: home.propertyId };
    const reader = home.as("PropertyReader");
    const counts = { expired: 1, expiring: 2, valid: 1, none: 1 };
    expect(await expiryCounts(reader, record)).toEqual(counts);
    expect(await expiryCounts(home.as("Nobody"), record)).toEqual(NOTHING);

    const past = { field: "validUntil", op: "lt", value: "2026-06-15" };
    expect(await visibleTo(reader, { filters: [past] })).toEqual(["Imported"]);
  });
});

/** The caller may edit both properties, so only the document's own visibility can refuse. */
async function expectWritesRefused(
  { write, link, unlink, links, create, documentDetail }: DocumentsStage,
  { admin, propertyId }: Office,
  editor: User,
  id: string,
): Promise<void> {
  const freePropertyId = await create(admin, "property", { name: "Free street 2" });
  const state = async () => [await documentDetail(admin, id), await links(admin, id)];
  const before = await state();
  const { version } = await documentDetail(admin, id);
  const changes = { title: "Taken over" };

  expect([
    await write(editor, "filed-document:update", { id, version, changes }),
    await write(editor, "filed-document:delete", { id, version }),
    await link(editor, id, "property", freePropertyId),
    await unlink(editor, id, "property", propertyId),
  ]).toEqual([404, 404, 404, 404]);
  expect(await state()).toEqual(before);
}

test("a document hidden by readAccess cannot be changed, deleted, linked or unlinked", async () => {
  const home = await office();
  const { file } = await stage.leaseDetail(home.admin, await home.lease("Hidden"));
  const documentId = documentIdForFile(home.admin.tenantId, file);
  await expectWritesRefused(stage, home, home.as("NoContracts"), documentId);
});

// A document on a team's lease and on a shared property stays with readers of the lease, even
// though everyone can read the property.
describe('linkReadMode "allLinks"', () => {
  const strict = documentsStage("allLinks");

  test("only a reader of every linked record sees the document", async () => {
    const { as, admin, propertyId, lease } = await strict.office();
    const leaseId = await lease("Team A");
    const documentId = await strict.fileDocument(admin, "Handover");
    expect(await strict.link(admin, documentId, "lease", leaseId)).toBe(200);
    expect(await strict.link(admin, documentId, "property", propertyId)).toBe(200);

    expect(await strict.documentsOf(as("PropertyReader"), "property", propertyId)).toEqual([]);
    expect(await strict.visibleTo(as("PropertyReader"))).toEqual([]);
    expect(await strict.visibleTo(as("LeaseReader"))).toEqual([]);

    const readsBoth = as("PropertyReader", "LeaseReader");
    const all = ["Handover", "Lease Team A"];
    expect(await strict.documentsOf(readsBoth, "property", propertyId)).toEqual(all);
    expect(await strict.visibleTo(readsBoth)).toEqual(all);
    expect(await strict.visibleTo(admin)).toEqual(all);
  });

  test("a hidden document cannot be changed, deleted, linked or unlinked", async () => {
    const home = await strict.office();
    const leaseId = await home.lease("Other team");
    const { file } = await strict.leaseDetail(home.admin, leaseId);
    const documentId = documentIdForFile(home.admin.tenantId, file);
    // the editor reads the property but not the lease, so allLinks hides the document
    expect(await strict.link(home.admin, documentId, "lease", leaseId)).toBe(200);
    const editor = home.as("PropertyReader", "PropertyEditor");
    await expectWritesRefused(strict, home, editor, documentId);
  });
});
