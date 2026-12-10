import { describe, expect, test } from "bun:test";
import type { EntityDefinition } from "@cosmicdrift/kumiko-types/fields";
import {
  checkWriteFieldOwnership,
  checkWriteFieldRoles,
  filterReadFields,
  keepHiddenEmbeddedSubFields,
} from "../field-access.ts";

const entity: EntityDefinition = {
  name: "entity",
  fields: {
    title: {
      type: "text",
      allowPlaintext: "test fixture value, not personal data",
      access: { read: { editor: "all" }, write: { editor: "all" } },
    },
    secret: {
      type: "text",
      allowPlaintext: "test fixture value, not personal data",
      access: { read: { admin: "all" }, write: { admin: "all" } },
    },
  },
};

const editor = { id: "u1", tenantId: "t1", roles: ["editor"] as const };
const admin = { id: "u2", tenantId: "t1", roles: ["admin"] as const };

describe("filterReadFields", () => {
  test("strips fields the user cannot read", () => {
    const row = { id: 1, title: "Hello", secret: "hidden" };
    const filtered = filterReadFields(entity, row, editor);
    expect(filtered["title"]).toBe("Hello");
    expect(filtered["secret"]).toBeUndefined();
  });

  test("keeps restricted fields for allowed roles", () => {
    const row = { id: 1, title: "Hello", secret: "visible" };
    const filtered = filterReadFields(entity, row, admin);
    expect(filtered["secret"]).toBe("visible");
  });

  test("filters each row of an embedded list, keeping it an array", () => {
    const entityWithLines: EntityDefinition = {
      name: "entityWithLines",
      fields: {
        lines: {
          type: "embedded",
          multiple: true,
          schema: {
            accountId: { type: "text", allowPlaintext: "test fixture value, not personal data" },
            internalNote: {
              type: "text",
              allowPlaintext: "test fixture value, not personal data",
              access: { read: { admin: "all" } },
            },
          },
        },
      },
    };
    const row = {
      lines: [
        { accountId: "bank", internalNote: "review me" },
        { accountId: "rent", internalNote: "and me" },
      ],
    };

    expect(filterReadFields(entityWithLines, row, editor)["lines"]).toEqual([
      { accountId: "bank" },
      { accountId: "rent" },
    ]);
    expect(filterReadFields(entityWithLines, row, admin)["lines"]).toEqual(row.lines);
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
  const checkpoints: EntityDefinition = {
    name: "checkpoints",
    fields: {
      checkpoints: {
        type: "embedded",
        multiple: true,
        schema: {
          label: { type: "text", allowPlaintext: "test fixture value, not personal data" },
          approvedBy: {
            type: "text",
            allowPlaintext: "test fixture value, not personal data",
            access: { write: { admin: "all" } },
          },
        },
      },
    },
  };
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
  const notes: EntityDefinition = {
    name: "notes",
    fields: {
      lines: {
        type: "embedded",
        multiple: true,
        schema: {
          note: { type: "text", allowPlaintext: "test fixture value, not personal data" },
          internalNote: {
            type: "text",
            allowPlaintext: "test fixture value, not personal data",
            access: { read: { admin: "all" } },
          },
        },
      },
    },
  };
  const previous = { lines: [{ note: "a", internalNote: "keep" }, { note: "b" }] };

  test("a sent row that is no object where a hidden value was counts as a dropped row", () => {
    const kept = keepHiddenEmbeddedSubFields(
      notes,
      { lines: [null, { note: "b" }] },
      previous,
      editor,
    );
    expect(kept).toEqual({ kind: "hiddenRowDropped", fieldName: "lines" });
  });
});
