import { expect, test } from "bun:test";
import type { FieldDefinition } from "@cosmicdrift/kumiko-types/fields";
import { textEntity } from "../../__tests__/boot-fixtures.ts";
import { defineFeature } from "../../define-feature.ts";
import {
  createEmbeddedField,
  createEntity,
  createMoneyField,
  createTextField,
} from "../../factories.ts";
import { FIELD_CHANGE_REQUEST_ENTITY_NAME } from "../../field-approval.ts";
import { validateFieldApproval } from "../field-approval.ts";
import { ruleIdOf } from "./_access-fixtures.ts";

const plaintext = { personal: false, reason: "technical_reference" } as const;

/** A contact with this `iban` field; `requestParents` are the change request's allowed parents. */
const approving =
  (iban: FieldDefinition, requestParents: string[] | "no request entity" = ["contact"]) =>
  () => {
    const feature = defineFeature("fa", (r) => {
      r.entity(createEntity({ name: "contact", fields: { iban } }));
      if (requestParents === "no request entity") return;
      const { fields } = textEntity("request", ["entityType", "entityId"]);
      const parentRef = { entityTypeField: "entityType", entityIdField: "entityId" };
      r.entity(
        createEntity({
          name: FIELD_CHANGE_REQUEST_ENTITY_NAME,
          fields,
          parentRef: { ...parentRef, allowedTypes: requestParents },
        }),
      );
    });
    validateFieldApproval(feature, new Map([[feature.name, feature]]), undefined);
  };

const approve = ["Accountant"];
const gated = createTextField({ ...plaintext, access: { approve, write: approve } });

test.each<[string, FieldDefinition]>([
  [
    "approve roles that may write the field",
    createTextField({ ...plaintext, access: { approve, write: ["Accountant", "PM"] } }),
  ],
  [
    "a subject-encrypted field",
    createTextField({ personal: "self", find: "secret", access: { approve, write: approve } }),
  ],
])("accepts %s", (_name, field) => {
  expect(approving(field)).not.toThrow();
});

test.each<[string, string, () => void]>([
  [
    "empty approve",
    "approve-roles-empty",
    approving(createTextField({ ...plaintext, access: { approve: [] } })),
  ],
  [
    "an approve role outside write",
    "approve-outside-write",
    approving(createTextField({ ...plaintext, access: { approve, write: ["PM"] } })),
  ],
  [
    "approve without access.write",
    "needs-write",
    approving(createTextField({ ...plaintext, access: { approve } })),
  ],
  [
    "an encrypted field without a subject",
    "secret-field",
    approving(
      createTextField({ ...plaintext, encrypted: true, access: { approve, write: approve } }),
    ),
  ],
  ["a non-scalar field", "field-type", approving(createMoneyField({ access: { approve } }))],
  [
    "an embedded sub-field",
    "embedded-sub-field",
    approving(
      createEmbeddedField({
        iban: { type: "text", allowPlaintext: "test_fixture", access: { approve } },
      }),
    ),
  ],
  ["a missing request entity", "needs-feature", approving(gated, "no request entity")],
  ["a host that is no allowed parent", "needs-feature", approving(gated, ["other"])],
])("rejects %s as %s", (_name, rule, check) => {
  expect(ruleIdOf(check)).toBe(`field-approval/${rule}`);
});
