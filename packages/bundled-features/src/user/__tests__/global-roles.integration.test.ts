import { describe, expect, test } from "bun:test";
import type { SessionUser } from "@cosmicdrift/kumiko-framework/engine";
import { eventsTable } from "@cosmicdrift/kumiko-framework/event-store";
import { parseRoles } from "@cosmicdrift/kumiko-framework/utils";
import {
  emptyStackBeforeEachTest,
  outcomeOf,
  resetTestTables,
  setupTestStackForSuite,
} from "@cosmicdrift/kumiko-testing/helpers";
import { identityFeatures } from "../../__tests__/feature-bundles.ts";
import { userTable } from "../schema/user.ts";
import { softDeleteUserViaEventStore } from "../testing.ts";
import { UserErrors, UserHandlers } from "../web/constants.ts";
import { signedInAs, strangerWith, systemAdmin, userApi } from "./user-stage.ts";

const stack = setupTestStackForSuite(() => ({ features: identityFeatures() }));
emptyStackBeforeEachTest(stack);
const users = userApi(stack);

const rolesOf = async (id: string) => parseRoles((await users.detail(id))["roles"]);
const createAdmin = (email: string) => users.create(email, { roles: ["SystemAdmin"] });

const ELEVATION_REFUSED = {
  httpStatus: 403,
  code: "access_denied",
  details: { reason: UserErrors.roleElevationForbidden },
};
const LAST_ADMIN_REFUSED = {
  httpStatus: 409,
  code: "conflict",
  details: { reason: UserErrors.cannotDemoteLastSystemAdmin },
};

describe("global roles", () => {
  test.each([[["SystemAdmin"]], [["User", "Editor"]]])(
    "a SystemAdmin sets them to %j",
    async (roles) => {
      const id = await users.create("target@example.com");
      await users.update(id, { roles });
      expect(await rolesOf(id)).toEqual(roles);
    },
  );

  const elevate = async (id: string, caller: SessionUser) => {
    const refusal = await users.updateRefusal(id, { roles: ["SystemAdmin"] }, caller);
    expect(await rolesOf(id)).toEqual([]);
    return refusal;
  };

  test.each(["TenantAdmin", "User"])("a %s cannot raise anyone", async (role) => {
    const id = await users.create("target@example.com");
    // The write access of the field refuses before the elevation guard of the handler.
    expect(await elevate(id, signedInAs(id, [role]))).toMatchObject({
      httpStatus: 403,
      details: { reason: "field_access_denied" },
    });
    expect(await elevate(id, strangerWith(role))).toMatchObject({
      httpStatus: 403,
      code: "access_denied",
    });
  });

  test("an unknown role is refused on update and on create", async () => {
    const id = await users.create("target@example.com");
    const roles = ["UnknownRole"];
    expect(await users.updateRefusal(id, { roles })).toMatchObject(ELEVATION_REFUSED);
    expect(await users.createRefusal({ email: "new@example.com", roles })).toMatchObject(
      ELEVATION_REFUSED,
    );
  });
});

describe("the last active SystemAdmin", () => {
  test("can be demoted only while another one is active", async () => {
    const first = await createAdmin("first@example.com");
    expect(await users.updateRefusal(first, { roles: ["User"] })).toMatchObject(LAST_ADMIN_REFUSED);
    expect(await users.updateRefusal(first, { roles: [] })).toMatchObject(LAST_ADMIN_REFUSED);

    const second = await createAdmin("second@example.com");
    await users.update(first, { roles: ["User", "Editor"] });
    expect(await rolesOf(first)).toEqual(["User", "Editor"]);

    expect(await users.updateRefusal(second, { roles: ["User"] })).toMatchObject(
      LAST_ADMIN_REFUSED,
    );
    expect(await rolesOf(second)).toEqual(["SystemAdmin"]);
  });

  test("can change everything else", async () => {
    const id = await createAdmin("only@example.com");
    await users.update(id, { displayName: "Renamed" });
    expect(await users.detail(id)).toMatchObject({ displayName: "Renamed" });
  });

  test("is not covered by a soft-deleted one", async () => {
    const active = await createAdmin("active@example.com");
    await softDeleteUserViaEventStore(stack.db, await createAdmin("deleted@example.com"));
    expect(await users.updateRefusal(active, { roles: ["User"] })).toMatchObject(
      LAST_ADMIN_REFUSED,
    );
  });

  test("survives two demotions at once: one wins, one is refused", async () => {
    // One trial still lands on one winner in about 25 % of runs without the advisory lock; ten
    // push the chance of missing a reintroduced race down to roughly 0.25^10.
    for (let trial = 0; trial < 10; trial++) {
      // The survivor of the trial before would count as another active SystemAdmin.
      await resetTestTables(stack.db, [userTable, eventsTable]);
      const admins = [await createAdmin("a@example.com"), await createAdmin("b@example.com")];
      const demotions = await Promise.all(
        admins.map((id) => users.changeOf(id, { roles: ["User"] })),
      );

      const outcomes = await Promise.all(
        demotions.map((demotion) =>
          stack.http.write(UserHandlers.update, demotion, systemAdmin).then(outcomeOf),
        ),
      );

      expect(outcomes.sort()).toEqual(["200", `409 ${UserErrors.cannotDemoteLastSystemAdmin}`]);
      const roles = (await Promise.all(admins.map(rolesOf))).flat();
      expect(roles.sort()).toEqual(["SystemAdmin", "User"]);
    }
  });
});
