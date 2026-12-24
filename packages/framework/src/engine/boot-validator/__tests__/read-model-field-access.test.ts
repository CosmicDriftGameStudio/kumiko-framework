import { describe, expect, test } from "bun:test";
import type { FeatureRegistrar } from "@cosmicdrift/kumiko-types/feature-registrar";
import type { EntityDefinition, FieldDefinition } from "@cosmicdrift/kumiko-types/fields";
import * as z from "zod";
import { buildEntityTable } from "../../../db/table-builder.ts";
import { validateBoot } from "../../__tests__/boot-fixtures.ts";
import { plaintextText } from "../../__tests__/plaintext-fields.ts";
import { defineFeature } from "../../define-feature.ts";
import { createEmbeddedField, createEntity, createFilesField } from "../../factories.ts";

const adminsOnly = { access: { read: ["Admin"] } };
const restrictedNote = { note: { ...plaintextText, ...adminsOnly } };

const entityWith = (name: string, fields: Record<string, FieldDefinition>) =>
  createEntity({
    name,
    table: `fw_read_model_field_access_${name.replaceAll("-", "_")}`,
    fields: { title: plaintextText, ...fields },
  });

function project(
  r: FeatureRegistrar<string>,
  source: string | string[],
  entity: EntityDefinition,
  event = "ticket.created",
) {
  const table = buildEntityTable(entity);
  r.projection({ name: entity.name, source, table, entity, apply: { [event]: async () => {} } });
}

/** Dispatch filters only r.entity entities, so a rule on a projection entity never applies. */
const bootingMailbox = (source: string | string[], entity: EntityDefinition) => () => {
  const mailbox = defineFeature("mailbox", (r) => {
    r.defineEvent("mail-received", z.object({}), { piiFields: "none" });
    project(r, source, entity, "mailbox:event:mail-received");
  });
  validateBoot([mailbox]);
};

describe("field read rules on read-model entities", () => {
  const bootingReadModel = (fields: Record<string, FieldDefinition>) =>
    bootingMailbox("mail-view", {
      ...entityWith("mail-view", fields),
      access: { read: { User: "all" } },
    });

  test("a read model whose fields carry no read rule boots", () => {
    expect(bootingReadModel({ files: createFilesField() })).not.toThrow();
  });

  test.each<[string, Record<string, FieldDefinition>, RegExp]>([
    [
      "a field with access.read",
      restrictedNote,
      /read-model entity "mail-view" field "note" has a read rule/,
    ],
    [
      "a writeOnly field",
      { token: { ...plaintextText, writeOnly: true, sensitive: true } },
      /read-model entity "mail-view" field "token" has a read rule/,
    ],
    [
      "an embedded sub-field with access.read",
      {
        attachment: createEmbeddedField(
          { photos: { type: "files", ...adminsOnly } },
          { personal: false, reason: "is_business_data" },
        ),
      },
      /read-model entity "mail-view" field "attachment" sub-field "photos" has a read rule/,
    ],
  ])("%s fails the boot", (_name, fields, message) => {
    expect(bootingReadModel(fields)).toThrow(message);
  });
});

// Only the r.entity of a projection's own source is filtered by dispatch.
describe("field read rules on other projection entities", () => {
  const plainTicket = entityWith("ticket", {});
  const restrictedTicket = entityWith("ticket", restrictedNote);
  const bootingHelpdesk = (ticket: EntityDefinition, projected: EntityDefinition) => () => {
    const helpdesk = defineFeature("helpdesk", (r) => {
      r.entity(ticket);
      project(r, "ticket", projected);
    });
    validateBoot([helpdesk]);
  };

  test("a projection that carries its own source's r.entity boots", () => {
    expect(bootingHelpdesk(restrictedTicket, restrictedTicket)).not.toThrow();
  });

  test.each<[string, () => void, RegExp]>([
    [
      "fed by several streams",
      bootingMailbox(["mail-a", "mail-b"], entityWith("mail-digest", restrictedNote)),
      /read-model entity "mail-digest" field "note" has a read rule.*projection "mail-digest"/,
    ],
    [
      "of the feature's own r.entity with a separate entity",
      bootingHelpdesk(plainTicket, entityWith("ticket-summary", restrictedNote)),
      /read-model entity "ticket-summary" field "note" has a read rule/,
    ],
    [
      "with a separate entity that reuses its source's fields",
      bootingHelpdesk(restrictedTicket, { ...restrictedTicket, name: "ticket-summary" }),
      /read-model entity "ticket-summary" field "note" has a read rule/,
    ],
    [
      "over another feature's r.entity",
      () => {
        const helpdesk = defineFeature("helpdesk", (r) => {
          r.entity(plainTicket);
        });
        const reporting = defineFeature("reporting", (r) => {
          project(r, "ticket", entityWith("ticket-report", restrictedNote));
        });
        validateBoot([helpdesk, reporting]);
      },
      /\[Feature reporting\] read-model entity "ticket-report" field "note" has a read rule/,
    ],
  ])("a projection %s fails the boot", (_name, boot, message) => {
    expect(boot).toThrow(message);
  });
});
