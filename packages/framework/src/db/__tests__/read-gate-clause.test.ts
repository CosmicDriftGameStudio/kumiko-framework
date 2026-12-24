import { describe, expect, test } from "bun:test";
import type { EntityDefinition } from "@cosmicdrift/kumiko-types/fields";
import { createEntity, createFileField } from "../../engine/factories.ts";
import { createSystemUser } from "../../engine/system-user.ts";
import { fileRefEntity } from "../../files/file-ref-entity.ts";
import { buildReadGateClause } from "../read-gate-clause.ts";
import { buildEntityTable } from "../table-builder.ts";
import { CLAUSE_TENANT, clauseDb, clauseUser, requiredText, sqlOf } from "./unit-stage.ts";

const reader = clauseUser("Reader");
const db = clauseDb("tenant");

const linkEntity = createEntity({
  name: "link",
  table: "read_gate_links",
  fields: { documentId: requiredText, entityType: requiredText, entityId: requiredText },
  parentRef: {
    entityTypeField: "entityType",
    entityIdField: "entityId",
    allowedTypes: ["host", "folder"],
  },
});
const hostEntity = createEntity({
  name: "host",
  table: "read_gate_hosts",
  fields: { name: requiredText, scan: createFileField() },
  access: { read: { Reader: "all" } },
});
const folderEntity = createEntity({
  name: "folder",
  table: "read_gate_folders",
  fields: { name: requiredText },
});
const gatedEntity = createEntity({
  name: "document",
  table: "read_gate_docs",
  fields: { title: requiredText, file: createFileField() },
  readGate: {
    anyLink: { entity: "link", field: "documentId" },
    fileOwner: { field: "file" },
    linkExemptRoles: ["Admin"],
  },
});
const gatedTable = buildEntityTable(gatedEntity);

const entities = new Map<string, EntityDefinition>([
  ["document", gatedEntity],
  ["link", linkEntity],
  ["host", hostEntity],
  ["folder", folderEntity],
  ["fileRef", fileRefEntity],
]);

function gateSql(user = reader, canReadEntity = (_name: string) => true, alias = "docs_alias") {
  const option = { entities, canReadEntity };
  return sqlOf(buildReadGateClause(gatedEntity, gatedTable, alias, user, db, option));
}

describe("buildReadGateClause", () => {
  test("is a no-op for an entity without a gate and for the framework system user", () => {
    const plain = buildReadGateClause(hostEntity, gatedTable, "t", reader, db, { entities });
    expect(plain.kind).toBe("pass");
    const systemUser = createSystemUser(CLAUSE_TENANT);
    const system = buildReadGateClause(gatedEntity, gatedTable, "t", systemUser, db, { entities });
    expect(system.kind).toBe("pass");
  });

  test("fails closed without the registry", () => {
    const clause = buildReadGateClause(gatedEntity, gatedTable, "t", reader, db, undefined);
    expect(clause.kind).toBe("empty");
  });

  test("aliases the link and file tables and numbers every placeholder it binds", () => {
    const { sqlText, params } = gateSql();
    expect(sqlText).toContain('"read_gate_links" AS "gate_link"');
    expect(sqlText).toContain('"file_refs" AS "gate_file"');
    expect(sqlText).toContain('"docs_alias"');
    const placeholders = [...sqlText.matchAll(/\$(\d+)/g)].map((match) => Number(match[1]));
    expect(Math.max(0, ...placeholders)).toBe(params.length);
    expect(params).toContain("host");
  });

  test("applies the owner's read rule inside the owner branch", () => {
    const { sqlText, params } = gateSql();
    expect(sqlText).toContain('"read_gate_hosts"');
    expect(params).toContain("scan");
  });

  test("link-exempt roles skip the link requirement but keep the file-owner one", () => {
    const { sqlText } = gateSql(clauseUser("Admin"));
    expect(sqlText).not.toContain("gate_link");
    expect(sqlText).toContain("gate_file");
  });

  test("quotes the caller's table alias as an SQL identifier", () => {
    const { sqlText } = gateSql(reader, () => true, 'docs"alias');
    expect(sqlText).toContain('"docs""alias"');
    expect(sqlText).not.toContain('"docs"alias"');
  });

  test("an owner entity without a readable query handler contributes no branch", () => {
    const { sqlText } = gateSql(reader, (name) => name !== "host");
    expect(sqlText).not.toContain('"read_gate_hosts"');
  });

  test("a role the owner's rule does not cover leaves only the self-owned branch", () => {
    const { sqlText } = gateSql(clauseUser("Stranger"));
    expect(sqlText).not.toContain('"read_gate_hosts"');
    expect(sqlText).toContain('"docs_alias"."id"::text');
  });
});
