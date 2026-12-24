import { describe, expect, test } from "bun:test";
import {
  getActiveSubProcessors,
  getPlannedSubProcessors,
  SELECTABLE_PROFILE_KEYS,
} from "@cosmicdrift/kumiko-framework/compliance";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import { access, createRegistry, type SessionUser } from "@cosmicdrift/kumiko-framework/engine";
import { eventsTable } from "@cosmicdrift/kumiko-framework/event-store";
import {
  colleagueOf,
  outcomeOf,
  rolesOf,
  setupTestStackForSuite,
  subjectKeysForEachTest,
  userOfNewTenant,
} from "@cosmicdrift/kumiko-testing/helpers";
import type { TestStack } from "@cosmicdrift/kumiko-testing/stack";
import { identityFeatures } from "../../__tests__/feature-bundles.ts";
import { buildAgentManifest } from "../../agent-tools/agent-manifest.ts";
import { TenantHandlers } from "../../tenant/web/constants.ts";
import { createComplianceProfilesFeature } from "../feature.ts";
import { tenantComplianceProfileTable } from "../schema/profile-selection.ts";
import { seedComplianceProfile } from "../seeding.ts";
import {
  COMPLIANCE_PROFILE_SCREEN_ID,
  ComplianceProfileHandlers,
  ComplianceProfileQueries,
} from "../web/constants.ts";

const SET_PROFILE = ComplianceProfileHandlers.setProfile;
const NEEDS_PROFILE = ComplianceProfileQueries.needsProfile;

type Profile = {
  readonly key: string;
  readonly region: string;
  readonly breach: { readonly authorityContact: string };
  readonly userRights: {
    readonly gracePeriod: { readonly days: number };
    readonly portabilityFormat: readonly string[];
  };
};

const profileOn = (stack: TestStack, user: SessionUser) =>
  stack.http.queryOk<{ profile: Profile; warning?: string }>(
    ComplianceProfileQueries.forTenant,
    {},
    user,
  );
const storedProfiles = (stack: TestStack, { tenantId }: Pick<SessionUser, "tenantId">) =>
  selectMany<{ id: string; profileKey: string; version: number }>(
    stack.db,
    tenantComplianceProfileTable,
    { tenantId },
  );

describe("compliance-profiles", () => {
  const stack = setupTestStackForSuite(() => ({ features: [createComplianceProfilesFeature()] }));
  const profileOf = (user: SessionUser) => profileOn(stack, user);

  test("list-profiles returns the selectable profiles, without minimal-no-region", async () => {
    const { profiles } = await stack.http.queryOk<{
      profiles: Array<{ key: string; region: string; languages: string[] }>;
    }>(ComplianceProfileQueries.listProfiles, {}, userOfNewTenant());
    expect(profiles.map((p) => p.key)).toEqual(["eu-dsgvo", "swiss-dsg", "de-hr-dsgvo-hgb"]);
    expect(profiles[1]).toMatchObject({ key: "swiss-dsg", region: "CH" });
    expect(profiles[1]?.languages).toContain("fr");
  });

  test("a tenant without a choice has minimal-no-region and a warning", async () => {
    const answer = await profileOf(userOfNewTenant(["Member"]));
    expect(answer.profile.key).toBe("minimal-no-region");
    expect(answer.warning).toBe("no-profile-selected");
  });

  test.each(["Admin", "TenantAdmin", "SystemAdmin"])("%s sets and switches it", async (role) => {
    const user = userOfNewTenant([role]);
    const reader = colleagueOf(user);
    const setTo = (profileKey: string) => stack.http.writeOk(SET_PROFILE, { profileKey }, user);

    expect(await setTo("eu-dsgvo")).toEqual({ profileKey: "eu-dsgvo", isNew: true });
    const chosen = await profileOf(reader);
    const berlin = { authorityContact: "BlnBDI Berlin" };
    expect(chosen.profile).toMatchObject({ key: "eu-dsgvo", region: "EU", breach: berlin });
    expect(chosen.warning).toBeUndefined();

    expect(await setTo("swiss-dsg")).toEqual({ profileKey: "swiss-dsg", isNew: false });
    const bern = { authorityContact: "EDÖB Bern" };
    expect((await profileOf(reader)).profile).toMatchObject({ key: "swiss-dsg", breach: bern });
  });

  test("every option of the picker screen is accepted by the handler it submits to", async () => {
    const screen = createComplianceProfilesFeature().screens[COMPLIANCE_PROFILE_SCREEN_ID];
    if (screen?.type !== "actionForm") throw new Error("expected actionForm screen");
    expect(screen.fields["profileKey"]).toMatchObject({ options: [...SELECTABLE_PROFILE_KEYS] });
    const handlerRoles = rolesOf(stack.registry.getWriteHandler(screen.handler)?.access);
    expect(handlerRoles).toEqual([...access.admin]);
    expect(rolesOf(screen.access)).toEqual([...access.admin]);

    const admin = userOfNewTenant();
    for (const profileKey of SELECTABLE_PROFILE_KEYS) {
      await stack.http.writeOk(screen.handler, { profileKey }, admin);
      expect((await profileOf(admin)).profile.key).toBe(profileKey);
    }
  });

  test("the agent manifest offers changing the profile as a high-risk tool", () => {
    const registry = createRegistry([createComplianceProfilesFeature()]);
    const manifest = buildAgentManifest(registry, { locale: "en", roles: ["TenantAdmin"] });
    expect(manifest.handlers.find((handler) => handler.qn === SET_PROFILE)?.risk).toBe("high");
  });

  const overrideOf = (override: unknown) => ({
    profileKey: "eu-dsgvo",
    override: JSON.stringify(override),
  });

  test("an override merges onto the chosen profile, also when set later, and can be dropped", async () => {
    const admin = userOfNewTenant();
    const rightsAfter = async (payload: object) => {
      await stack.http.writeOk(SET_PROFILE, payload, admin);
      return (await profileOf(admin)).profile.userRights;
    };
    const graceOf = (days: number) => overrideOf({ userRights: { gracePeriod: { days } } });
    const merged = (days: number) => ({ gracePeriod: { days }, portabilityFormat: ["json"] });

    expect(await rightsAfter(graceOf(60))).toMatchObject(merged(60));
    expect(await rightsAfter(graceOf(75))).toMatchObject(merged(75));
    expect(await rightsAfter({ profileKey: "eu-dsgvo" })).toMatchObject(merged(30));
  });

  test.each([
    ["minimal-no-region", { profileKey: "minimal-no-region" }, "profileKey"],
    ["an unknown profile", { profileKey: "not-a-declared-profile" }, "profileKey"],
    ["an override that is an array", overrideOf([{ foo: 1 }]), "(root)"],
    [
      "a typo at the top level",
      overrideOf({ userrights: { gracePeriod: { days: 60 } } }),
      "(root)",
    ],
    ["a typo below it", overrideOf({ userRights: { weeks: 3 } }), "userRights"],
    [
      "days and hours together",
      overrideOf({ userRights: { gracePeriod: { days: 30, hours: 24 } } }),
      "userRights.gracePeriod",
    ],
  ])("set-profile rejects %s and names the place", async (_case, payload, path) => {
    const admin = userOfNewTenant();
    const refused = await stack.http.writeErr(SET_PROFILE, payload, admin);
    expect(refused).toMatchObject({ code: "validation_error", httpStatus: 400 });
    expect(refused.details).toMatchObject({ fields: [{ path }] });
    expect(await storedProfiles(stack, admin)).toEqual([]);
  });

  test("set-profile rejects an override that is no JSON", async () => {
    const payload = { profileKey: "eu-dsgvo", override: "not-valid-json" };
    const refused = await stack.http.write(SET_PROFILE, payload, userOfNewTenant());
    expect(await outcomeOf(refused)).toBe("422 compliance_override_invalid_json");
  });

  test("a SystemAdmin sets the profile of another tenant and stays the recorded actor", async () => {
    const operator = userOfNewTenant(["SystemAdmin"]);
    const customer = userOfNewTenant();
    const { tenantId } = customer;
    const payload = { profileKey: "swiss-dsg", tenantIdOverride: tenantId };
    await stack.http.writeOk(SET_PROFILE, payload, operator);
    expect((await profileOf(customer)).profile).toMatchObject({ key: "swiss-dsg", region: "CH" });
    const events = await selectMany<{ createdBy: string }>(stack.db, eventsTable, { tenantId });
    expect(events.map((event) => event.createdBy)).toEqual([operator.id]);
  });

  test("set-profile is refused to members and to a TenantAdmin of another tenant", async () => {
    const statusFor = async (user: SessionUser, extra = {}) =>
      (await stack.http.write(SET_PROFILE, { profileKey: "eu-dsgvo", ...extra }, user)).status;
    const { tenantId } = userOfNewTenant();
    expect(await statusFor(userOfNewTenant(["Member"]))).toBe(403);
    expect(await statusFor(userOfNewTenant(["User"]))).toBe(403);
    expect(await statusFor(userOfNewTenant(), { tenantIdOverride: tenantId })).toBe(403);
  });

  test("sub-processors returns active and planned ones with the required fields", async () => {
    const result = await stack.http.queryOk<{
      active: Array<{ name: string; region: string; dpa: string; sccRequired?: boolean }>;
      planned: Array<{ name: string }>;
      total: number;
      generatedAt: string;
    }>(ComplianceProfileQueries.subProcessors, {}, userOfNewTenant(["Member"]));
    const activeNamed = (name: string) => result.active.find((entry) => entry.name.includes(name));

    expect(activeNamed("Hetzner")?.dpa).toMatch(/^https:\/\//);
    expect(activeNamed("Hetzner")?.region).toContain("Germany");
    expect(activeNamed("Stripe")?.sccRequired).toBe(true);
    const names = (entries: readonly { name: string }[]) => entries.map((entry) => entry.name);
    expect(names(result.active)).toEqual(names(getActiveSubProcessors()));
    expect(names(result.planned)).toEqual(names(getPlannedSubProcessors()));
    expect(result.total).toBe(result.active.length + result.planned.length);
    expect(result.generatedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });

  test("needs-profile asks an admin until a profile is chosen, and never a member", async () => {
    const admin = userOfNewTenant();
    expect(await stack.http.queryOk(NEEDS_PROFILE, {}, admin)).toMatchObject({
      needsSelection: true,
      currentProfile: null,
      reason: "no_profile_selected",
    });
    await stack.http.writeOk(SET_PROFILE, { profileKey: "eu-dsgvo" }, admin);
    expect(await stack.http.queryOk(NEEDS_PROFILE, {}, admin)).toMatchObject({
      needsSelection: false,
      currentProfile: "eu-dsgvo",
    });
    const member = colleagueOf(admin, ["Member"]);
    expect((await stack.http.query(NEEDS_PROFILE, {}, member)).status).toBe(403);
  });

  describe("seedComplianceProfile", () => {
    const seed = (
      { tenantId }: SessionUser,
      options: Omit<Parameters<typeof seedComplianceProfile>[1], "tenantId">,
    ) => seedComplianceProfile(stack.db, { tenantId, ...options });

    test('a second call changes nothing unless ifExists is "update"', async () => {
      const admin = userOfNewTenant();
      await seed(admin, { profileKey: "eu-dsgvo" });
      expect((await profileOf(admin)).profile.key).toBe("eu-dsgvo");
      await seed(admin, { profileKey: "swiss-dsg", ifExists: "update" });
      expect((await profileOf(admin)).profile.key).toBe("swiss-dsg");
      await seed(admin, { profileKey: "de-hr-dsgvo-hgb" });

      const rows = await storedProfiles(stack, admin);
      expect(rows).toMatchObject([{ profileKey: "swiss-dsg", version: 2 }]);
      const ofRow = { aggregateId: rows[0]?.id };
      expect(await selectMany(stack.db, eventsTable, ofRow)).toHaveLength(2);
    });

    test("accepts minimal-no-region, which set-profile rejects", async () => {
      const admin = userOfNewTenant();
      await seed(admin, { profileKey: "minimal-no-region" });
      expect(await storedProfiles(stack, admin)).toHaveLength(1);
      expect((await profileOf(admin)).profile.key).toBe("minimal-no-region");
    });

    test("stores an override that is merged on reading", async () => {
      const admin = userOfNewTenant();
      const override = { userRights: { gracePeriod: { days: 90 } } };
      await seed(admin, { profileKey: "eu-dsgvo", override });
      const { userRights } = (await profileOf(admin)).profile;
      expect(userRights.gracePeriod).toEqual({ days: 90 });
      expect(userRights.portabilityFormat).toEqual(["json"]);
    });
  });
});

describe("compliance-profiles with a default profile and a picker for SystemAdmin only", () => {
  subjectKeysForEachTest();
  const stack = setupTestStackForSuite(() => ({
    features: [
      ...identityFeatures(),
      createComplianceProfilesFeature({ defaultProfile: "swiss-dsg", access: access.systemAdmin }),
    ],
  }));
  const needsProfile = (user: SessionUser) => stack.http.queryOk(NEEDS_PROFILE, {}, user);

  // The banner must not point someone at a screen they cannot open.
  test("needs-profile asks only a user whose roles open the picker", async () => {
    const admin = userOfNewTenant();
    expect(await needsProfile(admin)).toMatchObject({
      needsSelection: false,
      currentProfile: null,
      reason: "picker_not_accessible_for_role",
    });
    expect(await needsProfile(colleagueOf(admin, ["TenantAdmin", "SystemAdmin"]))).toMatchObject({
      needsSelection: true,
      reason: "no_profile_selected",
    });
  });

  test("the option does not open needs-profile itself to a SystemAdmin", async () => {
    const operator = userOfNewTenant(["SystemAdmin"]);
    expect((await stack.http.query(NEEDS_PROFILE, {}, operator)).status).toBe(403);
  });

  test("a new tenant starts with the default, keeps it on update and can change it", async () => {
    const operator = userOfNewTenant(["SystemAdmin"]);
    const tenant = { key: "zephyr", name: "Zephyr Logistics" };
    const { id } = await stack.http.writeOk<{ id: string }>(
      TenantHandlers.create,
      tenant,
      operator,
    );
    const admin = { ...userOfNewTenant(), tenantId: id };
    const created = await profileOn(stack, admin);
    expect(created.profile.key).toBe("swiss-dsg");
    expect(created.warning).toBeUndefined();

    const rename = { id, changes: { name: "Borealis Freight" }, version: 1 };
    await stack.http.writeOk(TenantHandlers.update, rename, operator);
    expect(await storedProfiles(stack, admin)).toMatchObject([{ profileKey: "swiss-dsg" }]);
    expect((await profileOn(stack, admin)).profile.key).toBe("swiss-dsg");

    const ownOperator = colleagueOf(admin, ["SystemAdmin"]);
    await stack.http.writeOk(SET_PROFILE, { profileKey: "eu-dsgvo" }, ownOperator);
    expect((await profileOn(stack, admin)).profile.key).toBe("eu-dsgvo");
    const answer = await needsProfile(admin);
    expect(answer).toMatchObject({ needsSelection: false, currentProfile: "eu-dsgvo" });
    expect(answer).not.toHaveProperty("reason");
  });
});
