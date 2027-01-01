// additionalMemberDirectoryRoles: which non-admin roles may resolve their colleagues' names.

import { afterEach, describe, expect, test } from "bun:test";
import { defineFeature } from "@cosmicdrift/kumiko-framework/engine";
import {
  emptyStackBeforeEachTest,
  resetPiiSubjectKmsForTests,
  setupTestStackForSuite,
} from "@cosmicdrift/kumiko-testing/helpers";
import * as z from "zod";
import { createConfigFeature } from "../../config/index.ts";
import { createUserFeature } from "../../user/index.ts";
import { createTenantFeature } from "../index.ts";
import { TenantQueries } from "../web/constants.ts";
import { encryptFromNowOn, tenantStage } from "./tenant-suite.ts";

const hoursApp = defineFeature("hours-app", (r) => {
  r.queryHandler({
    name: "mine",
    schema: z.object({}),
    access: { roles: ["Office", "Crew"] },
    handler: async () => [],
  });
});

const stack = setupTestStackForSuite(() => ({
  features: [
    createConfigFeature(),
    createUserFeature(),
    createTenantFeature({ additionalMemberDirectoryRoles: ["Office"] }),
    hoursApp,
  ],
}));
const stage = tenantStage(stack);
emptyStackBeforeEachTest(stack);
afterEach(() => resetPiiSubjectKmsForTests());

describe("member directory for a named role", () => {
  test("the named role reads id and name of its own tenant only, another role nothing", async () => {
    const own = await stage.newTenant();
    const foreign = await stage.newTenant();
    const office = await stage.newMember(own, ["Office"], { displayName: "Olga Office" });
    const crew = await stage.newMember(own, ["Crew"], { displayName: "Carl Crew" });
    const stranger = await stage.newMember(foreign, ["Office"], { displayName: "Stranger" });

    const { rows } = await stack.http.queryOk<{ rows: readonly Record<string, unknown>[] }>(
      TenantQueries.memberDirectory,
      {},
      office,
    );
    expect(rows).toHaveLength(2);
    expect(rows).toEqual(
      expect.arrayContaining([
        { id: office.id, label: "Olga Office" },
        { id: crew.id, label: "Carl Crew" },
      ]),
    );
    const foreignLookup = await stack.http.queryOk<{ rows: readonly unknown[] }>(
      TenantQueries.memberDirectory,
      { ids: [stranger.id] },
      office,
    );
    expect(foreignLookup.rows).toEqual([]);
    expect(await stage.query(TenantQueries.memberDirectory, {}, crew)).toBe("403 access_denied");
    expect(await stage.query(TenantQueries.members, {}, office)).toBe("403 access_denied");
  });

  test("a picker pages by search and ids, and an erased colleague gets a placeholder", async () => {
    const kms = encryptFromNowOn();
    const own = await stage.newTenant();
    const office = await stage.newMember(own, ["Office"], { displayName: "Olga Office" });
    const crew = await stage.newMember(own, ["Crew"], { displayName: "Carl Crew" });
    const lookUp = async (payload: Record<string, unknown>) =>
      (
        await stack.http.queryOk<{ rows: readonly unknown[] }>(
          TenantQueries.memberDirectory,
          payload,
          office,
        )
      ).rows;

    expect(await lookUp({ limit: 10, search: "carl" })).toEqual([
      { id: crew.id, label: "Carl Crew" },
    ]);
    await kms.eraseKey({ kind: "user", userId: crew.id });
    expect(await lookUp({ limit: 10, ids: [crew.id] })).toEqual([{ id: crew.id, label: "—" }]);
  });
});
