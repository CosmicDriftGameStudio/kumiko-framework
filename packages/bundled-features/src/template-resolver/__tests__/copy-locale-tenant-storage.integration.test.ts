// A tenant's files can live in its own storage provider. copy-locale of a system template has to
// read the system files from the system tenant's provider, not from the caller's.

import { expect, test } from "bun:test";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import { SYSTEM_TENANT_ID } from "@cosmicdrift/kumiko-framework/engine";
import {
  createInMemoryFileProvider,
  fileRefsTable,
  withUploadLedger,
} from "@cosmicdrift/kumiko-framework/files";
import { userOfNewTenant } from "@cosmicdrift/kumiko-testing/helpers";
import { templateResourcesTable } from "../table.ts";
import { mail, templateSuite } from "./template-stage.ts";

const admin = userOfNewTenant();
const systemProvider = createInMemoryFileProvider();
const tenantProvider = createInMemoryFileProvider();
const unusedProvider = createInMemoryFileProvider();
const providers = new Map([
  [SYSTEM_TENANT_ID, systemProvider],
  [admin.tenantId, tenantProvider],
]);

const { stack, as, system, freshSlug } = templateSuite({
  files: { storageProvider: unusedProvider },
  extraContext: ({ db }) => ({
    _fileProviderResolver: withUploadLedger(
      async (tenantId) => providers.get(tenantId) ?? unusedProvider,
      db,
    ),
  }),
});
const tenantAdmin = as(admin);

async function systemTemplateWithLogo() {
  const slug = freshSlug();
  const { id: templateId } = await system.saveSystem(mail(slug));
  const { fileRefId } = await system.call<{ fileRefId: string }>("resourceUpload", {
    sourceFileRefId: await system.uploadImage(),
    templateId,
    key: "logo",
    tenantIdOverride: SYSTEM_TENANT_ID,
  });
  return { fileRefId, copy: { slug, kind: "mail", fromLocale: "de", toLocale: "en" } };
}

test("the system template's file is stored again in the caller's provider", async () => {
  const { copy } = await systemTemplateWithLogo();
  const before = tenantProvider.keys().length;
  const { id } = await tenantAdmin.call("copyLocale", copy);
  const found = await tenantAdmin.call<{ linkedResources: string }>("findById", { id });
  expect(Object.keys(JSON.parse(found.linkedResources))).toEqual(["logo"]);
  expect(tenantProvider.keys()).toHaveLength(before + 1);
});

test("a file whose bytes are unreadable fails the copy instead of being dropped", async () => {
  const { fileRefId, copy } = await systemTemplateWithLogo();
  const where = { id: fileRefId };
  const [file] = await selectMany<{ storageKey: string }>(stack.db, fileRefsTable, where);
  await systemProvider.delete(file?.storageKey ?? "missing");
  expect(await tenantAdmin.error("copyLocale", copy)).toMatchObject({
    httpStatus: 422,
    i18nKey: "templateResolver.errors.resource.sourceUnreadable",
  });
  const copies = { tenantId: admin.tenantId, slug: copy.slug };
  expect(await selectMany(stack.db, templateResourcesTable, copies)).toEqual([]);
});
