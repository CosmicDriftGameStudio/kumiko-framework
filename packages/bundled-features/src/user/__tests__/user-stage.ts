import type { SessionUser } from "@cosmicdrift/kumiko-framework/engine";
import { createTestUser, TestUsers } from "@cosmicdrift/kumiko-framework/seeding";
import type { TestStack } from "@cosmicdrift/kumiko-testing/stack";
import { UserHandlers, UserQueries } from "../web/constants.ts";

export type Row = Record<string, unknown>;

export const systemAdmin = TestUsers.systemAdmin;
export const signedInAs = (id: string, roles: string[] = ["User"]) => createTestUser({ id, roles });
export const strangerWith = (role: string) => signedInAs(crypto.randomUUID(), [role]);

/** The user handlers over HTTP, as the SystemAdmin unless a caller is given. */
export function userApi(stack: TestStack) {
  const detail = (id: string) => stack.http.queryOk<Row>(UserQueries.detail, { id }, systemAdmin);
  // Carries the version the row has right now.
  const changeOf = async (id: string, changes: Row) => ({
    id,
    version: (await detail(id))["version"],
    changes,
  });
  return {
    detail,
    changeOf,
    create: async (email: string, values: Row = {}) => {
      const user = { email, displayName: "Max", passwordHash: "seeded-hash", ...values };
      return (await stack.http.writeOk<{ id: string }>(UserHandlers.create, user, systemAdmin)).id;
    },
    createRefusal: (values: Row, caller: SessionUser = systemAdmin) =>
      stack.http.writeErr(UserHandlers.create, { displayName: "Max", ...values }, caller),
    update: async (id: string, changes: Row, caller: SessionUser = systemAdmin) =>
      stack.http.writeOk(UserHandlers.update, await changeOf(id, changes), caller),
    updateRefusal: async (id: string, changes: Row, caller: SessionUser = systemAdmin) =>
      stack.http.writeErr(UserHandlers.update, await changeOf(id, changes), caller),
    me: (id: string, session: Partial<SessionUser> = {}) =>
      stack.http.queryOk<Row>(UserQueries.me, {}, { ...signedInAs(id), ...session }),
    list: async () =>
      (await stack.http.queryOk<{ rows: Row[] }>(UserQueries.list, {}, systemAdmin)).rows,
  };
}
