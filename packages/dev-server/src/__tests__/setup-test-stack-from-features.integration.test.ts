// setupTestStackFromFeatures and setupAppTestStack wire a test stack like production: bundled
// features, the job run logger, feature switches and tiers work without an app adding them.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createConfigFeature } from "@cosmicdrift/kumiko-bundled-features/config";
import { createJobsFeature, JobQueries } from "@cosmicdrift/kumiko-bundled-features/jobs";
import {
  createTierEngineFeature,
  type TierMap,
} from "@cosmicdrift/kumiko-bundled-features/tier-engine";
import {
  createEntity,
  createTextField,
  defineEntityCreateHandler,
  defineEntityDetailHandler,
  defineFeature,
  emitEvent,
  SYSTEM_TENANT_ID,
  tenantChannel,
} from "@cosmicdrift/kumiko-framework/engine";
import { createTestUser } from "@cosmicdrift/kumiko-framework/seeding";
import { colleagueOf, outcomeOf, userOfNewTenant } from "@cosmicdrift/kumiko-testing/helpers";
import { pushEntityProjectionTables, type TestStack } from "@cosmicdrift/kumiko-testing/stack";
import * as z from "zod";
import { setupTestStackFromFeatures } from "../setup-test-stack-from-features.ts";
import { type SetupAppTestStackOptions, seedTenant, setupAppTestStack } from "../testing.ts";
import { devServers } from "./dev-server-stage.ts";

const FAILURE_KEY = "app:errors.syncFailed";
const PROVIDER_MESSAGE = "provider 429: prompt with customer data rejected";
const BROKEN_CAMPAIGN = "broken";
const access = { roles: ["TenantAdmin"] };
const campaign = z.object({ campaignId: z.string() });

const noteEntity = createEntity({
  name: "note",
  table: "read_permalink_notes",
  fields: {
    title: createTextField({ required: true, personal: false, reason: "is_business_data" }),
  },
});

const appFeature = defineFeature("app", (r) => {
  r.entity(noteEntity);
  r.writeHandler(defineEntityCreateHandler("note", noteEntity, { access }));
  r.queryHandler(defineEntityDetailHandler("note", noteEntity, { access }));

  const syncRequested = r.defineEvent("sync-requested", campaign, { piiFields: "none" });
  r.writeHandler({
    name: "sync",
    schema: campaign,
    access,
    handler: async ({ payload }, ctx) => {
      await emitEvent(ctx, syncRequested, {
        aggregateId: crypto.randomUUID(),
        expectedVersion: 0,
        aggregateType: "sync-request",
        payload,
      });
      return { isSuccess: true as const, data: {} };
    },
  });
  r.job({
    name: "syncCampaign",
    trigger: { on: "sync-requested" },
    retries: 0,
    tenantVisibleRun: { subjectFields: ["campaignId"] },
    tenantVisibleFailure: { messageKey: FAILURE_KEY, subjectFields: ["campaignId"] },
    handler: async (payload) => {
      if (campaign.parse(payload).campaignId === BROKEN_CAMPAIGN) throw new Error(PROVIDER_MESSAGE);
    },
  });
});

const { stackOf } = devServers();

describe("setupTestStackFromFeatures", () => {
  const suite = devServers(afterAll);
  let stack: TestStack;
  beforeAll(async () => {
    stack = await suite.stackOf(
      setupTestStackFromFeatures([appFeature, createJobsFeature()], {
        includeBundled: true,
        presets: ["config"],
        jobs: { consumerLane: "worker" },
      }),
    );
    await pushEntityProjectionTables(stack, stack.registry);
  });

  test("mounts the bundled features and the config resolver of the preset", () => {
    expect([...stack.registry.features.keys()]).toEqual(
      expect.arrayContaining(["config", "user", "tenant", "auth-email-password", "app"]),
    );
    expect(stack.context).toHaveProperty("configResolver.get", expect.any(Function));
  });

  test("a finished job is completed for its tenant and announced to nobody else", async () => {
    const user = userOfNewTenant();
    const stranger = userOfNewTenant();
    const heard = { own: [] as unknown[], foreign: [] as unknown[] };
    stack.sseBroker.addClient(
      tenantChannel(user.tenantId),
      (event) => heard.own.push(event),
      () => {},
    );
    stack.sseBroker.addClient(
      tenantChannel(stranger.tenantId),
      (event) => heard.foreign.push(event),
      () => {},
    );
    await stack.http.writeOk("app:write:sync", { campaignId: "c1" }, user);
    await stack.drainJobs();

    expect(heard.foreign).toStrictEqual([]);
    const announcement = expect.objectContaining({
      type: "source.changed",
      data: expect.objectContaining({ aggregateType: "store_tenant_job_runs" }),
    });
    expect(heard.own).toContainEqual(announcement);
    expect(heard.own).not.toContainEqual(
      expect.objectContaining({
        data: expect.objectContaining({
          aggregateType: "store_tenant_job_runs",
          id: expect.anything(),
        }),
      }),
    );

    const runsOf = (subject?: object) =>
      stack.http.queryOk(JobQueries.tenantRuns, subject ? { subject } : {}, user);
    const completed = { status: "completed", finishedAt: expect.any(String) };
    expect(await runsOf()).toMatchObject({ rows: [completed] });
    expect(await runsOf({ campaignId: "c1" })).toMatchObject({ rows: [completed] });
  });

  test("a failed job is readable by its tenant only, without the provider's message", async () => {
    const user = userOfNewTenant();
    await stack.http.writeOk("app:write:sync", { campaignId: BROKEN_CAMPAIGN }, user);
    await expect(stack.drainJobs()).rejects.toThrow(/app:job:sync-campaign/);

    const own = await stack.http.queryOk(JobQueries.failures, {}, user);
    expect(own).toMatchObject({
      rows: [{ jobName: "app:job:sync-campaign", messageKey: FAILURE_KEY }],
    });
    expect(JSON.stringify(own)).not.toContain(PROVIDER_MESSAGE);
    expect(await stack.http.queryOk(JobQueries.failures, {}, userOfNewTenant())).toMatchObject({
      rows: [],
    });
  });

  test("a job stays queued while no worker consumes", async () => {
    const idle = await stackOf(
      setupTestStackFromFeatures([appFeature, createJobsFeature()], { jobs: {} }),
    );
    const user = userOfNewTenant();
    await idle.http.writeOk("app:write:sync", { campaignId: "c1" }, user);
    // The event consumer enqueues the job after the commit; no worker lane runs it.
    await idle.eventDispatcher?.runOnce();

    const subject = { campaignId: "c1" };
    expect(await idle.http.queryOk(JobQueries.tenantRuns, { subject }, user)).toMatchObject({
      rows: [{ status: "queued", queuedAt: expect.any(String), startedAt: null }],
    });
  });

  // A permalink opens the same detail query as the edit form, so that query must refuse.
  test("an entity permalink opens for its tenant's admins only", async () => {
    const owner = userOfNewTenant();
    const note = { title: "Q3 Forecast" };
    const { id } = await stack.http.writeOk<{ id: string }>("app:write:note:create", note, owner);
    const openAs = (user: typeof owner) => stack.http.query("app:query:note:detail", { id }, user);

    expect(await (await openAs(owner)).json()).toMatchObject({ data: { id, ...note } });
    expect(await outcomeOf(await openAs(colleagueOf(owner, ["TeamMember"])))).toBe(
      "403 access_denied",
    );
    expect(await (await openAs(userOfNewTenant())).json()).toMatchObject({ data: null });
  });
});

describe("setupAppTestStack", () => {
  const tierMap: TierMap<Record<string, never>> = {
    free: { features: [], caps: {} },
    pro: { features: ["pro-tool"], caps: {} },
  };
  const ping = {
    name: "ping",
    schema: z.object({}),
    access: { openToAll: { reason: "test probe" } },
    handler: async () => ({ pong: true }),
  };
  const proToolFeature = defineFeature("pro-tool", (r) => {
    r.toggleable({ default: false });
    r.queryHandler(ping);
  });
  const gadgetFeature = defineFeature("gadget", (r) => {
    r.systemScope();
    r.toggleable({ default: true });
    r.queryHandler(ping);
  });

  const tierStack = (
    tierOptions: { trial?: { tier: "pro"; durationHours: number } } = {},
    options?: SetupAppTestStackOptions,
  ) =>
    stackOf(
      setupAppTestStack(
        [
          createConfigFeature(),
          createTierEngineFeature({ tierMap, ...tierOptions }),
          proToolFeature,
        ],
        options,
      ),
    );
  const pingAs = async (stack: TestStack, feature: string, user = userOfNewTenant()) =>
    outcomeOf(await stack.http.query(`${feature}:query:ping`, {}, user));

  test("featureToggles: a feature switched off is unreachable", async () => {
    const stack = await stackOf(
      setupAppTestStack([createConfigFeature(), gadgetFeature], { featureToggles: true }),
    );
    expect(await pingAs(stack, "gadget")).toBe("200");
    await stack.http.writeOk(
      "feature-toggles:write:set",
      { featureName: "gadget", enabled: false },
      createTestUser({ tenantId: SYSTEM_TENANT_ID, roles: ["SystemAdmin"] }),
    );
    expect(await pingAs(stack, "gadget")).toBe("403 feature_disabled");
  });

  test("a tier feature is refused until the tenant gets the tier", async () => {
    const stack = await tierStack();
    expect(stack.registry.getFeature("feature-toggles")).toBeUndefined();
    const { admin } = await seedTenant(stack, { persist: true });
    expect(await pingAs(stack, "pro-tool", admin.session)).toBe("403 feature_disabled");

    await stack.http.writeOk(
      "tier-engine:write:tier-assignment:create",
      { tier: "pro" },
      colleagueOf(admin.session, ["SystemAdmin", "TenantAdmin"]),
    );
    expect(await pingAs(stack, "pro-tool", admin.session)).toBe("200");
  });

  test("the trial opens the trial tier for a fresh tenant", async () => {
    const stack = await tierStack({ trial: { tier: "pro", durationHours: 720 } });
    const { admin } = await seedTenant(stack, { persist: true });
    expect(await pingAs(stack, "pro-tool", admin.session)).toBe("200");
  });

  test("an own effectiveFeatures replaces the tier resolver", async () => {
    const stack = await tierStack({}, { effectiveFeatures: () => new Set(["pro-tool"]) });
    expect(await pingAs(stack, "pro-tool")).toBe("200");
  });
});
