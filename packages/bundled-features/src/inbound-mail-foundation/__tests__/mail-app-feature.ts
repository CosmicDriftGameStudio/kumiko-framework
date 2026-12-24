// An app on top of the mail foundation: records that hold a file, one of them readable only with it,
// and handlers that store, resolve and send attachments.

import { buildEntityTable } from "@cosmicdrift/kumiko-framework/db";
import {
  createEntity,
  createFileField,
  createTextField,
  defineEntityCreateHandler,
  defineEntityDetailHandler,
  defineFeature,
} from "@cosmicdrift/kumiko-framework/engine";
import { createFileRefFromBytes } from "@cosmicdrift/kumiko-framework/files";
import { probeWriteHandler } from "@cosmicdrift/kumiko-testing/helpers";
import * as z from "zod";
import { outboundMailMessageSchema, sendMailFromAccount } from "../index.ts";
import { resolveOutboundAttachments } from "../outbound-attachments.ts";
import { pdf } from "./mail-stage.ts";

const title = createTextField({ personal: false, reason: "test_fixture", required: true });
const documentEntity = createEntity({
  name: "document",
  table: "mail_access_documents",
  fields: { title, file: createFileField() },
  readGate: { fileOwner: { field: "file" } },
});
export const documentTable = buildEntityTable(documentEntity);
const dossierEntity = createEntity({
  name: "dossier",
  table: "mail_access_dossiers",
  fields: { title, scan: createFileField() },
});

export const appFeature = defineFeature("mail-app", (r) => {
  r.crud(documentEntity, {
    write: { access: { roles: ["SystemAdmin"] } },
    read: { access: { roles: ["User", "TenantAdmin", "SystemAdmin"] } },
  });
  r.entity(dossierEntity);
  const admins = { access: { roles: ["TenantAdmin"] } };
  r.writeHandler(defineEntityCreateHandler("dossier", dossierEntity, admins));
  r.queryHandler(defineEntityDetailHandler("dossier", dossierEntity, admins));
  r.writeHandler(
    probeWriteHandler(
      "resolve",
      z.object({ fileIds: z.array(z.string()) }),
      async (ctx, { fileIds }) => {
        const resolved = await resolveOutboundAttachments(ctx, fileIds);
        return resolved.isSuccess ? resolved.attachments.length : resolved.failure;
      },
      ["TenantAdmin", "SystemAdmin", "Admin", "User"],
    ),
  );
  r.writeHandler(
    probeWriteHandler(
      "store-file",
      z.object({}),
      (ctx) => {
        const data = Buffer.from("stored file");
        return createFileRefFromBytes(ctx, { fileName: "a.txt", mimeType: "text/plain", data });
      },
      ["TenantAdmin"],
    ),
  );
  r.writeHandler({
    name: "send",
    description: "Sends a mail with bytes produced in the same hook, as an app's handler would.",
    agent: { expose: false },
    schema: z.object({
      accountId: z.string(),
      message: outboundMailMessageSchema,
      renderedSizes: z.array(z.number().int()),
    }),
    access: { roles: ["TenantAdmin"] },
    beforeTransaction: async ({ payload: { accountId, message, renderedSizes } }, ctx) => {
      const attachedBytes = renderedSizes.map((size) => ({
        ...pdf("rendered.pdf"),
        data: new Uint8Array(size).fill(7),
      }));
      return sendMailFromAccount(ctx, { accountId, message, attachedBytes });
    },
    handler: async (event) => ({ isSuccess: true, data: event.prepared }),
  });
});
