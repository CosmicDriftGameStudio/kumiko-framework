// The two ways to a file of another tenant: its entity declares crossTenantFileRead and the
// declared query admits the user, or a SystemAdmin reads a file of the system tenant.

import { beforeAll, describe, expect, test } from "bun:test";
import { colleagueOf, userOfNewTenant } from "@cosmicdrift/kumiko-testing/helpers";
import type { DerivativeRendererPlugin } from "@cosmicdrift/kumiko-types/derivatives-types";
import * as z from "zod";
import {
  createEntity,
  createFileField,
  createImageField,
  defineFeature,
  EXT_DERIVATIVE_RENDERER,
  type SessionUser,
} from "../../engine/index.ts";
import { SYSTEM_TENANT_ID } from "../../engine/types/index.ts";
import { createTestUser } from "../../seeding/seed-users.ts";
import { filesStage, PDF_TEXT, pdfFile, pngBytes, pngFile, requiredText } from "./files-stage.ts";

// The one record the buyer view admits a grantee to; for any other id it answers null.
let sharedRecordId = "";
const VARIANT_BYTES = new Uint8Array([7, 7, 7]);
const stubRenderer: DerivativeRendererPlugin = { render: async () => VARIANT_BYTES };

const xtFeature = defineFeature("xtfiles", (r) => {
  const adminOnly = {
    write: { access: { roles: ["Admin"] } },
    read: { access: { roles: ["Admin"] } },
  };
  const request = createEntity({
    name: "request",
    table: "xt_file_read_requests",
    fields: {
      title: requiredText,
      photo: createImageField({ variants: { thumb: { maxEdge: 50 } } }),
    },
    crossTenantFileRead: {
      query: "xtfiles:query:request:buyer-view",
      reason: "traders see the photos of requests shared with them",
    },
  });
  const plain = createEntity({
    name: "plain",
    table: "xt_file_read_plains",
    fields: { title: requiredText, photo: createFileField() },
  });
  const loose = createEntity({
    name: "loose",
    table: "xt_file_read_looses",
    fields: { title: requiredText, photo: createFileField() },
    crossTenantFileRead: {
      query: "xtfiles:query:loose:buyer-view",
      reason: "declared query ignores the id and answers an empty object",
    },
  });
  for (const entity of [request, plain, loose]) r.crud(entity, adminOnly);
  const buyerView = { schema: z.object({ id: z.string() }), access: { roles: ["User"] } };
  r.queryHandler({
    ...buyerView,
    name: "request:buyer-view",
    handler: async ({ payload }) => (payload.id === sharedRecordId ? { id: sharedRecordId } : null),
  });
  r.queryHandler({ ...buyerView, name: "loose:buyer-view", handler: async () => ({}) });
  r.queryHandler({
    ...buyerView,
    name: "plain:buyer-view",
    handler: async ({ payload }) => ({ id: payload.id }),
  });
  r.extendsRegistrar(EXT_DERIVATIVE_RENDERER, {});
  r.applyExtension({ name: EXT_DERIVATIVE_RENDERER, entity: "image/png", ...stubRenderer });
});

const files = filesStage({ features: [xtFeature] });

describe("crossTenantFileRead", () => {
  const owner = userOfNewTenant(["Admin"]);
  const grantee = userOfNewTenant(["User"]);
  const foreignAdmin = colleagueOf(grantee, ["Admin"]);
  const photos = { shared: "", unshared: "", plain: "", loose: "" };

  async function photoOf(entityType: string): Promise<{ recordId: string; fileId: string }> {
    const recordId = await files.records("xtfiles", entityType).create(owner, { title: "t" });
    const target = { entityType, entityId: recordId, fieldName: "photo" };
    return { recordId, fileId: await files.upload(owner, pngFile(), target) };
  }

  beforeAll(async () => {
    const shared = await photoOf("request");
    sharedRecordId = shared.recordId;
    photos.shared = shared.fileId;
    photos.unshared = (await photoOf("request")).fileId;
    photos.plain = (await photoOf("plain")).fileId;
    photos.loose = (await photoOf("loose")).fileId;
  });

  test("a user the declared query admits reads download, download-url and meta", async () => {
    const download = await files.request(grantee, photos.shared);
    expect(download.status).toBe(200);
    expect(await download.bytes()).toEqual(pngBytes());
    const meta = await files.request(grantee, `${photos.shared}/meta`);
    expect(meta.status).toBe(200);
    expect((await meta.json()).fileName).toBe("photo.png");
    const batch = await files.request(grantee, `meta?ids=${Object.values(photos).join(",")}`);
    expect((await batch.json()).files).toEqual([expect.objectContaining({ id: photos.shared })]);
    expect(await files.statuses(`${photos.shared}/download-url`, grantee)).toEqual([200]);
  });

  test.each([
    ["the query answers null for the record", "unshared"],
    ["the query ignores the id and answers an empty object", "loose"],
    ["the entity declares no such query", "plain"],
  ] as const)("stays hidden when %s", async (_name, photo) => {
    const id = photos[photo];
    for (const path of [id, `${id}/meta`, `${id}/download-url`]) {
      expect(await files.statuses(path, grantee, owner)).toEqual([404, 200]);
    }
  });

  test("a named variant follows the query and is stored in the owner's tenant", async () => {
    const granted = await files.request(grantee, `${photos.shared}/variant/thumb`);
    expect(granted.status).toBe(200);
    expect(await granted.bytes()).toEqual(VARIANT_BYTES);
    expect((await files.stored(owner)).keys).toContainEqual(expect.stringMatching(/thumb|variant/));
    expect((await files.stored(grantee)).keys).toEqual([]);

    expect(await files.statuses(`${photos.shared}/variant/thumb`, foreignAdmin)).toEqual([404]);
    expect(await files.statuses(`${photos.unshared}/variant/thumb`, grantee)).toEqual([404]);
  });

  test("an admin of the other tenant without the query grant is refused", async () => {
    expect(await files.statuses(photos.shared, foreignAdmin)).toEqual([404]);
    expect(await files.statuses(`${photos.shared}/meta`, foreignAdmin)).toEqual([404]);
  });

  test("delete from the other tenant is refused and the file survives", async () => {
    const response = await files.request(grantee, photos.shared, { method: "DELETE" });
    expect(response.status).toBe(404);
    expect(await files.statuses(photos.shared, owner)).toEqual([200]);
  });
});

describe("files of the system tenant", () => {
  const systemOwner = createTestUser({
    id: 10,
    tenantId: SYSTEM_TENANT_ID,
    roles: ["SystemAdmin"],
  });
  const systemAdminElsewhere = userOfNewTenant(["SystemAdmin"]);
  const report = () => pdfFile("report.pdf");

  test("a SystemAdmin in a normal tenant reads one, but cannot delete it", async () => {
    const id = await files.upload(systemOwner, report());

    const meta = await files.request(systemAdminElsewhere, `${id}/meta`);
    expect(meta.status).toBe(200);
    expect((await meta.json()).fileName).toBe("report.pdf");
    const download = await files.request(systemAdminElsewhere, id);
    expect(download.status).toBe(200);
    expect(await download.text()).toBe(PDF_TEXT);
    const deleted = await files.request(systemAdminElsewhere, id, { method: "DELETE" });
    expect(deleted.status).toBe(404);
    expect(await files.statuses(id, systemAdminElsewhere)).toEqual([200]);
  });

  test.each<[string, SessionUser, SessionUser]>([
    ["a TenantAdmin gets none", systemOwner, userOfNewTenant(["TenantAdmin"])],
    [
      "a SystemAdmin gets no file of another normal tenant",
      userOfNewTenant(["Admin"]),
      systemAdminElsewhere,
    ],
  ])("%s", async (_name, owner, reader) => {
    const id = await files.upload(owner, report());
    expect(await files.statuses(id, reader, owner)).toEqual([404, 200]);
    expect(await files.statuses(`${id}/meta`, reader, owner)).toEqual([404, 200]);
  });
});
