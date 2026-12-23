import { describe, expect, test } from "bun:test";
import { withBootValidatorFixture } from "@cosmicdrift/kumiko-testing/helpers";
import type { FeatureRegistrar } from "@cosmicdrift/kumiko-types/feature-registrar";
import type { EntityDefinition, FieldDefinition } from "@cosmicdrift/kumiko-types/fields";
import * as z from "zod";
import { buildEntityTable } from "../../../db/table-builder.ts";
import { validateBoot as validateBootRaw } from "../../boot-validator.ts";
import { defineFeature } from "../../define-feature.ts";
import {
  createEmbeddedField,
  createEntity,
  createFilesField,
  createTextField,
} from "../../factories.ts";
import type { FeatureDefinition } from "../../types/index.ts";

const title = () => createTextField({ personal: false, reason: "test_fixture" });
const restrictedNote = () =>
  createTextField({ personal: false, reason: "test_fixture", access: { read: ["Admin"] } });

function validateBoot(...features: FeatureDefinition[]): void {
  validateBootRaw(withBootValidatorFixture(features));
}

function project(
  r: FeatureRegistrar<string>,
  name: string,
  source: string | string[],
  entity: EntityDefinition,
  event = "ticket.created",
) {
  r.projection({
    name,
    source,
    table: buildEntityTable(entity),
    entity,
    apply: { [event]: async () => {} },
  });
}

function mailEvent(r: FeatureRegistrar<string>) {
  r.defineEvent("mail-received", z.object({}), { piiFields: "none" });
}

function readModelFeature(fields: Record<string, FieldDefinition>): FeatureDefinition {
  const entity = createEntity({
    name: "mail-view",
    table: "fw_read_model_field_access",
    fields: { title: title(), ...fields },
    access: { read: { User: "all" } },
  });
  return defineFeature("mailbox", (r) => {
    mailEvent(r);
    project(r, "mail-view", "mail-view", entity, "mailbox:event:mail-received");
  });
}

// Dispatch only filters fields of r.entity entities, so a rule on a projection entity is never applied.
describe("field read rules on read-model entities", () => {
  test.each<[string, Record<string, FieldDefinition>, RegExp]>([
    [
      "a field with access.read",
      { note: restrictedNote() },
      /read-model entity "mail-view" field "note" has a read rule/,
    ],
    [
      "a writeOnly field",
      {
        token: createTextField({
          personal: false,
          reason: "test_fixture",
          writeOnly: true,
          sensitive: true,
        }),
      },
      /read-model entity "mail-view" field "token" has a read rule/,
    ],
    [
      "an embedded sub-field with access.read",
      {
        attachment: createEmbeddedField(
          { photos: { type: "files", access: { read: ["Admin"] } } },
          { personal: false, reason: "is_business_data" },
        ),
      },
      /read-model entity "mail-view" field "attachment" sub-field "photos" has a read rule/,
    ],
  ])("%s fails the boot", (_name, fields, error) => {
    expect(() => validateBoot(readModelFeature(fields))).toThrow(error);
  });

  test("a read model whose fields carry no read rule boots", () => {
    expect(() => validateBoot(readModelFeature({ files: createFilesField() }))).not.toThrow();
  });
});

function projectionEntity(name: string, fields: Record<string, FieldDefinition>) {
  return createEntity({
    name,
    table: `fw_read_model_field_access_${name.replaceAll("-", "_")}`,
    fields: { title: title(), ...fields },
  });
}

// Only the r.entity of a projection's own source is filtered by dispatch.
describe("field read rules on other projection entities", () => {
  const helpdeskWith = (ticket: EntityDefinition, name: string, projected: EntityDefinition) =>
    defineFeature("helpdesk", (r) => {
      r.entity(ticket);
      project(r, name, "ticket", projected);
    });

  test("a projection fed by several streams fails the boot", () => {
    const entity = projectionEntity("mail-digest", { note: restrictedNote() });
    const feature = defineFeature("mailbox", (r) => {
      mailEvent(r);
      project(r, "mail-digest", ["mail-a", "mail-b"], entity, "mailbox:event:mail-received");
    });
    expect(() => validateBoot(feature)).toThrow(
      /read-model entity "mail-digest" field "note" has a read rule.*projection "mail-digest"/,
    );
  });

  test("a separate entity on a projection of the feature's own r.entity fails the boot", () => {
    const summary = projectionEntity("ticket-summary", { note: restrictedNote() });
    const feature = helpdeskWith(projectionEntity("ticket", {}), "ticket-summary", summary);
    expect(() => validateBoot(feature)).toThrow(
      /read-model entity "ticket-summary" field "note" has a read rule/,
    );
  });

  test("a projection over another feature's r.entity names its own entity", () => {
    const report = projectionEntity("ticket-report", { note: restrictedNote() });
    const helpdesk = defineFeature("helpdesk", (r) => {
      r.entity(projectionEntity("ticket", {}));
    });
    const reporting = defineFeature("reporting", (r) => {
      project(r, "ticket-report", "ticket", report);
    });
    expect(() => validateBoot(helpdesk, reporting)).toThrow(
      /\[Feature reporting\] read-model entity "ticket-report" field "note" has a read rule/,
    );
  });

  test("a projection that carries its own source's r.entity boots", () => {
    const ticket = projectionEntity("ticket", { note: restrictedNote() });
    expect(() => validateBoot(helpdeskWith(ticket, "ticket-copy", ticket))).not.toThrow();
  });

  test("a separate entity that reuses its source's fields fails the boot", () => {
    const ticket = projectionEntity("ticket", { note: restrictedNote() });
    const summary = {
      ...ticket,
      name: "ticket-summary",
      table: "fw_read_model_field_access_ticket_summary",
    };
    const feature = helpdeskWith(ticket, "ticket-summary", summary);
    expect(() => validateBoot(feature)).toThrow(
      /read-model entity "ticket-summary" field "note" has a read rule/,
    );
  });
});
