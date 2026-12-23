// The passwordless bootstrap, from the plan over the invitation mail to the login. Nobody gets a
// global role before accepting, and nobody but the system or a SystemAdmin can hand one out.

import { describe, expect, test } from "bun:test";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import {
  access,
  ConfigScopes,
  createTenantConfig,
  defineFeature,
  type SessionUser,
  type TenantId,
  type WriteResult,
} from "@cosmicdrift/kumiko-framework/engine";
import { eventsTable } from "@cosmicdrift/kumiko-framework/event-store";
import { parseRoles } from "@cosmicdrift/kumiko-framework/utils";
import { subjectKeysForEachTest } from "@cosmicdrift/kumiko-testing/helpers";
import { PASSWORD, storedTenant } from "../../__tests__/account-stage.ts";
import { configValuesTable } from "../../config/table.ts";
import { ConfigHandlers } from "../../config/web/constants.ts";
import { TenantQueries } from "../../tenant/index.ts";
import { tenantInvitationsTable } from "../../tenant/invitation-table.ts";
import { tenantTable } from "../../tenant/schema/tenant.ts";
import { userTable } from "../../user/schema/user.ts";
import {
  type BootstrapPlan,
  BootstrapPlanError,
  type BootstrapReport,
  BootstrapWriteError,
  bootstrapTenants,
} from "../bootstrap.ts";
import { invalidateExistingInviteToken } from "../invite-token-store.ts";
import { AuthHandlers } from "../web/constants.ts";
import { authStackForSuite, bearer, INVITE, unusedEmail } from "./auth-stage.ts";

const GREETING = "bootstrap-probe:config:greeting";
const LOCKED = "bootstrap-probe:config:locked";
const TENANT_ROLE_ONLY = "bootstrap-probe:config:tenant-role-only";
const PII_NOTE = "bootstrap-probe:config:pii-note";
const ENCRYPTED_NOTE = "bootstrap-probe:config:encrypted-note";

const configProbeFeature = defineFeature("bootstrap-probe", (r) => {
  r.config({
    keys: {
      greeting: createTenantConfig("text", { default: "hello" }),
      // Only the system may write this one, the bootstrap has to reach it all the same.
      locked: createTenantConfig("select", {
        default: "optional",
        options: ["optional", "admins", "all"],
        write: access.system,
      }),
      "pii-note": createTenantConfig("text", { default: "", piiEncrypted: true }),
      "encrypted-note": createTenantConfig("text", { default: "", encrypted: true }),
      // Like an app that keeps SystemAdmin out of tenant data.
      "tenant-role-only": createTenantConfig("text", {
        default: "",
        write: access.roles("TenantAdmin"),
      }),
    },
  });
});

const { stack, configCipher, sentMails, post, mailedToken, signIn, switchTenant } =
  authStackForSuite({ mails: true, auth: { invite: INVITE }, features: [configProbeFeature] });

const bootstrap = (plan: BootstrapPlan) =>
  bootstrapTenants(
    {
      db: stack.unscopedDb,
      redis: stack.redis.redis,
      dispatcher: stack.dispatcher,
      registry: stack.registry,
      configCipher,
    },
    plan,
  );
type PlannedTenant = BootstrapPlan["tenants"][number];
const planned = (id: TenantId, rest: Partial<PlannedTenant> = {}): PlannedTenant => ({
  id,
  key: `tenant-${id}`,
  name: "Acme",
  ...rest,
});

/** Two tenants: carol is invited to the first as an editor, root to become SystemAdmin there. */
function launch(first: TenantId = crypto.randomUUID()) {
  const second: TenantId = crypto.randomUUID();
  const root = unusedEmail();
  const carol = unusedEmail();
  const seeded: TenantId[] = [];
  const plan: BootstrapPlan = {
    tenants: [planned(first, { invites: [{ email: carol, role: "Editor" }] }), planned(second)],
    systemAdmins: [{ email: root, tenantId: first, role: "TenantAdmin" }],
    seed: async ({ tenantId }) => {
      seeded.push(tenantId);
    },
  };
  return { first, second, root, carol, seeded, plan };
}

const outcomes = ({ invites }: BootstrapReport) =>
  Object.fromEntries(invites.map(({ email, outcome }) => [email, outcome]));
const invitationsOf = (email: string) => selectMany(stack.db, tenantInvitationsTable, { email });
const invitedGlobalRoles = async (email: string) =>
  (await invitationsOf(email)).map((invitation) => parseRoles(invitation["globalRoles"]));
const globalRolesOf = async (email: string) =>
  (await selectMany(stack.db, userTable, { email })).map((user) => parseRoles(user["roles"]));

const acceptWith = (token: string) => post("invite-signup-complete", { token, password: PASSWORD });
async function accept(email: string) {
  expect((await acceptWith(mailedToken(email))).status).toBe(200);
}

const actorIn = (tenantId: TenantId, ...roles: string[]): SessionUser => ({
  id: crypto.randomUUID(),
  tenantId,
  roles,
});

describe("the config of a planned tenant", () => {
  const storedValues = async (tenantId: TenantId) =>
    Object.fromEntries(
      (await selectMany(stack.db, configValuesTable, { tenantId })).map((r) => [r.key, r.value]),
    );

  test("is applied on every run, but only what has changed", async () => {
    const id: TenantId = crypto.randomUUID();
    const run = async (greeting: string) =>
      (
        await bootstrap({
          tenants: [planned(id, { config: { [GREETING]: greeting, [LOCKED]: "admins" } })],
        })
      ).tenants;

    expect(await run("hi")).toMatchObject([{ configApplied: [GREETING, LOCKED] }]);
    expect(await storedValues(id)).toEqual({ [GREETING]: '"hi"', [LOCKED]: '"admins"' });

    expect(await run("hi")).toEqual([{ id, outcome: "exists", seeded: false, configApplied: [] }]);

    expect(await run("servus")).toMatchObject([{ configApplied: [GREETING] }]);
    expect(await storedValues(id)).toEqual({ [GREETING]: '"servus"', [LOCKED]: '"admins"' });
  });

  test("fails the run when a key rejects its value", async () => {
    const config = { [LOCKED]: "nonsense" };
    const plan = { tenants: [planned(crypto.randomUUID(), { config })] };
    await expect(bootstrap(plan)).rejects.toThrow(BootstrapWriteError);
  });

  // Only here: with subject keys the emails of users are encrypted too, and the other tests look
  // them up in plain text.
  describe("when it is encrypted", () => {
    subjectKeysForEachTest();

    test("is compared in plain text, so the same value is not written again", async () => {
      const tenantId: TenantId = crypto.randomUUID();
      const run = async (note: string) => {
        const config = { [PII_NOTE]: note, [ENCRYPTED_NOTE]: note };
        const { tenants } = await bootstrap({ tenants: [planned(tenantId, { config })] });
        return tenants[0]?.configApplied;
      };
      const events = () =>
        selectMany(stack.db, eventsTable, { aggregateType: "config-value", tenantId });

      expect(await run("alpha")).toEqual([PII_NOTE, ENCRYPTED_NOTE]);
      const values = await storedValues(tenantId);
      expect(Object.keys(values).sort()).toEqual([ENCRYPTED_NOTE, PII_NOTE]);
      const { length } = await events();
      expect(length).toBeGreaterThan(0);

      expect(await run("alpha")).toEqual([]);
      expect(await events()).toHaveLength(length);
      expect(await storedValues(tenantId)).toEqual(values);

      expect(await run("beta")).toEqual([PII_NOTE, ENCRYPTED_NOTE]);
    });
  });
});

describe("a launch plan", () => {
  test("leads over the mails to logins, and a second run changes nothing", async () => {
    const { first, second, root, carol, seeded, plan } = launch();

    const report = await bootstrap(plan);

    const created = { outcome: "created", seeded: true, configApplied: [] } as const;
    expect(report.tenants).toEqual([
      { id: first, ...created },
      { id: second, ...created },
    ]);
    expect(seeded).toEqual([first, second]);
    expect(outcomes(report)).toEqual({ [root]: "invited", [carol]: "invited" });
    expect(sentMails.map(({ to }) => to).sort()).toEqual([carol, root].sort());
    expect(await globalRolesOf(root)).toEqual([]);

    await accept(root);
    await accept(carol);
    expect(await globalRolesOf(root)).toEqual([["SystemAdmin"]]);
    expect(await globalRolesOf(carol)).toEqual([[]]);

    const { token } = await signIn({ email: root });
    const listTenants = (session: string) =>
      stack.http.raw(
        "POST",
        "/api/query",
        { type: TenantQueries.list, payload: {} },
        bearer(session),
      );
    expect((await listTenants(token)).status).toBe(200);
    expect((await listTenants((await signIn({ email: carol })).token)).status).toBe(403);
    // The global role opens no tenant without a membership in it.
    expect((await switchTenant(token, second)).status).toBe(403);

    const rerun = await bootstrap(plan);
    const existing = { outcome: "exists", seeded: false, configApplied: [] } as const;
    expect(rerun.tenants).toEqual([
      { id: first, ...existing },
      { id: second, ...existing },
    ]);
    expect(seeded).toEqual([first, second]);
    expect(outcomes(rerun)).toEqual({ [root]: "active", [carol]: "active" });
    expect(sentMails).toHaveLength(2);
    expect(await invitationsOf(root)).toHaveLength(1);
  });

  test("sends an invitation again only when it has expired", async () => {
    const { root, carol, plan } = launch();
    await bootstrap(plan);

    expect(outcomes(await bootstrap(plan))).toEqual({ [root]: "pending", [carol]: "pending" });
    expect(sentMails).toHaveLength(2);

    // Redis alone knows about the expiry.
    const [invitation] = await invitationsOf(root);
    await invalidateExistingInviteToken(stack.redis.redis, String(invitation?.["id"]));

    expect(outcomes(await bootstrap(plan))).toEqual({ [root]: "resent", [carol]: "pending" });
    expect(sentMails).toHaveLength(3);
    await accept(root);
    expect(await globalRolesOf(root)).toEqual([["SystemAdmin"]]);
  });

  test("seeds with the roles of the app, where the system write is denied", async () => {
    const id: TenantId = crypto.randomUUID();
    const handlerQn = ConfigHandlers.set;
    const payload = { key: TENANT_ROLE_ONLY, value: "seeded", scope: ConfigScopes.tenant };
    const results: WriteResult[] = [];
    await bootstrap({
      tenants: [planned(id)],
      seed: async ({ tenantId, dispatchWriteAs, dispatchSystemWrite }) => {
        results.push(await dispatchSystemWrite({ handlerQn, payload, tenantId }));
        results.push(await dispatchWriteAs({ handlerQn, payload, roles: ["TenantAdmin"] }));
      },
    });

    expect(results).toMatchObject([
      { isSuccess: false, error: { code: "access_denied" } },
      { isSuccess: true },
    ]);
    const rows = await selectMany(stack.db, configValuesTable, { tenantId: id });
    expect(rows.map(({ value }) => value)).toEqual(['"seeded"']);
  });

  test("does not seed a tenant that exists already", async () => {
    const { first, second, seeded, plan } = launch(await storedTenant(stack));
    const { tenants } = await bootstrap(plan);
    const existing = { id: first, outcome: "exists", seeded: false, configApplied: [] } as const;
    expect(tenants[0]).toEqual(existing);
    expect(seeded).toEqual([second]);
  });

  test.each([
    [
      "one email twice for a tenant",
      ({ carol, first }: ReturnType<typeof launch>) => [carol.toUpperCase(), first] as const,
    ],
    [
      "a SystemAdmin in a tenant it does not list",
      ({ root }: ReturnType<typeof launch>) => [root, crypto.randomUUID()] as const,
    ],
  ])("is rejected with %s, before anything is written", async (_title, adminFor) => {
    const launched = launch();
    const [email, tenantId] = adminFor(launched);
    const systemAdmins = [{ email, tenantId, role: "TenantAdmin" }];
    await expect(bootstrap({ ...launched.plan, systemAdmins })).rejects.toBeInstanceOf(
      BootstrapPlanError,
    );
    expect(await selectMany(stack.db, tenantTable, { id: launched.first })).toHaveLength(0);
    expect(sentMails).toHaveLength(0);
  });
});

describe("a global role", () => {
  const globalRoles = ["SystemAdmin"];

  test.each([
    ["the system invitation from a TenantAdmin", AuthHandlers.systemInviteCreate, []],
    ["the system invitation from a SystemAdmin", AuthHandlers.systemInviteCreate, globalRoles],
    ["an invitation from a TenantAdmin", AuthHandlers.inviteCreate, []],
  ])("cannot be handed out with %s", async (_title, handler, ownGlobalRoles) => {
    const email = unusedEmail();
    const actor = actorIn(await storedTenant(stack), "TenantAdmin", ...ownGlobalRoles);
    const error = await stack.http.writeErr(handler, { email, role: "User", globalRoles }, actor);
    expect(error.httpStatus).toBe(403);
    expect(await invitationsOf(email)).toEqual([]);
    expect(sentMails).toHaveLength(0);
  });

  test.each([
    ["with the role grants it", { globalRoles }, globalRoles],
    ["without it grants none", {}, []],
  ])("an invitation from a SystemAdmin %s on accepting", async (_title, choice, granted) => {
    const email = unusedEmail();
    const actor = actorIn(await storedTenant(stack), "TenantAdmin", "SystemAdmin");
    await stack.http.writeOk(AuthHandlers.inviteCreate, { email, role: "User", ...choice }, actor);
    expect(await invitedGlobalRoles(email)).toEqual([granted]);
    await accept(email);
    expect(await globalRolesOf(email)).toEqual([granted]);
  });

  test("lost to a new invitation from a TenantAdmin is reported, not restored", async () => {
    const { first, root, plan } = launch();
    await bootstrap(plan);
    expect(await invitedGlobalRoles(root)).toEqual([globalRoles]);

    const invitation = { email: root, role: "User" };
    await stack.http.writeOk(AuthHandlers.inviteCreate, invitation, actorIn(first, "TenantAdmin"));
    expect(await invitedGlobalRoles(root)).toEqual([[]]);

    const { length } = sentMails;
    expect(outcomes(await bootstrap(plan))[root]).toBe("role-mismatch");
    await accept(root);
    expect(await globalRolesOf(root)).toEqual([[]]);
    expect(outcomes(await bootstrap(plan))[root]).toBe("role-mismatch");
    expect(sentMails).toHaveLength(length);
  });

  test("is gone from the invitation when the plan moves the address to the members", async () => {
    const { first, second, root, carol, plan } = launch();
    await bootstrap(plan);
    const staleToken = mailedToken(root);
    const { length } = sentMails;

    const invites = [
      { email: carol, role: "Editor" },
      { email: root, role: "TenantAdmin" },
    ];
    const tenants = [planned(first, { invites }), planned(second)];
    const rerun = await bootstrap({ ...plan, systemAdmins: [], tenants });

    expect(outcomes(rerun)[root]).toBe("resent");
    expect(sentMails).toHaveLength(length + 1);
    expect(await invitedGlobalRoles(root)).toEqual([[]]);
    expect((await acceptWith(staleToken)).status).not.toBe(200);
    await accept(root);
    expect(await globalRolesOf(root)).toEqual([[]]);
  });
});
