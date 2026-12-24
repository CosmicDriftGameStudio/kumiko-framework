// What a list or combobox reads about the rows a reference field points to. The lookup query itself
// has to withhold what the caller may not read, because the client links whatever it answers.

import { beforeAll, describe, expect, test } from "bun:test";
import {
  createEntity,
  createFileField,
  createTextField,
  defineFeature,
  from,
  type SessionUser,
} from "@cosmicdrift/kumiko-framework/engine";
import {
  createFilesFeature,
  createInMemoryFileProvider,
} from "@cosmicdrift/kumiko-framework/files";
import { createTestUser, TestUsers } from "@cosmicdrift/kumiko-framework/seeding";
import { referencedFileFieldOf } from "@cosmicdrift/kumiko-framework/ui-types";
import {
  buildMultipartBody,
  patchFileInstanceofForBunTest,
  setupTestStackForSuite,
} from "@cosmicdrift/kumiko-testing/helpers";
import {
  REFERENCE_COMBOBOX_LIMIT,
  REFERENCE_LIST_LOOKUP_LIMIT,
} from "../../hooks/reference-limits.ts";
import {
  referenceFileIdsOf,
  referenceLookupSource,
  referenceRowsByIdsPayload,
} from "../../hooks/use-reference-lookup.ts";
import { liveSession } from "../../live/__tests__/live-stage.ts";

type Rows = { readonly rows: ReadonlyArray<Record<string, unknown>> };

const { admin, user, otherTenant } = TestUsers;
const testFixture = { personal: false, reason: "test_fixture" } as const;

// Members read only the properties they manage.
const propertyEntity = createEntity({
  name: "property",
  table: "read_ref_lookup_properties",
  fields: {
    name: createTextField({ ...testFixture, required: true }),
    managerId: createTextField({ personal: "ref" }),
  },
  access: {
    read: { Admin: "all", Member: from("user:id", "managerId") },
    write: { Admin: "all" },
  },
});
const receiptEntity = createEntity({
  name: "receipt",
  table: "read_ref_file_receipts",
  fields: {
    title: createTextField({ ...testFixture, required: true }),
    scan: createFileField({ ...testFixture, access: { read: ["Admin"], write: ["Admin"] } }),
  },
});
const referenceFeature = defineFeature("ref-lookup", (r) => {
  const access = { access: { roles: ["Admin", "Member", "User"] } };
  r.crud(propertyEntity, { write: access, read: access });
  r.crud(receiptEntity, { write: access, read: access });
});

const stack = setupTestStackForSuite(() => {
  patchFileInstanceofForBunTest();
  return {
    features: [createFilesFeature(), referenceFeature],
    files: { storageProvider: createInMemoryFileProvider() },
  };
});

async function create(entity: string, values: Record<string, unknown>): Promise<string> {
  const type = `ref-lookup:write:${entity}:create`;
  return (await stack.http.writeOk<{ id: string }>(type, values, admin)).id;
}

describe("the label of a stored id", () => {
  const { queryQn } = referenceLookupSource("ref-lookup", "property", "name");
  const member = createTestUser({ id: 41, roles: ["Member"] });
  const managedCount = REFERENCE_COMBOBOX_LIMIT + 10;
  beforeAll(async () => {
    for (let index = 1; index <= managedCount; index++) {
      await create("property", { name: `Property ${index}`, managerId: member.id });
    }
  });

  async function rowsFor(payload: Record<string, unknown>): Promise<Rows["rows"]> {
    const result = await liveSession(stack, member).query<Rows>(queryQn, payload);
    if (!result.isSuccess) throw new Error(`${queryQn} failed: ${JSON.stringify(result)}`);
    return result.data.rows;
  }
  const rowsById = (id: string) =>
    rowsFor(referenceRowsByIdsPayload([id], REFERENCE_COMBOBOX_LIMIT));

  test("is resolved even where the capped first page does not contain it", async () => {
    const cappedPage = await rowsFor({ limit: REFERENCE_COMBOBOX_LIMIT });
    const cappedIds = new Set(cappedPage.map((row) => row["id"]));
    const allManaged = await rowsFor({ limit: managedCount });
    const beyondCap = allManaged.find((row) => !cappedIds.has(row["id"]));
    if (beyondCap === undefined) throw new Error("expected a managed property beyond the cap");

    const { id, name } = beyondCap;
    expect(await rowsById(String(id))).toEqual([expect.objectContaining({ id, name })]);
  });

  test("stays hidden together with the row where the caller may not read it", async () => {
    const managerId = createTestUser({ id: 42 }).id;
    expect(await rowsById(await create("property", { name: "Foreign", managerId }))).toEqual([]);
  });
});

describe("the file of a referenced row", () => {
  const { queryQn, labelKey } = referenceLookupSource("ref-lookup", "receipt", "title");
  const fileField = referencedFileFieldOf(receiptEntity);
  let receiptId: string;
  let scanFileId: string;

  beforeAll(async () => {
    const form = new FormData();
    form.append("file", new File(["%PDF-1.4 minimal"], "scan.pdf", { type: "application/pdf" }));
    const { body, contentType } = await buildMultipartBody(form);
    const Authorization = `Bearer ${await stack.jwt.sign(admin)}`;
    const headers = { Authorization, "Content-Type": contentType };
    const upload = await stack.app.request("/api/files", { method: "POST", headers, body });
    expect(upload.status).toBe(201);
    scanFileId = (await upload.json()).id;
    receiptId = await create("receipt", { title: "Roof offer", scan: scanFileId });
  });

  async function lookupAs(caller: SessionUser) {
    const payload = referenceRowsByIdsPayload([receiptId], REFERENCE_LIST_LOOKUP_LIMIT);
    const { rows } = await stack.http.queryOk<Rows>(queryQn, payload, caller);
    if (fileField === undefined) throw new Error("the receipt entity has one file field");
    return {
      labels: rows.map((row) => row[labelKey]),
      scans: rows.map((row) => row["scan"]),
      files: [...referenceFileIdsOf(rows, fileField)],
    };
  }

  test("reaches a caller who may read the file field", async () => {
    const { labels, files } = await lookupAs(admin);
    expect(labels).toEqual(["Roof offer"]);
    expect(files).toEqual([[receiptId, scanFileId]]);
  });

  test("is missing next to the label for a caller without read access on the field", async () => {
    const withoutFile = { labels: ["Roof offer"], scans: [undefined], files: [] };
    expect(await lookupAs(user)).toEqual(withoutFile);
  });

  test("stays hidden together with the row from another tenant", async () => {
    expect(await lookupAs(otherTenant)).toEqual({ labels: [], scans: [], files: [] });
  });
});
