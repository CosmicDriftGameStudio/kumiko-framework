import { beforeEach, describe, expect, test } from "bun:test";
import type { FeatureDefinition } from "../../types/index.ts";
import { warnOnUniqueAccessRoles } from "../access-roles.ts";
import type { BootWarning, BootWarningSink } from "../boot-warning.ts";

type HandlerMap = "writeHandlers" | "queryHandlers" | "streamHandlers";

function featureWithHandler(name: string, map: HandlerMap, handler: string, role: string) {
  return {
    name,
    writeHandlers: {},
    queryHandlers: {},
    streamHandlers: {},
    [map]: { [handler]: { name: handler, access: { roles: [role] } } },
  } as unknown as FeatureDefinition;
}

const createUser = featureWithHandler("users", "writeHandlers", "create-user", "Admin");

describe("warnOnUniqueAccessRoles", () => {
  let warnings: BootWarning[];
  const warn: BootWarningSink = (warning) => {
    warnings.push(warning);
  };

  beforeEach(() => {
    warnings = [];
  });

  test("warns when a role is used by exactly one handler", () => {
    warnOnUniqueAccessRoles(warn, [createUser]);

    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatchObject({ kind: "access/unique-role" });
    const msg = warnings[0]!.message;
    expect(msg).toContain("Admin");
    expect(msg).toContain("users:write:create-user");
  });

  test.each<[string, FeatureDefinition[]]>([
    [
      "the same role is used by two different handlers",
      [createUser, featureWithHandler("billing", "queryHandlers", "list-invoices", "Admin")],
    ],
    [
      "built-in roles 'all' or 'system' are used by one handler",
      [
        featureWithHandler("misc", "writeHandlers", "open-endpoint", "all"),
        featureWithHandler("admin-tools", "streamHandlers", "audit-log", "system"),
      ],
    ],
  ])("does NOT warn when %s", (_name, features) => {
    warnOnUniqueAccessRoles(warn, features);
    expect(warnings).toHaveLength(0);
  });
});
