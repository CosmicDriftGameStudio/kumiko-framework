// The login role of an app: created with a password and made owner of what a superuser left behind.

import { afterAll, expect, test } from "bun:test";
import { testDatabaseUrl } from "@cosmicdrift/kumiko-testing/helpers";
import { createTestDb } from "@cosmicdrift/kumiko-testing/stack";
import { generateId } from "../../utils/index.ts";
import { createDbConnection } from "../connection.ts";
import { createApplicationRole, dropDatabaseIfExists } from "../queries/test-stack.ts";
import { asRawClient } from "../query.ts";

const suffix = generateId().slice(-8);
const role = `kumiko_role_pw_${suffix}`;
const dbName = `kumiko_persist_${suffix}`;
const connect = (url: string) =>
  createDbConnection({ url, maxConnections: 1, rowLevelSecurity: "off" });
const admin = connect(testDatabaseUrl());

afterAll(async () => {
  await asRawClient(admin.db).unsafe(`DROP ROLE IF EXISTS "${role}"`);
  await dropDatabaseIfExists(admin.db, dbName);
  await admin.close();
});

test("an existing role gets the requested password", async () => {
  await createApplicationRole(admin.db, role, "first-password");
  await createApplicationRole(admin.db, role, "second-password");

  const url = new URL(testDatabaseUrl());
  url.username = role;
  url.password = "second-password";
  const asRole = connect(url.toString());
  try {
    const who = await asRawClient(asRole.db).unsafe(`SELECT current_user::text AS who`);
    expect(who).toEqual([{ who: role }]);
  } finally {
    await asRole.close();
  }
});

// A dev database that already rebuilt a projection as superuser must stay rebuildable.
test("adopting a persistent database hands over the rebuild schema and its tables", async () => {
  const superuserRun = await createTestDb({ persistent: true, dbName });
  await asRawClient(superuserRun.db).unsafe(
    `CREATE SCHEMA kumiko_rebuild; CREATE TABLE kumiko_rebuild.leftover (id integer)`,
  );
  await superuserRun.cleanup();

  const applicationRun = await createTestDb({ persistent: true, dbName, applicationRole: true });
  try {
    const raw = asRawClient(applicationRun.db);
    await raw.unsafe(`DROP TABLE kumiko_rebuild.leftover`);
    await raw.unsafe(`CREATE TABLE kumiko_rebuild.created_by_application_role (id integer)`);
    const owners = await raw.unsafe(
      `SELECT nspowner::regrole::text AS owner FROM pg_namespace WHERE nspname = 'kumiko_rebuild'`,
    );
    expect(owners).toEqual([{ owner: "kumiko_app" }]);
  } finally {
    await applicationRun.cleanup();
  }
});
