import { describe, expect, test } from "bun:test";
import { stubWrite, validateBoot } from "../../__tests__/boot-fixtures.ts";
import { plaintextText } from "../../__tests__/plaintext-fields.ts";
import { defineFeature } from "../../define-feature.ts";
import { createEntity, createTextField } from "../../factories.ts";
import { from } from "../../ownership.ts";

type EntitySpec = Parameters<typeof createEntity>[0];

const requiredText = createTextField({ required: true, personal: false, reason: "test_fixture" });
const TEAM_FIELDS = { teamId: requiredText };
const ASSIGNEE_FIELDS = { assigneeId: plaintextText };

const teams = defineFeature("teams", (r) => {
  r.claimKey({ name: "teamId", type: "string" });
});

function accounts(roles: string[]) {
  return defineFeature("accounts", (r) => {
    r.writeHandler(stubWrite("accounts:create", { access: { roles }, data: null }));
  });
}

function orders(spec: Partial<EntitySpec>) {
  return defineFeature("orders", (r) => {
    r.entity(createEntity({ name: "order", table: "orders", fields: TEAM_FIELDS, ...spec }));
  });
}

function contracts(claim: `claim:${string}:${string}`, write?: ReturnType<typeof from>) {
  const rules = { TeamMember: from(claim) };
  return defineFeature("contracts", (r) => {
    r.entity(
      createEntity({
        name: "contract",
        table: "contracts",
        fields: {
          ...TEAM_FIELDS,
          propC: createTextField({
            access: {
              read: write ? { Admin: "all", ...rules } : rules,
              ...(write && { write: { Admin: "all", TeamMember: write } }),
            },
            personal: false,
            reason: "test_fixture",
          }),
        },
      }),
    );
  });
}

const subqueryOrders = (column: (tableName: string) => string) =>
  orders({
    fields: { entityId: requiredText },
    access: {
      read: {
        Auditor: {
          kind: "where",
          where: (_user, ctx) => ({
            sqlText:
              "EXISTS (SELECT 1 FROM teams t " +
              `WHERE t.entity_id = ${column(ctx.tableName)} AND t.team_id = $${ctx.paramStart})`,
            params: ["team-a"],
          }),
        },
      },
    },
  });

describe("ownership rules", () => {
  test.each([
    [
      "entity.access.read with a claim-rule whose QN exists",
      [
        teams,
        orders({ access: { read: { Admin: "all", TeamMember: from("claim:teams:teamId") } } }),
      ],
    ],
    [
      "a field-level ownership rule with existing claim + column",
      [teams, contracts("claim:teams:teamId", from("claim:teams:teamId"))],
    ],
    [
      "a user-ref rule with a valid column",
      [
        orders({
          fields: ASSIGNEE_FIELDS,
          access: { read: { Driver: from("user:id", "assigneeId") } },
        }),
      ],
    ],
    [
      "'all' and { where } rules (no ref to check)",
      [
        orders({
          fields: ASSIGNEE_FIELDS,
          access: {
            read: {
              Admin: "all",
              Auditor: { kind: "where", where: () => ({ queryChunks: [] }) as never },
            },
          },
        }),
      ],
    ],
    [
      "a where-rule with a correctly qualified column inside a subquery",
      [subqueryOrders((tableName) => `${tableName}.entity_id`)],
    ],
    [
      "a framework column (tenantId) as rule target",
      [
        teams,
        orders({
          fields: {},
          access: { read: { TeamMember: from("claim:teams:teamId", "tenantId") } },
        }),
      ],
    ],
    [
      "OwnershipMap roles that handler access rules reference too",
      [
        accounts(["Admin", "TeamMember"]),
        orders({ access: { read: { Admin: "all", TeamMember: "all" } } }),
      ],
    ],
    // Without any non-builtin handler role there is no corpus to validate role names against.
    [
      "any role name when no handler declares non-builtin roles",
      [orders({ access: { read: { AnyRole: "all" } } })],
    ],
  ])("accepts %s", (_name, features) => {
    expect(() => validateBoot(features)).not.toThrow();
  });

  test.each([
    [
      "a claim-QN that no feature declared",
      [orders({ access: { read: { TeamMember: from("claim:teams:teamId") } } })],
      /entity "order"\.access\.read.*references unknown claim "teams:teamId"/,
    ],
    [
      "a column name that doesn't exist on the entity",
      [
        teams,
        orders({
          access: { read: { TeamMember: from("claim:teams:teamId", "nonExistentColumn") } },
        }),
      ],
      /references column "nonExistentColumn" which does not exist/,
    ],
    [
      "an unknown claim on a field-level rule",
      [contracts("claim:nowhere:teamId")],
      /contract\.propC\.access\.read.*references unknown claim "nowhere:teamId"/,
    ],
    [
      "a where-rule with an unqualified column inside a subquery",
      [subqueryOrders(() => "entity_id")],
      /unqualified/i,
    ],
    [
      "a role-name typo in an OwnershipMap when a handler declares the real role",
      [accounts(["Admin"]), orders({ access: { read: { Admi: "all" } } })],
      /unknown role "Admi".*Known roles: Admin, all, system/,
    ],
    [
      "a role-name typo in legacy string[] field-access",
      [
        accounts(["Admin"]),
        orders({
          fields: {
            secret: createTextField({
              access: { read: ["Admni"] },
              personal: false,
              reason: "test_fixture",
            }),
          },
        }),
      ],
      /order\.secret\.access\.read.*unknown role "Admni"/,
    ],
  ])("rejects %s", (_name, features, message) => {
    expect(() => validateBoot(features)).toThrow(message);
  });
});
