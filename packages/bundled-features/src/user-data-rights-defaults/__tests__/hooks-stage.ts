import { expect } from "bun:test";
import {
  createTenantDataDestroyDb,
  createTenantDb,
  selectMany,
  type WhereObject,
} from "@cosmicdrift/kumiko-framework/db";
import type {
  FeatureDefinition,
  TenantId,
  UserDataHookCtx,
} from "@cosmicdrift/kumiko-framework/engine";
import { createFilesFeature } from "@cosmicdrift/kumiko-framework/files";
import {
  colleagueOf,
  seedRowViaEventStore,
  setupTestStackForSuite,
  userOfNewTenant,
} from "@cosmicdrift/kumiko-testing/helpers";
import type { TestStack, TestStackOptions } from "@cosmicdrift/kumiko-testing/stack";
import { identityFeatures, userDataRightsFeatures } from "../../__tests__/feature-bundles.ts";
import { USER_STATUS, userTable } from "../../user/index.ts";
import { createUserDataRightsDefaultsFeature } from "../feature.ts";

/** Somebody in one tenant: a hook only ever works on this pair. */
export type Person = { readonly id: string; readonly tenantId: TenantId };
export type StoredRow = Readonly<Record<string, unknown>>;

export const newPerson = (): Person => userOfNewTenant();

/** The person, somebody else in the same tenant, and the person again in another tenant. */
export function peopleAround() {
  const person = userOfNewTenant();
  return { person, colleague: colleagueOf(person), elsewhere: { ...newPerson(), id: person.id } };
}

export const hookContextOn = (
  { db, registry }: Pick<TestStack, "db" | "registry">,
  { id: userId, tenantId }: Person,
): UserDataHookCtx => ({
  db: createTenantDb({ db, tenantId, mode: "tenant" }),
  registry,
  tenantId,
  userId,
});

/** The default hooks on a real database, together with the features whose rows they cover. */
export function hooksSuite(
  features: () => readonly FeatureDefinition[],
  options: Omit<TestStackOptions, "features"> = {},
) {
  const stack = setupTestStackForSuite(() => ({
    ...options,
    features: [
      ...identityFeatures(),
      createFilesFeature(),
      ...userDataRightsFeatures(),
      createUserDataRightsDefaultsFeature(),
      ...features(),
    ],
  }));

  return {
    stack,
    hookContext: (person: Person) => hookContextOn(stack, person),
    destroyContext: (tenantId: TenantId) => ({
      db: createTenantDataDestroyDb({
        db: stack.db,
        tenantId,
        grants: { unsafeRaw: { reason: "test: destroy hook of delivery", grants: ["unsafeRaw"] } },
      }),
      registry: stack.registry,
      tenantId,
    }),
    rows: (table: Parameters<typeof selectMany>[1], where: WhereObject) =>
      selectMany<StoredRow>(stack.db, table, where),
    /** The account of the person, whose address is returned. */
    async storedAccount({ id }: Person): Promise<string> {
      const email = `user-${id}@example.com`;
      await seedRowViaEventStore(stack.db, userTable, {
        id,
        email,
        passwordHash: "hashed-password",
        displayName: "Max Member",
        locale: "de",
        emailVerified: true,
        roles: '["Member"]',
        status: USER_STATUS.Active,
      });
      return email;
    },
  };
}

export const anyInstant = expect.stringMatching(/^\d{4}-\d\d-\d\dT.*Z$/);
