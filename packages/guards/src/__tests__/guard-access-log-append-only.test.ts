import { describe, expect, test } from "bun:test";
import { Project } from "ts-morph";
import { guard } from "../guard-access-log-append-only";

function messagesFor(relPath: string, code: string): string[] {
  const project = new Project({ useInMemoryFileSystem: true });
  const sf = project.createSourceFile(`${process.cwd()}/${relPath}`, code);
  return guard.run([sf]).violations.map((v) => v.message);
}

const HOME = "packages/bundled-features/src/audit/access-log.ts";
const OTHER = "packages/bundled-features/src/x/handlers/y.ts";

describe("Access-Log-Append-Only Guard", () => {
  test("flags an insert from another file", () => {
    const messages = messagesFor(
      OTHER,
      "declare const db: any;\ndeclare const accessLogTable: any;\nexport const a = () => insertOne(db, accessLogTable, {});\ndeclare function insertOne(...a: unknown[]): void;",
    );
    expect(messages).toHaveLength(1);
  });

  test("flags an update, also in the home file", () => {
    const code =
      "declare const accessLogTable: any;\ndeclare function updateMany(...a: unknown[]): void;\nexport const a = () => updateMany({}, accessLogTable, {}, {});";
    expect(messagesFor(HOME, code)).toHaveLength(1);
    expect(messagesFor(OTHER, code)).toHaveLength(1);
  });

  test("allows inserts at home and deletes only in the two cleanup functions", () => {
    const ok =
      "declare const accessLogTable: any;\ndeclare function insertOne(...a: unknown[]): void;\ndeclare function deleteMany(...a: unknown[]): void;\n" +
      "export async function pruneExpiredAccessLog() { deleteMany({}, accessLogTable, {}); }\n" +
      "export const accessLogTenantDestroyHook = async () => { deleteMany({}, accessLogTable, {}); };\n" +
      "export const record = () => insertOne({}, accessLogTable, {});";
    expect(messagesFor(HOME, ok)).toHaveLength(0);
    const bad =
      "declare const accessLogTable: any;\ndeclare function deleteMany(...a: unknown[]): void;\nexport function other() { deleteMany({}, accessLogTable, {}); }";
    expect(messagesFor(HOME, bad)).toHaveLength(1);
  });

  test("skips test files", () => {
    expect(
      messagesFor(
        "packages/x/src/__tests__/a.test.ts",
        'export const q = "DELETE FROM store_access_log";',
      ),
    ).toHaveLength(0);
  });

  test("flags raw SQL that spells the table in upper case", () => {
    expect(messagesFor(OTHER, 'export const q = "DELETE FROM STORE_ACCESS_LOG";')).toHaveLength(1);
  });

  test("flags raw SQL writes but not reads", () => {
    expect(
      messagesFor(OTHER, 'export const q = "DELETE FROM store_access_log WHERE 1=1";'),
    ).toHaveLength(1);
    expect(
      messagesFor(OTHER, "export const q = `UPDATE store_access_log SET x = 1`;"),
    ).toHaveLength(1);
    expect(messagesFor(OTHER, 'export const q = "SELECT * FROM store_access_log";')).toHaveLength(
      0,
    );
  });
});
