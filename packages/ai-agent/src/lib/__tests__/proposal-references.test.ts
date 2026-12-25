import { describe, expect, test } from "bun:test";
import { referenceDisplayText, referenceLabelFor } from "../proposal-references.ts";

const ID = "99999999-aaaa-4bbb-8ccc-dddddddddddd";

describe("referenceLabelFor", () => {
  test("returns the label while the current value is still the resolved id", () => {
    expect(referenceLabelFor({ customer: { id: ID, label: "Visit Corp" } }, "customer", ID)).toBe(
      "Visit Corp",
    );
  });

  test("drops the label once the value points at another id", () => {
    expect(
      referenceLabelFor({ customer: { id: ID, label: "Visit Corp" } }, "customer", "other"),
    ).toBeUndefined();
  });

  test("reads a legacy label-only payload without an id check", () => {
    expect(referenceLabelFor({ customer: "Visit Corp" }, "customer", "anything")).toBe(
      "Visit Corp",
    );
  });

  test("returns undefined without a reference for the key", () => {
    expect(referenceLabelFor(undefined, "customer", ID)).toBeUndefined();
    expect(referenceLabelFor({}, "customer", ID)).toBeUndefined();
  });
});

describe("referenceDisplayText", () => {
  test("appends the shortened id to the label", () => {
    expect(
      referenceDisplayText({ customer: { id: ID, label: "Visit Corp" } }, "customer", ID),
    ).toBe("Visit Corp (99999999…)");
  });

  test("shows only the label for a legacy payload", () => {
    expect(referenceDisplayText({ customer: "Visit Corp" }, "customer", ID)).toBe("Visit Corp");
  });

  test("returns undefined for a stale reference", () => {
    expect(
      referenceDisplayText({ customer: { id: ID, label: "Visit Corp" } }, "customer", "other"),
    ).toBeUndefined();
  });
});

describe("references of a multiple field", () => {
  const references = {
    customers: [
      { id: ID, label: "Visit Corp" },
      { id: "ACME-1", label: "Acme" },
    ],
  };

  test("each element is matched by its own value", () => {
    expect(referenceLabelFor(references, "customers", ID)).toBe("Visit Corp");
    expect(referenceDisplayText(references, "customers", "ACME-1")).toBe("Acme (ACME-1)");
  });

  test("an element without a resolved label keeps no label", () => {
    expect(referenceLabelFor(references, "customers", "unknown")).toBeUndefined();
  });
});

describe("referenceDisplayText when the label equals the value", () => {
  test("shows the label once instead of repeating it as the shortened value", () => {
    expect(
      referenceDisplayText({ customer: { id: "Acme", label: "Acme" } }, "customer", "Acme"),
    ).toBe("Acme");
  });
});
