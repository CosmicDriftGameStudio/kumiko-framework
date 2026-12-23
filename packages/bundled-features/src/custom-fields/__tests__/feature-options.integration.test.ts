// createCustomFieldsFeature options: roles of the definition commands and the quota per tenant.

import { expect, test } from "bun:test";
import { colleagueOf, userOfNewTenant } from "@cosmicdrift/kumiko-testing/helpers";
import { customFieldsSuite, definition } from "./custom-fields-stage.ts";

const QUOTA = 3;
const { stack, as } = customFieldsSuite({
  fieldDefinitionWriteRoles: ["Admin"],
  fieldDefinitionLimitPerTenant: QUOTA,
});

const newDefiner = () => as(userOfNewTenant(["Admin"]));

// Without fieldDefinitionListRoles the roles that define may also list.
async function listed({ user }: ReturnType<typeof as>) {
  type ListRow = { fieldKey: string; searchable: boolean };
  const query = "custom-fields:query:field-definition:list";
  const { rows } = await stack.http.queryOk<{ rows: readonly ListRow[] }>(query, {}, user);
  return rows.map(({ fieldKey, searchable }) => ({ fieldKey, searchable }));
}

test("fieldDefinitionWriteRoles may define, list, update and delete", async () => {
  const definer = newDefiner();
  await definer.define("vip");
  expect(await listed(definer)).toEqual([{ fieldKey: "vip", searchable: false }]);
  await definer.update("vip", { type: "text" }, { searchable: true });
  expect(await listed(definer)).toEqual([{ fieldKey: "vip", searchable: true }]);
  await definer.deleteField("vip");
  expect(await listed(definer)).toEqual([]);
});

test("fieldDefinitionWriteRoles replace the default TenantAdmin on all commands", async () => {
  const definer = newDefiner();
  await definer.define("vip");
  const tenantAdmin = as(colleagueOf(definer.user, ["TenantAdmin"]));
  for (const [command, payload] of [
    ["define-tenant-field", definition("other")],
    ["update-tenant-field", definition("vip", { type: "text" }, { searchable: true })],
    ["delete-tenant-field", { entityName: "property", fieldKey: "vip" }],
  ] as const) {
    expect((await tenantAdmin.refusal(command, payload)).httpStatus).toBe(403);
  }
  expect(await listed(definer)).toEqual([{ fieldKey: "vip", searchable: false }]);
});

test("the quota counts the definitions of all entities of one tenant", async () => {
  const definer = newDefiner();
  for (let index = 1; index <= QUOTA; index++) await definer.define(`field${index}`);

  for (const entityName of ["property", "unit"]) {
    const overflow = definition("overflow", { type: "text" }, { entityName });
    expect(await definer.refusal("define-tenant-field", overflow)).toMatchObject({
      httpStatus: 422,
      details: {
        reason: "cap_exceeded",
        capName: "customFields.fieldDefinition.count",
        limit: QUOTA,
        current: QUOTA,
      },
    });
  }

  const other = newDefiner();
  await other.define("first-on-other-tenant");
  expect(await listed(other)).toHaveLength(1);
});
