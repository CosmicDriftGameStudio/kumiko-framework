// Contact with embedded address — address belongs 1:1 to the contact,
// is never shared, and is always read/written together. `phoneNumbers` is the
// same idea for N rows: written whole with the contact, no per-row history.

import { buildEntityTable } from "@cosmicdrift/kumiko-framework/db";
import {
  createEmbeddedField,
  createEmbeddedListField,
  createEntity,
  createTextField,
} from "@cosmicdrift/kumiko-framework/engine";

const EMBEDDED_PLAINTEXT_REASON =
  "recipe shows the embedded shape; plaintext jsonb is never erased by key, so real personal addresses belong in personal text fields";

export const contactEntity = createEntity({
  name: "contact",
  table: "read_sample_contacts",
  fields: {
    name: createTextField({ required: true, personal: "self", find: "fuzzy" }),
    email: createTextField({ format: "email", personal: "self", find: "none" }),
    address: createEmbeddedField(
      {
        street: {
          type: "text",
          allowPlaintext: EMBEDDED_PLAINTEXT_REASON,
          required: true,
          searchable: true,
        },
        zip: { type: "text", allowPlaintext: EMBEDDED_PLAINTEXT_REASON, required: true },
        city: {
          type: "text",
          allowPlaintext: EMBEDDED_PLAINTEXT_REASON,
          required: true,
          searchable: true,
        },
        country: { type: "text", allowPlaintext: EMBEDDED_PLAINTEXT_REASON },
      },
      { required: true },
    ),
    billingAddress: createEmbeddedField({
      street: { type: "text", allowPlaintext: EMBEDDED_PLAINTEXT_REASON, required: true },
      zip: { type: "text", allowPlaintext: EMBEDDED_PLAINTEXT_REASON, required: true },
      city: { type: "text", allowPlaintext: EMBEDDED_PLAINTEXT_REASON, required: true },
      country: { type: "text", allowPlaintext: EMBEDDED_PLAINTEXT_REASON },
      vatId: {
        type: "text",
        allowPlaintext: "company VAT id of the billing party, not a natural person",
        access: { read: ["Admin", "Accounting"] },
      },
    }),
    // A list of like-shaped rows. A phone number has no lifetime of its own —
    // editing the contact rewrites the whole list. Something that starts and
    // ends on its own (a contract position, a subscription) would be its own
    // entity referencing the contact instead.
    phoneNumbers: createEmbeddedListField({
      label: {
        type: "text",
        allowPlaintext: EMBEDDED_PLAINTEXT_REASON,
        required: true,
        searchable: true,
      },
      number: { type: "text", allowPlaintext: EMBEDDED_PLAINTEXT_REASON, required: true },
      note: {
        type: "text",
        allowPlaintext:
          "recipe shows an access-restricted sub-field; plaintext jsonb is never erased by key",
        access: { read: ["Admin"] },
      },
    }),
  },
});

export const contactTable = buildEntityTable(contactEntity);
