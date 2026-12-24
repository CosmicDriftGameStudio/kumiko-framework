// Tenant Isolation Sample — Integration Test
// Proves: tenant_id scopes all data, cross-tenant access returns nothing

import { describe, expect, test } from "bun:test";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import type { SessionUser } from "@cosmicdrift/kumiko-framework/engine";
import { setupTestStackForSuite, userOfNewTenant } from "@cosmicdrift/kumiko-testing/helpers";
import { noteFeature, preferenceTable } from "../feature";

const stack = setupTestStackForSuite(() => ({ features: [noteFeature] }));

describe("tenant isolation", () => {
  const createNote = (title: string, user: SessionUser) =>
    stack.http.writeOk<{ id: string }>("notes:write:note:create", { title }, user);

  test("a note is readable in its own tenant and null for another one", async () => {
    const [adminA, adminB] = [userOfNewTenant(["Admin"]), userOfNewTenant(["Admin"])];
    const { id } = await createNote("Tenant A secret", adminA);
    const detailFor = (user: SessionUser) =>
      stack.http.queryOk<{ title: string } | null>("notes:query:note:detail", { id }, user);
    expect((await detailFor(adminA))?.title).toBe("Tenant A secret");
    expect(await detailFor(adminB)).toBeNull();
  });

  test("each tenant lists only its own data", async () => {
    const [adminA, adminB] = [userOfNewTenant(["Admin"]), userOfNewTenant(["Admin"])];
    const titlesFor = async (user: SessionUser) => {
      const list = await stack.http.queryOk<{ rows: { title: string }[] }>(
        "notes:query:note:list",
        {},
        user,
      );
      return list.rows.map(({ title }) => title);
    };
    await createNote("A-Note", adminA);
    expect(await titlesFor(adminB)).toEqual([]);
    await createNote("B-Note", adminB);
    expect(await titlesFor(adminA)).toEqual(["A-Note"]);
    expect(await titlesFor(adminB)).toEqual(["B-Note"]);
  });
});

describe("ctx.db.upsert", () => {
  const setPreference = (user: SessionUser, value: string) =>
    stack.http.writeOk("notes:write:preference:set", { key: "theme", value }, user);
  const storedPreferences = ({ tenantId }: SessionUser) =>
    selectMany(stack.db, preferenceTable, { tenantId });

  test("a second upsert with the same key updates the tenant's row instead of inserting", async () => {
    const admin = userOfNewTenant(["Admin"]);
    await setPreference(admin, "light");
    expect(await setPreference(admin, "dark")).toMatchObject({ value: "dark", changes: 2 });
    const rows = await storedPreferences(admin);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ key: "theme", value: "dark" });
  });

  test("every set counts once, also in parallel", async () => {
    const admin = userOfNewTenant(["Admin"]);
    await Promise.all(["v0", "v1", "v2", "v3", "v4"].map((value) => setPreference(admin, value)));
    const rows = await storedPreferences(admin);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.["changes"]).toBe(5);
  });

  test("the same key in another tenant creates a separate row and leaves A's value alone", async () => {
    const [adminA, adminB] = [userOfNewTenant(["Admin"]), userOfNewTenant(["Admin"])];
    await setPreference(adminA, "light");
    await setPreference(adminB, "dark");
    expect((await storedPreferences(adminA)).map(({ value }) => value)).toEqual(["light"]);
    expect((await storedPreferences(adminB)).map(({ value }) => value)).toEqual(["dark"]);
  });
});
