import { beforeAll } from "bun:test";
import {
  configurePiiSubjectKms,
  InMemoryKmsAdapter,
  type SubjectId,
} from "@cosmicdrift/kumiko-framework/crypto";
import { selectMany, type WhereObject } from "@cosmicdrift/kumiko-framework/db";
import type {
  FeatureDefinition,
  SessionUser,
  TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import {
  colleagueOf,
  outcomeOf,
  seedRow,
  setupTestStackForSuite,
} from "@cosmicdrift/kumiko-testing/helpers";
import type { TestStack } from "@cosmicdrift/kumiko-testing/stack";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { storedAccount, storedTenant } from "../../__tests__/account-stage.ts";
import {
  authMailRendererFeatures,
  seedAuthMailTemplates,
} from "../../auth-email-password/__tests__/auth-mail-stack.ts";
import { createAuthEmailPasswordFeature } from "../../auth-email-password/feature.ts";
import { AuthHandlers } from "../../auth-email-password/web/constants.ts";
import { createAuthFoundationFeature } from "../../auth-foundation/index.ts";
import { createChannelEmailFeature, createInMemoryTransport } from "../../channel-email/index.ts";
import { createConfigFeature } from "../../config/index.ts";
import { createConfigResolver } from "../../config/resolver.ts";
import { createDeliveryFeature, createDeliveryTestContext } from "../../delivery/index.ts";
import { apiTokenTable } from "../../personal-access-tokens/schema/api-token.ts";
import { PatHandlers } from "../../personal-access-tokens/web/constants.ts";
import { createSessionsFeature, userSessionTable } from "../../sessions/index.ts";
import { createUserFeature } from "../../user/feature.ts";
import type { SeedUserOptions } from "../../user/seeding.ts";
import { collectAssignableAppRoles, createTenantFeature } from "../feature.ts";
import { tenantInvitationsTable } from "../invitation-table.ts";
import { tenantMembershipsTable } from "../membership-table.ts";
import { seedTenantMembership } from "../seeding.ts";

type Row = Record<string, unknown>;
type RevocableRow = { readonly revokedAt: unknown };

export const ago = (duration: Temporal.DurationLike) => Temporal.Now.instant().subtract(duration);

class RecordingKms extends InMemoryKmsAdapter {
  /** Subjects whose key was fetched: one fetch is one decrypted person or tenant. */
  requested: SubjectId[] = [];

  override getKey(...args: Parameters<InMemoryKmsAdapter["getKey"]>) {
    this.requested.push(args[0]);
    return super.getKey(...args);
  }
}

/** Switches encryption on from here; the suite switches it off with resetPiiSubjectKmsForTests. */
export function encryptFromNowOn(): RecordingKms {
  const kms = new RecordingKms();
  configurePiiSubjectKms(kms);
  return kms;
}

/** Seeds and read helpers over one stack. Tenants and mailboxes are new per call. */
export function tenantStage(stack: TestStack) {
  const rowsOf = (table: Parameters<typeof selectMany>[1], where: WhereObject = {}) =>
    selectMany<Row>(stack.db, table, where);
  const membershipsOf = (user: Pick<SessionUser, "id" | "tenantId">) =>
    rowsOf(tenantMembershipsTable, { userId: user.id, tenantId: user.tenantId });
  const accessStates = async (table: Parameters<typeof selectMany>[1], user: SessionUser) =>
    (
      await selectMany<RevocableRow>(stack.db, table, { userId: user.id, tenantId: user.tenantId })
    ).map((row) => (row.revokedAt === null ? "active" : "revoked"));

  const newTenant = (name?: string, key?: string) => storedTenant(stack, name, key);

  /** The same person as a member of `tenantId`. */
  async function join(
    user: Pick<SessionUser, "id">,
    tenantId: TenantId,
    roles: readonly string[] = ["User"],
  ): Promise<SessionUser> {
    await seedTenantMembership(stack.db, { userId: user.id, tenantId, roles });
    return { id: user.id, tenantId, roles: [...roles] };
  }

  const newMember = (
    tenantId: TenantId,
    roles?: readonly string[],
    { roles: globalRoles, ...user }: Partial<SeedUserOptions> = {},
  ): Promise<SessionUser> =>
    storedAccount(stack, { ...user, roles, globalRoles, tenants: [tenantId] });

  return {
    rowsOf,
    newTenant,
    newMember,
    join,
    membershipsOf,
    /** The membership's roles, or undefined without a membership. */
    async rolesOf(user: Pick<SessionUser, "id" | "tenantId">): Promise<unknown> {
      const [membership] = await membershipsOf(user);
      return membership && JSON.parse(String(membership["roles"]));
    },
    /** A TenantAdmin in a tenant of their own. */
    newAdmin: async (user?: Partial<SeedUserOptions>) =>
      newMember(await newTenant(), ["TenantAdmin"], user),
    /** "200", or the status with the refusal. */
    write: async (handler: string, payload: unknown, user: SessionUser) =>
      outcomeOf(await stack.http.write(handler, payload, user)),
    query: async (handler: string, payload: unknown, user: SessionUser) =>
      outcomeOf(await stack.http.query(handler, payload, user)),

    async newSession(user: SessionUser, times: Row = {}): Promise<void> {
      await seedRow(stack.db, userSessionTable, {
        id: crypto.randomUUID(),
        userId: user.id,
        tenantId: user.tenantId,
        createdAt: ago({ hours: 3 }),
        expiresAt: ago({ hours: -2 }),
        ...times,
      });
    },
    newToken: (user: SessionUser) =>
      stack.http.writeOk(
        PatHandlers.create,
        { name: "ci", scopes: ["tokens:read"] },
        { ...user, signedInAt: Math.floor(Date.now() / 1000) },
      ),
    sessionsOf: (user: SessionUser) => accessStates(userSessionTable, user),
    tokensOf: (user: SessionUser) => accessStates(apiTokenTable, user),
  };
}

/** A SystemAdmin whose session is in the tenant of `user`, without a membership there. */
export const operatorIn = (user: SessionUser) => colleagueOf(user, ["SystemAdmin"]);

/** An app that sends its invitations by mail, plus the features of the suite. */
export function invitingApp(features: readonly FeatureDefinition[] = []) {
  const transport = createInMemoryTransport();
  const resolveEmail = async () => "unused@test.local";
  const appUrl = "https://app.example.com/invite/accept";
  const stack = setupTestStackForSuite(() => ({
    features: [
      createConfigFeature(),
      createUserFeature(),
      createTenantFeature({
        inviteScreen: true,
        assignableAppRoles: collectAssignableAppRoles(features),
      }),
      createAuthFoundationFeature(),
      createSessionsFeature(),
      ...authMailRendererFeatures(),
      createDeliveryFeature(),
      createChannelEmailFeature({ transport, resolveEmail }),
      createAuthEmailPasswordFeature({ invite: { tokenTtlMinutes: 60, appUrl } }),
      ...features,
    ],
    extraContext: (deps) => ({
      ...createDeliveryTestContext(deps),
      configResolver: createConfigResolver(),
    }),
    authConfig: {
      membershipQuery: "tenant:query:memberships",
      loginHandler: AuthHandlers.login,
      invite: {
        acceptHandler: AuthHandlers.inviteAccept,
        acceptWithLoginHandler: AuthHandlers.inviteAcceptWithLogin,
        signupCompleteHandler: AuthHandlers.inviteSignupComplete,
      },
    },
  }));
  beforeAll(() => seedAuthMailTemplates(stack));
  const stage = tenantStage(stack);
  return {
    stack,
    ...stage,
    invite: (by: SessionUser, email: string, role = "User") =>
      stage.write(AuthHandlers.inviteCreate, { email, role }, by),
    invitationsFor: (email: string) => stage.rowsOf(tenantInvitationsTable, { email }),
    mailsTo: (email: string) => transport.sent.filter(({ to }) => to.includes(email)),
  };
}
