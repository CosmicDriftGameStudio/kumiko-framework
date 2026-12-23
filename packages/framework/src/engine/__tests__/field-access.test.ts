import { describe, expect, test } from "bun:test";
import type { EntityDefinition } from "@cosmicdrift/kumiko-types/fields";
import {
  checkWriteFieldOwnership,
  checkWriteFieldRoles,
  filterReadFields,
  keepHiddenEmbeddedSubFields,
} from "../field-access.ts";

const allowPlaintext = "test fixture value, not personal data";
const text = { type: "text", allowPlaintext } as const;
const readableBy = (role: string) => ({
  ...text,
  access: { read: { [role]: "all" as const }, write: { [role]: "all" as const } },
});
const adminRead = { ...text, access: { read: { admin: "all" as const } } };
const embeddedList = (name: string, field: string, schema: Record<string, unknown>) =>
  ({
    name,
    fields: { [field]: { type: "embedded", multiple: true, schema } },
  }) as EntityDefinition;

const entity: EntityDefinition = {
  name: "entity",
  fields: { title: readableBy("editor"), secret: readableBy("admin") },
};

const editor = { id: "u1", tenantId: "t1", roles: ["editor"] as const };
const admin = { id: "u2", tenantId: "t1", roles: ["admin"] as const };

describe("filterReadFields", () => {
  test("strips fields the user cannot read", () => {
    const filtered = filterReadFields(entity, { id: 1, title: "Hello", secret: "hidden" }, editor);
    expect(filtered["title"]).toBe("Hello");
    expect(filtered["secret"]).toBeUndefined();
  });

  test("keeps restricted fields for allowed roles", () => {
    const filtered = filterReadFields(entity, { id: 1, title: "Hello", secret: "visible" }, admin);
    expect(filtered["secret"]).toBe("visible");
  });

  test("filters each row of an embedded list, keeping it an array", () => {
    const withLines = embeddedList("entityWithLines", "lines", {
      accountId: text,
      internalNote: adminRead,
    });
    const row = {
      lines: [
        { accountId: "bank", internalNote: "review me" },
        { accountId: "rent", internalNote: "and me" },
      ],
    };

    expect(filterReadFields(withLines, row, editor)["lines"]).toEqual([
      { accountId: "bank" },
      { accountId: "rent" },
    ]);
    expect(filterReadFields(withLines, row, admin)["lines"]).toEqual(row.lines);
  });
});

describe("checkWriteFieldRoles", () => {
  test("returns denied field name when role missing", () => {
    expect(checkWriteFieldRoles(entity, { secret: "x" }, editor)).toBe("secret");
  });

  test("returns null when all changed fields are allowed", () => {
    expect(checkWriteFieldRoles(entity, { title: "x" }, editor)).toBeNull();
  });
});

describe("checkWriteFieldOwnership embedded sub-fields", () => {
  const checkpoints = embeddedList("checkpoints", "checkpoints", {
    label: text,
    approvedBy: { ...text, access: { write: { admin: "all" } } },
  });
  const row = { checkpoints: [{ label: "a", approvedBy: "boss" }] };

  test("denies a role-restricted sub-field that is written", () => {
    expect(checkWriteFieldOwnership(checkpoints, row, editor)).toBe("checkpoints.approvedBy");
  });

  test("skips the sub-field diff when told the row is only checked for ownership", () => {
    expect(checkWriteFieldOwnership(checkpoints, row, editor, undefined, row, false)).toBeNull();
  });

  test("an unchanged sub-field in another key order is not a write", () => {
    const old = { checkpoints: [{ approvedBy: "boss", label: "a" }] };
    expect(checkWriteFieldOwnership(checkpoints, row, editor, old)).toBeNull();
  });
});

describe("keepHiddenEmbeddedSubFields", () => {
  const notes = embeddedList("notes", "lines", { note: text, internalNote: adminRead });
  const previous = { lines: [{ note: "a", internalNote: "keep" }, { note: "b" }] };

  test("a sent row that is no object where a hidden value was counts as a dropped row", () => {
    const sent = { lines: [null, { note: "b" }] };
    expect(keepHiddenEmbeddedSubFields(notes, sent, previous, editor)).toEqual({
      kind: "hiddenRowDropped",
      fieldName: "lines",
    });
  });
});
