// What a mail takes from a tenant: the name in its layout and its attachments. Both come from the
// sending tenant, and only a template may also use a file of the system tenant.

import { describe, expect, test } from "bun:test";
import {
  defineFeature,
  SYSTEM_TENANT_ID,
  type TenantId,
  templateVariable,
} from "@cosmicdrift/kumiko-framework/engine";
import {
  createFileContext,
  createFilesFeature,
  createInMemoryFileProvider,
  fileRefsTable,
} from "@cosmicdrift/kumiko-framework/files";
import { seedRow, userOfNewTenant } from "@cosmicdrift/kumiko-testing/helpers";
import { BRANDING_QN, createBrandingFeature } from "../../branding/index.ts";
import { fileContextForTenant } from "../../file-foundation/index.ts";
import { createTenantSettingsFeature } from "../../tenant-settings/index.ts";
import { createEmailAttachmentReader } from "../channel-context.ts";
import { deliverySuite } from "./delivery-stage.ts";

const HELLO = "content-probe:notify:hello";
const probe = defineFeature("content-probe", (r) => {
  r.requires({ features: ["delivery"] });
  r.notification({
    name: "hello",
    variables: { name: templateVariable.text({ required: true }) },
    template: { en: { body: '<p>Hello <span data-variable="name"></span></p>' } },
    meta: { en: { subject: "Hello" } },
  });
});

const { stack, send, transport } = deliverySuite({
  features: [createTenantSettingsFeature(), createBrandingFeature(), createFilesFeature(), probe],
});

test("a mail sent at once carries the name of its own tenant and no other", async () => {
  const [branded, plain] = [userOfNewTenant(["TenantAdmin"]), userOfNewTenant()];
  const branding = { key: BRANDING_QN.title, value: "Muster AG", scope: "tenant" };
  await stack.http.writeOk("config:write:set", branding, branded);
  const mailOf = async ({ id, tenantId }: typeof plain) => {
    const email = `${id}@test.local`;
    await send(tenantId, HELLO, { route: { email }, data: { name: "Ada" }, immediate: true });
    return transport.sent.find(({ to }) => to === email)?.html;
  };
  expect(await mailOf(branded)).toContain("Muster AG");
  const plainMail = await mailOf(plain);
  expect(plainMail).toContain("Ada");
  expect(plainMail).not.toContain("Muster AG");
});

describe("an attachment", () => {
  const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
  const provider = createInMemoryFileProvider();
  type Provider = Pick<typeof provider, keyof typeof provider>;

  /** A stored file of the tenant; its key may start with the tenant that owned it before. */
  async function storedFile(
    tenantId: TenantId,
    { mimeType = "image/png", keyOwner = tenantId } = {},
  ): Promise<string> {
    const id = crypto.randomUUID();
    const storageKey = `${keyOwner}/${id}/logo`;
    await provider.write(storageKey, PNG, mimeType);
    await seedRow(
      stack.db,
      fileRefsTable,
      { id, tenantId, storageKey, fileName: "logo", mimeType, size: PNG.length },
      { projectionOnly: "test needs a file of a tenant that did not upload it" },
    );
    return id;
  }
  const inline = (fileRefId: string) => ({ kind: "inline", cid: "logo", fileRefId }) as const;
  const file = (fileRefId: string) => ({ kind: "file", fileRefId, fileName: "logo.png" }) as const;

  const newTenant = () => userOfNewTenant().tenantId;
  /** Reads for a mail of the tenant from a store that reaches the files of every tenant. */
  const readerOf = (tenantId: TenantId, store: Provider = provider) =>
    createEmailAttachmentReader(stack.db, stack.registry, tenantId, undefined, (owner) =>
      createFileContext(async () => store, owner),
    );
  /** The same without a provider resolver: the job reaches the files of its own tenant only. */
  const readerOfOneTenant = (tenantId: TenantId) => {
    const job = { services: { files: createFileContext(async () => provider, tenantId) } };
    return createEmailAttachmentReader(stack.db, stack.registry, tenantId, undefined, (owner) =>
      fileContextForTenant(job, tenantId, owner),
    );
  };

  test("of the system tenant is read for a template, never for a caller", async () => {
    const read = readerOf(newTenant());
    const ref = file(await storedFile(SYSTEM_TENANT_ID));
    expect((await read(ref, "template"))?.content).toEqual(PNG);
    expect(await read(ref, "message")).toBeNull();
    expect(await read(ref)).toBeNull();
  });

  test("of the sending tenant is read for a caller, one of another tenant never", async () => {
    const tenantId = newTenant();
    const read = readerOf(tenantId);
    expect((await read(file(await storedFile(tenantId)), "message"))?.content).toEqual(PNG);
    const foreign = file(await storedFile(newTenant()));
    expect(await read(foreign, "message")).toBeNull();
    expect(await read(foreign, "template")).toBeNull();
  });

  test("the job cannot reach is left out, a handed-over one is read by its owner", async () => {
    const tenantId = newTenant();
    const read = readerOfOneTenant(tenantId);
    const systemLogo = inline(await storedFile(SYSTEM_TENANT_ID));
    expect(await read(systemLogo, "template")).toBeNull();
    const handedOver = inline(await storedFile(tenantId, { keyOwner: newTenant() }));
    expect((await read(handedOver, "template"))?.content).toEqual(PNG);
  });

  test("shown inside the mail has to be an image", async () => {
    const tenantId = newTenant();
    const read = readerOf(tenantId);
    const text = await storedFile(tenantId, { mimeType: "text/plain" });
    expect(await read(inline(text), "template")).toBeNull();
    const image = await storedFile(tenantId);
    expect((await read(inline(image), "template"))?.content).toEqual(PNG);
  });

  test("whose content is gone is left out, a storage error lets the job retry", async () => {
    const tenantId = newTenant();
    const logo = inline(await storedFile(tenantId));
    expect(await readerOf(tenantId, createInMemoryFileProvider())(logo, "template")).toBeNull();
    const read = () => Promise.reject(new Error("storage timeout"));
    const failing = readerOf(tenantId, { ...provider, read });
    await expect(failing(logo, "template")).rejects.toThrow("storage timeout");
  });
});
