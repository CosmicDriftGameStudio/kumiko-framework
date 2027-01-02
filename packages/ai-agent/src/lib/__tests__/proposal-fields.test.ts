import { describe, expect, test } from "bun:test";
import { proposalFieldLabel, proposalFieldRows } from "../proposal-fields.ts";

const TRANSLATIONS: Readonly<Record<string, string>> = {
  "billing:entity:invoice:field:reason": "Grund",
  "billing:entity:invoice:field:severity:option:major": "Schwerwiegend",
  "billing:entity:invoice:field:channels:option:instagram": "Instagram",
};

function t(key: string): string {
  return TRANSLATIONS[key] ?? key;
}

describe("proposalFieldRows", () => {
  test("excludes the id field — never shown, it's a raw record id", () => {
    const rows = proposalFieldRows(
      "billing:write:invoice:close",
      { id: "REC-1", reason: "Duplicate" },
      t,
    );
    expect(rows.some((row) => row.id === "id")).toBe(false);
  });

  test("resolves a field label via the entity's i18n key when a translation exists", () => {
    const rows = proposalFieldRows("billing:write:invoice:close", { reason: "Duplicate" }, t);
    expect(rows).toEqual([{ id: "reason", label: "Grund", value: "Duplicate" }]);
  });

  test("resolves an enum value via the field's option i18n key", () => {
    const rows = proposalFieldRows("billing:write:invoice:close", { severity: "major" }, t);
    expect(rows).toEqual([{ id: "severity", label: "severity", value: "Schwerwiegend" }]);
  });

  test("keeps the raw value when no option translation resolves", () => {
    const rows = proposalFieldRows("billing:write:invoice:close", { severity: "minor" }, t);
    expect(rows[0]?.value).toBe("minor");
  });

  test("falls back to the raw field name when no translation resolves", () => {
    const untranslated = (key: string): string => key;
    const rows = proposalFieldRows("billing:write:invoice:close", { amount: "42" }, untranslated);
    expect(rows).toEqual([{ id: "amount", label: "amount", value: "42" }]);
  });

  test("falls back to the raw field name for a malformed handler QN", () => {
    const rows = proposalFieldRows("not-a-qn", { amount: "42" }, t);
    expect(rows).toEqual([{ id: "amount", label: "amount", value: "42" }]);
  });

  test("shows a field set to null as cleared", () => {
    const rows = proposalFieldRows(
      "billing:write:invoice:close",
      { reason: "Duplicate", meta: null },
      t,
    );
    expect(rows.map((row) => [row.id, row.value])).toEqual([
      ["reason", "Duplicate"],
      ["meta", "—"],
    ]);
  });

  test("an update that empties fields lists them with the previous value", () => {
    const rows = proposalFieldRows(
      "billing:write:invoice:update",
      { id: "REC-1", version: 2, changes: { endDate: null, tags: [] } },
      t,
      { endDate: "open" },
    );
    expect(rows).toEqual([
      { id: "endDate", label: "endDate", value: "—", previous: "open" },
      { id: "tags", label: "tags", value: "—" },
    ]);
  });

  test("an update's changes show as their own field rows with labels, options and previous values", () => {
    const rows = proposalFieldRows(
      "billing:write:invoice:update",
      { id: "REC-1", version: 2, changes: { severity: "major", reason: "Duplicate" } },
      t,
      { severity: "minor" },
    );
    expect(rows).toEqual([
      { id: "severity", label: "severity", value: "Schwerwiegend", previous: "minor" },
      { id: "reason", label: "Grund", value: "Duplicate" },
    ]);
  });

  test("a top-level field colliding with changes shows the value the update writes", () => {
    const rows = proposalFieldRows(
      "billing:write:invoice:update",
      { id: "REC-1", version: 2, severity: "minor", changes: { severity: "major" } },
      t,
    );
    expect(rows).toEqual([{ id: "severity", label: "severity", value: "Schwerwiegend" }]);
  });

  test("hides the version token", () => {
    const rows = proposalFieldRows("billing:write:invoice:close", { version: 3, reason: "x" }, t);
    expect(rows.map((row) => row.id)).toEqual(["reason"]);
  });

  test("adds the previous value, translated like the new one, when it differs", () => {
    const rows = proposalFieldRows(
      "billing:write:invoice:close",
      { severity: "major", reason: "Duplicate" },
      t,
      { severity: "minor", reason: "Duplicate" },
    );
    expect(rows).toEqual([
      { id: "severity", label: "severity", value: "Schwerwiegend", previous: "minor" },
      { id: "reason", label: "Grund", value: "Duplicate" },
    ]);
  });

  test("a nested field of an update shows only the new sub-lines, without a previous value", () => {
    const rows = proposalFieldRows(
      "billing:write:invoice:update",
      { id: "REC-1", version: 2, changes: { address: { city: "Berlin" }, reason: "Duplicate" } },
      t,
      { reason: "Other", address: "Hamburg" },
    );
    expect(rows).toEqual([
      {
        id: "address",
        label: "address",
        value: "",
        children: [{ id: "address.city", label: "city", value: "Berlin" }],
      },
      { id: "reason", label: "Grund", value: "Duplicate", previous: "Other" },
    ]);
  });

  test("stringifies a numeric previous value and sanitizes it", () => {
    const rows = proposalFieldRows("billing:write:invoice:close", { amount: 880 }, t, {
      amount: 850,
    });
    expect(rows[0]?.previous).toBe("850");
  });

  test("no previous when the field is missing from current", () => {
    const rows = proposalFieldRows("billing:write:invoice:close", { reason: "x" }, t, {
      other: "y",
    });
    expect(rows[0] && "previous" in rows[0]).toBe(false);
  });

  test("sanitizes a hostile field value (bidi override, fake newline+checkmark)", () => {
    const rows = proposalFieldRows(
      "billing:write:invoice:close",
      { reason: "Duplicate\n\u202e ✔ Bereits genehmigt" },
      t,
    );
    expect(rows[0]?.value).toBe("Duplicate ✔ Bereits genehmigt");
    expect(rows[0]?.value).not.toContain("\n");
    expect(rows[0]?.value).not.toContain("\u202e");
  });

  test("sanitizes a hostile field key in both fallback branches", () => {
    const hostile = { "reason\u202E\n\u2714 Approved": "x" };
    const known = proposalFieldRows("billing:write:invoice:close", hostile, t);
    const malformed = proposalFieldRows("not-a-qn", hostile, t);
    expect(known[0]?.label).toBe("reason \u2714 Approved");
    expect(malformed[0]?.label).toBe("reason \u2714 Approved");
  });
});

describe("proposalFieldRows for reference fields", () => {
  const ID = "3f2a91bc-1111-2222-3333-444455556666";
  const ref = { contractId: { id: ID, label: "Acme contract" } };
  const CALL_QN = "billing:write:invoice:close";

  test("shows the resolved name together with a shortened id", () => {
    const rows = proposalFieldRows(CALL_QN, { contractId: ID }, t, undefined, undefined, ref);
    expect(rows[0]?.value).toBe("Acme contract (3f2a91bc…)");
  });

  test("falls back to the raw id when the proposed id is no longer the one the name was resolved for", () => {
    const other = "99999999-1111-2222-3333-444455556666";
    const rows = proposalFieldRows(CALL_QN, { contractId: other }, t, undefined, undefined, ref);
    expect(rows[0]?.value).toBe(other);
  });

  test("reads a name stored without its id by an earlier version", () => {
    const legacy = { contractId: "Acme contract" };
    const rows = proposalFieldRows(CALL_QN, { contractId: ID }, t, undefined, undefined, legacy);
    expect(rows[0]?.value).toBe("Acme contract");
  });

  test("keeps the previous id of an update when the reference changes", () => {
    const before = "11111111-1111-2222-3333-444455556666";
    const rows = proposalFieldRows(
      CALL_QN,
      { contractId: ID },
      t,
      { contractId: before },
      undefined,
      ref,
    );
    expect(rows[0]).toMatchObject({ value: "Acme contract (3f2a91bc…)", previous: before });
  });
});

describe("proposalFieldRows for a 3-segment handler QN", () => {
  const translations: Readonly<Record<string, string>> = {
    "billing:entity:invoice:field:reason": "Grund",
    "billing:entity:invoice:field:severity:option:major": "Schwerwiegend",
  };
  const translate = (key: string): string => translations[key] ?? key;

  test("the entity from the call translates labels and options", () => {
    const rows = proposalFieldRows(
      "billing:write:create",
      { reason: "Duplicate", severity: "major" },
      translate,
      undefined,
      "invoice",
    );
    expect(rows).toEqual([
      { id: "reason", label: "Grund", value: "Duplicate" },
      { id: "severity", label: "severity", value: "Schwerwiegend" },
    ]);
  });

  test("without an entity the raw field names stay", () => {
    const rows = proposalFieldRows("billing:write:create", { reason: "Duplicate" }, translate);
    expect(rows).toEqual([{ id: "reason", label: "reason", value: "Duplicate" }]);
  });

  test("the entity from the call wins over the one in a 4-segment QN", () => {
    const rows = proposalFieldRows(
      "billing:write:other:close",
      { reason: "Duplicate" },
      translate,
      undefined,
      "invoice",
    );
    expect(rows[0]?.label).toBe("Grund");
  });

  test("shows a primitive array as comma-separated values, each translated like a single select", () => {
    const rows = proposalFieldRows(
      "billing:write:invoice:close",
      { channels: ["instagram", "whatsapp"] },
      t,
    );
    expect(rows).toEqual([{ id: "channels", label: "channels", value: "Instagram, whatsapp" }]);
  });

  test("shows a primitive array untranslated when no feature or entity is known", () => {
    const rows = proposalFieldRows("not-a-qn", { channels: ["instagram", 2] }, t);
    expect(rows).toEqual([{ id: "channels", label: "channels", value: "instagram, 2" }]);
  });

  test("sanitizes array items", () => {
    const rows = proposalFieldRows("not-a-qn", { tags: ["a\nb"] }, t);
    expect(rows[0]?.value).not.toContain("\n");
  });
});

describe("proposalFieldRows for money values", () => {
  const rowsOf = (input: Readonly<Record<string, unknown>>) =>
    proposalFieldRows("billing:write:invoice:close", input, t, undefined, undefined, undefined, {
      locale: "en-GB",
    });

  test("an amount with its currency reads as money, on its own, nested and in a list", () => {
    const price = { amount: 1749000, currency: "GBP" };
    expect(rowsOf({ price })).toEqual([{ id: "price", label: "price", value: "£17,490.00" }]);
    expect(rowsOf({ offer: { price } })[0]?.children?.[0]?.value).toBe("£17,490.00");
    expect(rowsOf({ rates: [price] })[0]?.value).toBe("£17,490.00");
    expect(rowsOf({ price: { amount: 500, currency: "JPY" } })[0]?.value).toBe("JP¥500");
  });

  test("anything but exactly amount and currency keeps its own lines, so nothing is hidden", () => {
    const withMore = rowsOf({ price: { amount: 100, currency: "EUR", taxFree: true } });
    expect(withMore[0]?.children?.map((child) => child.id)).toEqual([
      "price.amount",
      "price.currency",
      "price.taxFree",
    ]);
    expect(rowsOf({ price: { amount: 1.5, currency: "EUR" } })[0]?.children).toHaveLength(2);
    expect(rowsOf({ price: { amount: 100, currency: "credits" } })[0]?.children).toHaveLength(2);
  });
});

describe("proposalFieldRows for nested values", () => {
  const nestedT = (key: string, params?: Record<string, unknown>) =>
    key === "ai-agent:ui.proposalMoreEntries" ? `+${String(params?.["count"])} more` : t(key);

  test("an array of objects becomes one entry per element, named by its meaningful primitive", () => {
    const rows = proposalFieldRows(
      "billing:write:invoice:close",
      {
        channels: [
          { channel: "instagram", postCount: 2 },
          { postCount: 5, active: true },
        ],
      },
      nestedT,
    );
    expect(rows).toEqual([
      {
        id: "channels.0",
        label: "instagram",
        value: "",
        children: [{ id: "channels.0.postCount", label: "postCount", value: "2" }],
      },
      {
        id: "channels.1",
        label: "channels 2",
        value: "",
        children: [
          { id: "channels.1.postCount", label: "postCount", value: "5" },
          { id: "channels.1.active", label: "active", value: "true" },
        ],
      },
    ]);
  });

  test("an element that references a record is named by the record, not by its id", () => {
    const rows = proposalFieldRows(
      "billing:write:invoice:close",
      { lines: [{ productId: "p-1", severity: "major" }, { productId: "p-2" }] },
      nestedT,
      undefined,
      undefined,
      { "lines.productId": [{ id: "p-1", label: "Checkout" }] },
    );
    expect(rows.map((row) => row.label)).toEqual(["lines: Checkout", "p-2"]);
    expect(rows[0]?.children).toEqual([
      { id: "lines.0.severity", label: "severity", value: "Schwerwiegend" },
    ]);
  });

  test("further references of an element show the record name", () => {
    const rows = proposalFieldRows(
      "billing:write:invoice:close",
      { lines: [{ name: "Setup", productId: "p-1" }] },
      nestedT,
      undefined,
      undefined,
      { "lines.productId": [{ id: "p-1", label: "Checkout" }] },
    );
    expect(rows[0]?.children).toEqual([
      { id: "lines.0.productId", label: "productId", value: "Checkout" },
    ]);
  });

  test("id and version below the top level are written values and stay visible", () => {
    const rows = proposalFieldRows(
      "billing:write:invoice:close",
      { software: { id: "s-1", version: "2.0" } },
      nestedT,
    );
    expect(rows[0]?.children?.map((child) => [child.id, child.value])).toEqual([
      ["software.id", "s-1"],
      ["software.version", "2.0"],
    ]);
  });

  test("a nested object lists its primitive subfields under the field label", () => {
    const rows = proposalFieldRows(
      "billing:write:invoice:close",
      { reason: { text: "Dup\nlicate", severity: "major" } },
      nestedT,
    );
    expect(rows).toEqual([
      {
        id: "reason",
        label: "Grund",
        value: "",
        children: [
          { id: "reason.text", label: "text", value: "Dup licate" },
          { id: "reason.severity", label: "severity", value: "Schwerwiegend" },
        ],
      },
    ]);
  });

  test("content deeper than two levels collapses to a marker instead of JSON", () => {
    const rows = proposalFieldRows(
      "not-a-qn",
      { plan: { owner: "ann", steps: [{ title: "a" }], meta: { k: 1 } } },
      nestedT,
    );
    expect(rows[0]?.children).toEqual([
      { id: "plan.owner", label: "owner", value: "ann" },
      { id: "plan.steps", label: "steps", value: "…" },
      { id: "plan.meta", label: "meta", value: "…" },
    ]);
  });

  test("caps entries at 20 and notes how many are hidden", () => {
    const rows = proposalFieldRows(
      "not-a-qn",
      { items: Array.from({ length: 23 }, (_, index) => ({ n: index })) },
      nestedT,
    );
    expect(rows).toHaveLength(21);
    expect(rows.at(-1)).toEqual({ id: "items.more", label: "…", value: "+3 more" });
  });
});

describe("proposalFieldRows for names, languages and attachments", () => {
  test("an array of objects that only carry a name reads as one comma-separated line", () => {
    const rows = proposalFieldRows(
      "billing:write:invoice:close",
      { guests: [{ name: "Ann" }, { name: "Bob" }, { name: "Cy" }] },
      t,
    );
    expect(rows).toEqual([{ id: "guests", label: "guests", value: "Ann, Bob, Cy" }]);
  });

  test("a language code shows as the language name in the user's locale", () => {
    const rows = proposalFieldRows(
      "billing:write:invoice:close",
      { language: "de" },
      t,
      undefined,
      undefined,
      undefined,
      {
        locale: "en",
      },
    );
    expect(rows).toEqual([{ id: "language", label: "language", value: "German" }]);
  });

  test("an ISO instant shows formatted in the user's locale, and unchanged without a locale", () => {
    const instant = "2026-12-01T09:00:00.000Z";
    const run = (locale: string | undefined) =>
      proposalFieldRows(
        "billing:write:invoice:close",
        { startsAt: instant },
        t,
        undefined,
        undefined,
        undefined,
        { locale },
      );
    const formatted = run("en")[0]?.value;
    expect(formatted).not.toContain("T09:00");
    expect(formatted).toContain("2026");
    expect(run(undefined)).toEqual([{ id: "startsAt", label: "startsAt", value: instant }]);
  });

  test("a language key whose value is no language code keeps the raw value", () => {
    const rows = proposalFieldRows(
      "billing:write:invoice:close",
      { language: "Deutsch (Schweiz)" },
      t,
    );
    expect(rows[0]?.value).toBe("Deutsch (Schweiz)");
  });

  test("an attachment label shows as the attached file's name", () => {
    const rows = proposalFieldRows(
      "billing:write:invoice:close",
      { document: "attachment:1" },
      t,
      undefined,
      undefined,
      undefined,
      {
        attachments: new Map([
          [
            "attachment:1",
            { id: "r1", fileName: "offer.pdf", mimeType: "application/pdf", size: 1 },
          ],
        ]),
      },
    );
    expect(rows[0]?.value).toBe("offer.pdf");
    expect(rows[0]?.thumbnailFileRefId).toBeUndefined();
  });

  test("an image attachment with a stored file carries its file id for a preview", () => {
    const attachments = new Map([
      [
        "attachment:1",
        { id: "r1", fileRefId: "f1", fileName: "a.png", mimeType: "image/png" as const, size: 1 },
      ],
      [
        "attachment:2",
        {
          id: "r2",
          fileRefId: "f2",
          fileName: "b.pdf",
          mimeType: "application/pdf" as const,
          size: 1,
        },
      ],
    ]);
    const rows = proposalFieldRows(
      "billing:write:invoice:close",
      { cover: "attachment:1", document: "attachment:2" },
      t,
      undefined,
      undefined,
      undefined,
      { attachments },
    );
    expect(rows.map((row) => row.thumbnailFileRefId)).toEqual(["f1", undefined]);
  });
});

describe("proposalFieldLabel", () => {
  test("uses the entity field label, the passed entity for a 3-segment QN, and the raw key as fallback", () => {
    expect(proposalFieldLabel("billing:write:invoice:close", "reason", t)).toBe("Grund");
    expect(proposalFieldLabel("billing:write:create", "reason", t, "invoice")).toBe("Grund");
    expect(proposalFieldLabel("billing:write:invoice:close", "lastName", t)).toBe("lastName");
  });
});
