// A recordOwned field is encrypted under `record:<entity>:<id>`
// (kms-adapter-types.ts) and forgetSubject's subjectIdSchema (crypto/kms-adapter.ts)
// validates that id as a UUID. An idType: "serial" entity would encrypt such
// a field but could never satisfy a forget-subject request for it — the boot
// guard catches that combination before it ships.

import { describe, expect, test } from "bun:test";
import type { FieldsMap, RetentionDef } from "@cosmicdrift/kumiko-types/fields";
import { plaintextText } from "../../__tests__/plaintext-fields.ts";
import { validateBoot } from "../../boot-validator.ts";
import { defineFeature } from "../../define-feature.ts";
import { defineEntityListHandler } from "../../entity-handlers.ts";
import {
  createEntity,
  createFileField,
  createReferenceField,
  createTextField,
} from "../../factories.ts";
import type { FeatureDefinition } from "../../types/index.ts";
import {
  validateEntityTenantRef,
  validateForgetWithSubject,
  validateRecordKeyHeldByOneOwner,
  validateRecordOwnedSubjects,
} from "../record-owned.ts";

// Presence/absence of the annotation is the test variable here; the factory
// cannot produce the unannotated shape.

function featureWith(
  idType: "serial" | "uuid" | undefined,
  withRecordOwnedField: boolean,
): FeatureDefinition {
  return defineFeature("notes", (r) => {
    r.entity(
      createEntity({
        name: "note",
        table: "fw2809_guard_notes",
        idType,
        fields: {
          body: withRecordOwnedField
            ? createTextField({ personal: { of: "id" }, find: "none" })
            : plaintextText,
        },
      }),
    );
  });
}

describe("validateRecordOwnedSubjects", () => {
  test("idType: 'serial' + recordOwned field fails the boot, naming entity and field", () => {
    const feature = featureWith("serial", true);
    expect(() => validateRecordOwnedSubjects(feature)).toThrow(/Feature notes/);
    expect(() => validateRecordOwnedSubjects(feature)).toThrow(/"note"/);
    expect(() => validateRecordOwnedSubjects(feature)).toThrow(/"body"/);
  });

  test("idType: 'uuid' + recordOwned field boots fine", () => {
    const feature = featureWith("uuid", true);
    expect(() => validateRecordOwnedSubjects(feature)).not.toThrow();
  });

  test("idType omitted (default uuid) + recordOwned field boots fine", () => {
    const feature = featureWith(undefined, true);
    expect(() => validateRecordOwnedSubjects(feature)).not.toThrow();
  });

  test("idType: 'serial' without any recordOwned field boots fine", () => {
    const feature = featureWith("serial", false);
    expect(() => validateRecordOwnedSubjects(feature)).not.toThrow();
  });
});

describe("validateForgetWithSubject", () => {
  type EmailStance = "none" | "self" | "record";

  function forgetFeature(
    stance: EmailStance,
    retention?: { keepFor: string; strategy: "blockDelete" },
  ): FeatureDefinition {
    const email =
      stance === "self"
        ? createTextField({ personal: "self", find: "none" })
        : stance === "record"
          ? createTextField({ personal: { of: "id" }, find: "none" })
          : plaintextText;
    return defineFeature("subscribers", (r) => {
      r.entity(
        createEntity({
          table: "forget_with_subject_subscribers",
          forgetWithSubject: true,
          ...(retention && { retention }),
          fields: { email },
          name: "subscriber",
        }),
      );
    });
  }

  test("an entity without any subject field fails the boot, naming the entity", () => {
    const feature = forgetFeature("none");
    expect(() => validateForgetWithSubject(feature)).toThrow(
      /forget-with-subject|forgetWithSubject/,
    );
    expect(() => validateForgetWithSubject(feature)).toThrow(/"subscriber"/);
  });

  test("retention blockDelete fails the boot", () => {
    const feature = forgetFeature("self", { keepFor: "10y", strategy: "blockDelete" });
    expect(() => validateForgetWithSubject(feature)).toThrow(/blockDelete/);
  });

  test("a personal: 'self' field boots fine", () => {
    expect(() => validateForgetWithSubject(forgetFeature("self"))).not.toThrow();
  });

  test("a personal: { of: 'id' } field boots fine", () => {
    expect(() => validateForgetWithSubject(forgetFeature("record"))).not.toThrow();
  });
});

describe("keyDiesWithRow", () => {
  const ownName = () => createTextField({ personal: "self", find: "none" });

  function contactsFeature(
    fields: FieldsMap,
    entity: { keyDiesWithRow?: true; retention?: RetentionDef } = { keyDiesWithRow: true },
  ): FeatureDefinition {
    const contact = createEntity({
      name: "contact",
      table: "key_dies_with_row_contacts",
      fields,
      ...entity,
    });
    return defineFeature("contacts", (r) => {
      r.entity(contact);
      r.queryHandler(
        defineEntityListHandler("contact", contact, { access: { roles: ["TenantAdmin"] } }),
      );
    });
  }

  // The tickets live in another feature and store their title under user:<contact id>.
  const ticketsFeature = defineFeature("tickets", (r) => {
    r.entity(
      createEntity({
        name: "ticket",
        table: "key_dies_with_row_tickets",
        fields: {
          contactId: createReferenceField({
            entity: "contacts:contact",
            required: true,
            personal: false,
            reason: "technical_reference",
          }),
          title: createTextField({ personal: { of: "contactId" }, find: "none" }),
        },
      }),
    );
  });

  test("an entity without a key of its own fails the boot", () => {
    expect(() => validateBoot([contactsFeature({ name: plaintextText })])).toThrow(
      /"contact" declares keyDiesWithRow but has no personal: "self"/,
    );
  });

  test("retention blockDelete fails the boot", () => {
    const feature = contactsFeature(
      { name: ownName() },
      { keyDiesWithRow: true, retention: { keepFor: "10y", strategy: "blockDelete" } },
    );
    expect(() => validateBoot([feature])).toThrow(/"contact" declares keyDiesWithRow.*blockDelete/);
  });

  const recordKeyed = () => createTextField({ personal: { of: "id" }, find: "none" });

  test.each([
    { keyed: "self", name: ownName() },
    { keyed: "record", name: recordKeyed() },
  ])(
    "a field of another feature under user:<id> fails the boot, naming both places ($keyed)",
    ({ name }) => {
      const boot = () => validateBoot([contactsFeature({ name }), ticketsFeature]);
      expect(boot).toThrow(/\[Feature contacts\] entity "contact"/);
      expect(boot).toThrow(/\[Feature tickets\] entity "ticket" field "title"/);
    },
  );

  test("an entity with a key nobody else can use boots fine", () => {
    for (const name of [ownName(), recordKeyed()]) {
      expect(() => validateBoot([contactsFeature({ name })])).not.toThrow();
    }
  });

  test("a shared key without the declaration boots fine", () => {
    expect(() =>
      validateBoot([contactsFeature({ name: ownName() }, {}), ticketsFeature]),
    ).not.toThrow();
  });
});

describe("validateRecordKeyHeldByOneOwner", () => {
  function selfKeyedFeature(fields: FieldsMap): FeatureDefinition {
    return defineFeature("slips", (r) =>
      r.entity(createEntity({ name: "slip", table: "record_key_one_owner_slips", fields })),
    );
  }

  const ref = () => createTextField({ personal: "ref" });
  const withRecordOwned = () =>
    selfKeyedFeature({
      ownerId: ref(),
      name: createTextField({ personal: { of: "ownerId", whenAbsent: "self" }, find: "none" }),
      body: createTextField({ personal: { of: "id" }, find: "none" }),
    });

  test("a whenAbsent self field next to a recordOwned field fails the boot", () => {
    const feature = withRecordOwned();
    expect(() => validateRecordKeyHeldByOneOwner(feature)).toThrow(/"slip"/);
    expect(() => validateRecordKeyHeldByOneOwner(feature)).toThrow(/"body"/);
    expect(() => validateRecordKeyHeldByOneOwner(feature)).toThrow(/recordOwned/);
  });

  test("whenAbsent self fields of two owner fields fail the boot", () => {
    const feature = selfKeyedFeature({
      ownerId: ref(),
      reviewerId: ref(),
      name: createTextField({ personal: { of: "ownerId", whenAbsent: "self" }, find: "none" }),
      verdict: createTextField({
        personal: { of: "reviewerId", whenAbsent: "self" },
        find: "none",
      }),
    });
    expect(() => validateRecordKeyHeldByOneOwner(feature)).toThrow(/"ownerId"/);
    expect(() => validateRecordKeyHeldByOneOwner(feature)).toThrow(/"reviewerId"/);
  });

  test("several whenAbsent self fields of one owner boot fine", () => {
    const feature = selfKeyedFeature({
      ownerId: ref(),
      reviewerId: ref(),
      name: createTextField({ personal: { of: "ownerId", whenAbsent: "self" }, find: "none" }),
      code: createTextField({ personal: { of: "ownerId", whenAbsent: "self" }, find: "none" }),
      note: createTextField({ personal: { of: "reviewerId", whenAbsent: "tenant" }, find: "none" }),
      label: createTextField({ personal: "self", find: "none" }),
    });
    expect(() => validateRecordKeyHeldByOneOwner(feature)).not.toThrow();
  });

  test("validateBoot runs the rule", () => {
    expect(() => validateBoot([withRecordOwned()])).toThrow(/recordOwned/);
  });
});

describe("validateEntityTenantRef", () => {
  function tenantRefFeature(tenantRef: string, extra: FieldsMap = {}): FeatureDefinition {
    return defineFeature("refs", (r) => {
      r.entity(
        createEntity({
          name: "imported-dealer",
          table: "fw_tenant_ref_dealers",
          tenantRef,
          fields: {
            dealerTenantId: plaintextText,
            email: createTextField({ personal: { of: "id" }, find: "none" }),
            ...extra,
          },
        }),
      );
    });
  }

  test("a text field with record-keyed personal data boots fine", () => {
    expect(() => validateEntityTenantRef(tenantRefFeature("dealerTenantId"))).not.toThrow();
  });

  test("a tenantRef naming a missing field fails with the fix text", () => {
    expect(() => validateEntityTenantRef(tenantRefFeature("noSuchField"))).toThrow(
      /not a text or reference field/,
    );
  });

  test("an encrypted tenantRef field is never found by the purge and fails", () => {
    const feature = defineFeature("refs-enc", (r) => {
      r.entity(
        createEntity({
          name: "enc-dealer",
          table: "fw_tenant_ref_enc_dealers",
          tenantRef: "dealerTenantId",
          fields: { dealerTenantId: createTextField({ personal: { of: "id" }, find: "none" }) },
        }),
      );
    });
    expect(() => validateEntityTenantRef(feature)).toThrow(/personal and encrypted/);
  });

  test("a plaintext tenantRef field with anonymize is not blamed on ciphertext", () => {
    const feature = defineFeature("refs-anon", (r) => {
      r.entity(
        createEntity({
          name: "anon-dealer",
          table: "fw_tenant_ref_anon_dealers",
          tenantRef: "dealerTenantId",
          fields: {
            dealerTenantId: createTextField({
              personal: false,
              reason: "test_fixture",
              anonymize: () => null,
            }),
          },
        }),
      );
    });
    expect(() => validateEntityTenantRef(feature)).toThrow(
      /plaintext personal data with an anonymize/,
    );
  });

  const rejects = (extra: FieldsMap, pattern: RegExp) =>
    expect(() => validateEntityTenantRef(tenantRefFeature("dealerTenantId", extra))).toThrow(
      pattern,
    );

  test("a tenant-keyed personal field would outlive the row and fails", () => {
    rejects({ note: createTextField({ personal: "tenant", find: "none" }) }, /outlives the row/);
  });

  test('a personal: "self" field fails, user:<id> can be a real account', () => {
    rejects({ note: createTextField({ personal: "self", find: "none" }) }, /outlives the row/);
  });

  test("a user-keyed field fails", () => {
    rejects(
      {
        owner: createTextField({ personal: false, reason: "test_fixture" }),
        note: createTextField({ personal: { of: "owner" }, find: "none" }),
      },
      /outlives the row/,
    );
  });

  test("a secret field and encrypted: true without a record key fail", () => {
    rejects(
      { secret: createTextField({ personal: false, reason: "test_fixture", encrypted: true }) },
      /outlives the row/,
    );
  });

  test("plaintext personal data with an anonymize function fails", () => {
    rejects(
      { name: createTextField({ personal: false, reason: "test_fixture", anonymize: () => null }) },
      /outlives the row/,
    );
  });

  test("a file field fails", () => {
    rejects({ photo: createFileField() }, /holds a file/);
  });

  test("retention blockDelete fails", () => {
    const feature = defineFeature("refs-block", (r) => {
      r.entity(
        createEntity({
          name: "block-dealer",
          table: "fw_tenant_ref_block_dealers",
          tenantRef: "dealerTenantId",
          retention: { keepFor: "1y", strategy: "blockDelete" },
          fields: { dealerTenantId: plaintextText },
        }),
      );
    });
    expect(() => validateEntityTenantRef(feature)).toThrow(/blockDelete/);
  });
});
