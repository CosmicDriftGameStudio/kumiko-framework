import { describe, expect, test } from "bun:test";
import {
  buildOwnershipClause,
  from,
  matchesRule,
  type OwnershipMap,
  userCanCreateFieldRow,
  userCanReadFieldRow,
  userCanWriteFieldRow,
} from "../ownership.ts";
import type { SessionUser } from "../types/index.ts";

type UserOverrides = Partial<SessionUser> & { claims?: Record<string, unknown> };
type Row = Record<string, unknown>;

// Helper — builds SessionUser with optional claims.
function mkUser(overrides: UserOverrides = {}): SessionUser {
  return {
    id: overrides.id ?? "11111111-0000-4000-8000-000000000001",
    tenantId: overrides.tenantId ?? "22222222-0000-4000-8000-000000000001",
    roles: overrides.roles ?? ["User"],
    ...(overrides.claims ? { claims: overrides.claims } : {}),
  };
}

const ENG_CLAIM = { "teams:teamId": "eng" };
const TEAM_RULE = from("claim:teams:teamId");
const TEAM_LIST_RULE = from("claim:teams:teamIds", "teamId");
const ASSIGNEE_RULE = from("user:id", "assigneeId");
const WHERE_RULE: OwnershipMap[string] = {
  kind: "where",
  where: () => ({ sqlText: "1=1", params: [] }),
};
const TEAM_ACCESS: OwnershipMap = { Admin: "all", TeamMember: TEAM_RULE };
const engMember: UserOverrides = { roles: ["TeamMember"], claims: ENG_CLAIM };
const teamList: UserOverrides = { claims: { "teams:teamIds": ["eng", "ops"] } };

// --- from() parser ---

describe("from() — ref parsing", () => {
  test.each<[string, string, string | undefined, "user" | "claim", string, string]>([
    ["user:id + explicit column", "user:id", "assigneeId", "user", "id", "assigneeId"],
    [
      "user:tenantId + explicit column",
      "user:tenantId",
      "tenantId",
      "user",
      "tenantId",
      "tenantId",
    ],
    // the default column is the claim's second segment
    [
      "claim-ref: default column",
      "claim:teams:teamId",
      undefined,
      "claim",
      "teams:teamId",
      "teamId",
    ],
    // the full qualified name stays preserved
    [
      "claim-ref: column override",
      "claim:teams:teamId",
      "teamIdFk",
      "claim",
      "teams:teamId",
      "teamIdFk",
    ],
  ])("%s", (_name, ref, columnArg, refKind, refPath, column) => {
    expect(from(ref, columnArg)).toEqual({ kind: "from", refKind, refPath, column });
  });

  test.each<[string, string, string | undefined, RegExp]>([
    ["user-ref without column", "user:id", undefined, /require an explicit column/],
    ["unknown user-ref", "user:email", "email", /supports only "user:id" or "user:tenantId"/],
    [
      "claim-ref without 2 segments",
      "claim:teams",
      undefined,
      /must be "claim:<featureName>:<shortName>"/,
    ],
    ["unknown prefix", "group:admins", undefined, /unsupported ref prefix "group"/],
    ["no colon", "teamId", undefined, /no colon found/],
  ])("%s throws", (_name, ref, column, message) => {
    expect(() => from(ref, column)).toThrow(message);
  });
});

// --- matchesRule() — row-level evaluation ---

describe("matchesRule()", () => {
  test.each<[string, OwnershipMap[string], UserOverrides, Row, boolean]>([
    ["claim matches row column", TEAM_RULE, { claims: ENG_CLAIM }, { teamId: "eng" }, true],
    ["claim mismatches row column", TEAM_RULE, { claims: ENG_CLAIM }, { teamId: "ops" }, false],
    ["user has no claim (never match)", TEAM_RULE, { claims: {} }, { teamId: "eng" }, false],
    // safer default than a null-match
    ["row column is null", TEAM_RULE, { claims: ENG_CLAIM }, { teamId: null }, false],
    ["first value of the user's array", TEAM_LIST_RULE, teamList, { teamId: "eng" }, true],
    ["second value of the user's array", TEAM_LIST_RULE, teamList, { teamId: "ops" }, true],
    ["row value not in the user's array", TEAM_LIST_RULE, teamList, { teamId: "sales" }, false],
    [
      "empty user array",
      TEAM_LIST_RULE,
      { claims: { "teams:teamIds": [] } },
      { teamId: "eng" },
      false,
    ],
    ["row column equals user.id", ASSIGNEE_RULE, { id: "u-42" }, { assigneeId: "u-42" }, true],
    [
      "row column differs from user.id",
      ASSIGNEE_RULE,
      { id: "u-42" },
      { assigneeId: "u-7" },
      false,
    ],
    ["'all' with any row", "all", {}, { whatever: "anything" }, true],
    ["'all' with an empty row", "all", {}, {}, true],
  ])("%s", (_name, rule, user, row, expected) => {
    expect(matchesRule(rule, mkUser(user), row)).toBe(expected);
  });
});

// --- userCanReadFieldRow() — multi-role, per-role OR ---

describe("userCanReadFieldRow() — multi-role OR", () => {
  test.each<[string, UserOverrides, OwnershipMap | undefined, string, boolean]>([
    ["Admin passes regardless of row ('all')", { roles: ["Admin"] }, TEAM_ACCESS, "ops", true],
    ["TeamMember passes when claim matches", engMember, TEAM_ACCESS, "eng", true],
    ["TeamMember blocked when claim mismatches", engMember, TEAM_ACCESS, "ops", false],
    ["user with role NOT in map → blocked", { roles: ["Guest"] }, TEAM_ACCESS, "eng", false],
    ["undefined access map → public", { roles: [] }, undefined, "eng", true],
    ["empty access map → public", { roles: ["Admin"] }, {}, "eng", true],
    // TeamMember would fail on the mismatched row, Admin passes
    [
      "multi-role: Admin wins (short-circuit on 'all')",
      { roles: ["TeamMember", "Admin"], claims: ENG_CLAIM },
      TEAM_ACCESS,
      "ops",
      true,
    ],
  ])("%s", (_name, user, map, teamId, expected) => {
    expect(userCanReadFieldRow(mkUser(user), map, { teamId })).toBe(expected);
  });

  // matchesRule() throws on a where-rule (SQL-layer only, can't
  // evaluate in-memory). A read map may legitimately carry one — it belongs
  // on the SQL path (buildOwnershipClause) — so an in-memory read check must
  // fail closed (deny, no throw) instead of crashing the caller with a 500.
  test("role backed by a where-rule → fails closed (deny), does not throw", () => {
    const whereMap: OwnershipMap = { Support: WHERE_RULE };
    const user = mkUser({ roles: ["Support"] });
    expect(() => userCanReadFieldRow(user, whereMap, { teamId: "ops" })).not.toThrow();
    expect(userCanReadFieldRow(user, whereMap, { teamId: "ops" })).toBe(false);
  });

  test("where-rule role does not block a later 'all' role in the same access map", () => {
    const mixedMap: OwnershipMap = { Support: WHERE_RULE, Admin: "all" };
    const user = mkUser({ roles: ["Support", "Admin"] });
    expect(userCanReadFieldRow(user, mixedMap, { teamId: "ops" })).toBe(true);
  });
});

// --- userCanWriteFieldRow() — STRADDLE PREVENTION ---

describe("userCanWriteFieldRow() — Straddle-attack prevention", () => {
  // Critical test from the advisor review: a user with two roles,
  // each role's rule matches only ONE of (old, new). An aggregated check
  // (any-role passes old) AND (any-role passes new) would wrongly allow.
  // The correct atomic check requires ONE role whose rule passes BOTH.

  const accessMap: OwnershipMap = { Driver: ASSIGNEE_RULE, Manager: TEAM_RULE };
  const driver: UserOverrides = { roles: ["Driver"], id: "me" };
  const mine = { assigneeId: "me" };
  const foreign = { assigneeId: "other" };

  test.each<[string, UserOverrides, OwnershipMap | undefined, Row, Row, boolean]>([
    // old row matches only Driver, new row only Manager: no single role passes both
    [
      "SECURITY: [Driver, Manager] straddling old and new → blocked",
      { id: "me", roles: ["Driver", "Manager"], claims: { "teams:teamId": "myTeam" } },
      accessMap,
      { assigneeId: "me", teamId: "otherTeam" },
      { assigneeId: "other", teamId: "myTeam" },
      false,
    ],
    [
      "single role passing both old AND new → allowed",
      driver,
      accessMap,
      { assigneeId: "me", teamId: "any" },
      { assigneeId: "me", teamId: "any2" },
      true,
    ],
    [
      "passes old but not new (row-grab via column change)",
      driver,
      accessMap,
      mine,
      foreign,
      false,
    ],
    ["passes new but not old (grab of a foreign row)", driver, accessMap, foreign, mine, false],
    [
      "'all' rule skips row-check entirely",
      { roles: ["Admin"] },
      { Admin: "all" },
      { any: "old" },
      { any: "new" },
      true,
    ],
    ["user with role NOT in map → blocked", { roles: ["Guest"] }, accessMap, mine, mine, false],
    ["undefined access map → public (always write)", {}, undefined, {}, {}, true],
  ])("%s", (_name, user, map, oldRow, newRow, expected) => {
    expect(userCanWriteFieldRow(mkUser(user), map, oldRow, newRow)).toBe(expected);
  });

  // The write path never reaches SQL, so a where-rule there can only
  // deny. Boot validation rejects the shape; this is the runtime backstop for
  // maps assembled outside validateBoot.
  test("role backed by a where-rule → fails closed (deny), does not throw", () => {
    const user = mkUser({ roles: ["Support"] });
    const whereMap: OwnershipMap = { Support: WHERE_RULE };
    expect(() => userCanWriteFieldRow(user, whereMap, { a: 1 }, { a: 2 })).not.toThrow();
    expect(userCanWriteFieldRow(user, whereMap, { a: 1 }, { a: 2 })).toBe(false);
  });
});

// --- buildOwnershipClause() — SQL WHERE builder ---

describe("buildOwnershipClause() — SQL WHERE builder", () => {
  // Fake table — buildOwnershipClause checks (table[field] !== undefined)
  // and falls back to snake_case mapping for column names. The fixture
  // shape mirrors drizzle's pgTable for the purposes of the assertions
  // here; we don't assert on the serialized SQL text.
  const fakeTable: Record<string, unknown> = {
    teamId: { name: "team_id" },
    assigneeId: { name: "assignee_id" },
    tenantId: { name: "tenant_id" },
  };
  const member = (claims?: Record<string, unknown>): UserOverrides => ({
    roles: ["TeamMember"],
    claims,
  });

  test.each<[string, UserOverrides, OwnershipMap | undefined, "pass" | "empty" | "sql"]>([
    ["undefined access map (public entity)", {}, undefined, "pass"],
    ["empty access map (no rules = no restriction)", {}, {}, "pass"],
    ["user role with 'all' (short-circuit)", { roles: ["Admin"] }, { Admin: "all" }, "pass"],
    ["multi-role: any role with 'all'", { roles: ["TeamMember", "Admin"] }, TEAM_ACCESS, "pass"],
    ["user has no matching role in map", { roles: ["Guest"] }, TEAM_ACCESS, "empty"],
    ["claim-rule with matching claim", engMember, { TeamMember: TEAM_RULE }, "sql"],
    [
      "array claim with values (inArray)",
      member({ "teams:teamIds": ["eng", "ops"] }),
      { TeamMember: TEAM_LIST_RULE },
      "sql",
    ],
    ["empty array claim", member({ "teams:teamIds": [] }), { TeamMember: TEAM_LIST_RULE }, "empty"],
    ["user has role but no claim value", member({}), { TeamMember: TEAM_RULE }, "empty"],
    // the Manager branch drops out without a teamId claim, the Driver branch remains
    [
      "multi-role: one role has its claim, the other not",
      { id: "me", roles: ["Driver", "Manager"], claims: {} },
      { Driver: ASSIGNEE_RULE, Manager: TEAM_RULE },
      "sql",
    ],
    [
      "multi-role: every rule dropped",
      { roles: ["TeamMember", "Viewer"], claims: {} },
      { TeamMember: TEAM_RULE, Viewer: from("claim:scopes:region") },
      "empty",
    ],
    [
      "where-rule escape hatch: caller's SQL passed through",
      { roles: ["Auditor"] },
      { Auditor: { kind: "where", where: () => ({ sqlText: "custom_expr_42 = 1", params: [] }) } },
      "sql",
    ],
    // the boot validator would have caught it; never pass the request through unrestricted
    [
      "unknown column (fail-closed)",
      engMember,
      { TeamMember: from("claim:teams:teamId", "nonExistentColumn") },
      "empty",
    ],
  ])("%s", (_name, user, map, kind) => {
    expect(buildOwnershipClause(mkUser(user), map, fakeTable).kind).toBe(kind);
  });
});

// --- userCanCreateFieldRow() ---

describe("userCanCreateFieldRow() — create case (no old row)", () => {
  test.each<[string, UserOverrides, string, boolean]>([
    ["TeamMember creating row with matching teamId → allowed", engMember, "eng", true],
    ["TeamMember creating row with foreign teamId → blocked", engMember, "ops", false],
    ["Admin 'all' creates anything", { roles: ["Admin"] }, "ops", true],
  ])("%s", (_name, user, teamId, expected) => {
    expect(userCanCreateFieldRow(mkUser(user), TEAM_ACCESS, { teamId })).toBe(expected);
  });

  // Create used to hand a where-rule to matchesRule(), which throws —
  // every create against such an entity ended as a 500. It now denies, exactly
  // like userCanWriteFieldRow does for update/delete.
  test("role backed by a where-rule → fails closed (deny), does not throw", () => {
    const user = mkUser({ roles: ["Support"] });
    const whereMap: OwnershipMap = { Support: WHERE_RULE };
    expect(() => userCanCreateFieldRow(user, whereMap, { teamId: "ops" })).not.toThrow();
    expect(userCanCreateFieldRow(user, whereMap, { teamId: "ops" })).toBe(false);
  });

  test("where-rule role does not block a later 'all' role in the same access map", () => {
    const user = mkUser({ roles: ["Support", "Admin"] });
    const mixedMap: OwnershipMap = { Support: WHERE_RULE, Admin: "all" };
    expect(userCanCreateFieldRow(user, mixedMap, { teamId: "ops" })).toBe(true);
  });
});
