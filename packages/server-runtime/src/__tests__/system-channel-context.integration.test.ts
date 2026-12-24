// A system tenant mail sent outside a handler (wire hook, worker component) reads its attachments
// through the file context the wire deps carry, built from the post-buildServer AppContext.
import { expect, test } from "bun:test";
import { buildSystemChannelContext } from "@cosmicdrift/kumiko-bundled-features/delivery";
import { createTenantDb } from "@cosmicdrift/kumiko-framework/db";
import { createSystemUser, SYSTEM_TENANT_ID } from "@cosmicdrift/kumiko-framework/engine";
import {
  createFileRefFromBytes,
  createFilesFeature,
  createInMemoryFileProvider,
} from "@cosmicdrift/kumiko-framework/files";
import { testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { setupTestStackForSuite } from "@cosmicdrift/kumiko-testing/helpers";
import { makeFilesForTenant } from "../files-for-tenant.ts";

const PDF = {
  fileName: "doc.pdf",
  mimeType: "application/pdf",
  data: new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 1, 2, 3]),
};

const stack = setupTestStackForSuite(() => ({
  features: [createFilesFeature()],
  files: { storageProvider: createInMemoryFileProvider() },
}));

test.each([
  [
    "reads a system tenant file",
    SYSTEM_TENANT_ID,
    "template",
    expect.objectContaining({ content: PDF.data, contentType: PDF.mimeType }),
  ],
  ["refuses another tenant's file in a message", testTenantId(1), "message", null],
] as const)("the system channel context %s", async (_case, tenantId, origin, expected) => {
  const { db, registry } = stack;
  const filesForTenant = makeFilesForTenant(stack.context);
  const created = await createFileRefFromBytes(
    {
      db: createTenantDb({ db, tenantId }),
      services: { files: filesForTenant(tenantId) },
      registry,
      user: createSystemUser(tenantId),
    },
    PDF,
  );
  if (!created.isSuccess) throw new Error(`file ref setup failed: ${created.error.message}`);

  const { readAttachment } = buildSystemChannelContext({ db, registry, filesForTenant });
  const attachment = { kind: "file", fileRefId: created.data.id, fileName: PDF.fileName } as const;
  expect(await readAttachment?.(attachment, origin)).toEqual(expected);
});
