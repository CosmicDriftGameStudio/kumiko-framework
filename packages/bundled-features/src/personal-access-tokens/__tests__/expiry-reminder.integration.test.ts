import { beforeEach, describe, expect, test } from "bun:test";
import { fetchOne, updateMany } from "@cosmicdrift/kumiko-framework/db";
import {
  defineFeature,
  type SessionUser,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import { createManualClock, runJob } from "@cosmicdrift/kumiko-testing/helpers";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import {
  authMailRendererFeatures,
  seedAuthMailTemplates,
} from "../../auth-email-password/__tests__/auth-mail-stack.ts";
import { createChannelEmailFeature } from "../../channel-email/feature.ts";
import { createInMemoryTransport } from "../../channel-email/types.ts";
import { createDeliveryFeature, createDeliveryTestContext } from "../../delivery/index.ts";
import { deleteMembershipViaEventStore } from "../../tenant/testing.ts";
import { userTable } from "../../user/index.ts";
import { apiTokenTable } from "../schema/api-token.ts";
import { PatSystemApi } from "../system-api.ts";
import { PAT_FEATURE, PatQueries, PatSystemHandlers } from "../web/constants.ts";
import type { PatCreateFormData } from "../web/create-form-data.ts";
import { tokenStackForSuite } from "./token-stage.ts";

const JOB = "personal-access-tokens:job:remind-expiring-tokens";
const NOW = Temporal.Instant.from("2030-01-15T10:00:00Z");
const days = (count: number) => ({ hours: count * 24 });

type Stage = ReturnType<typeof tokenStackForSuite>;
type TokenTimes = { readonly expiresInDays: number; readonly lifetimeDays?: number };

/** A token made by the real create handler, then dated relative to NOW. */
async function datedToken(
  stage: Stage,
  clock: ReturnType<typeof createManualClock>,
  owner: SessionUser,
  { expiresInDays, lifetimeDays = 90 }: TokenTimes,
): Promise<string> {
  // Creating a token wants a sign-in from the last five real minutes.
  clock.set(Temporal.Now.instant());
  const { id } = await stage.mint(owner, { name: "deploy script" });
  const expiresAt = NOW.add(days(expiresInDays));
  const createdAt = expiresAt.subtract(days(lifetimeDays));
  await updateMany(stage.stack.db, apiTokenTable, { createdAt, expiresAt }, { id });
  clock.set(NOW);
  return id;
}

const sentColumn = async (stage: Stage, id: string) =>
  (
    await fetchOne<{ expiryReminderSentAt: Temporal.Instant | null }>(
      stage.stack.db,
      apiTokenTable,
      { id },
    )
  )?.expiryReminderSentAt?.toString() ?? null;

async function ownerInNewTenant(stage: Stage) {
  const tenantId = await stage.newTenant();
  return stage.member({ tenants: [tenantId] });
}

describe("token expiry reminder", () => {
  const clock = createManualClock(NOW);
  const transport = createInMemoryTransport();
  const issueProbe = defineFeature("pat-issue-probe", (r) => {
    r.httpRoute({
      method: "POST",
      path: "/pat-issue",
      anonymous: true,
      systemDispatch: {
        reason: "Test token endpoint that mints MCP tokens without a user session",
        allow: [PatSystemHandlers.issue],
      },
      handler: async (c, deps) => {
        const { userId, tenantId } = await c.req.json();
        const payload = { userId, scopes: ["tokens:read"], ttlSeconds: 3600, label: "Claude" };
        return c.json(
          await deps.dispatch.write(PatSystemApi.issue.qualifiedName, payload, {
            as: "system",
            tenantId,
          }),
        );
      },
    });
  });
  const tierWithoutTokens = new Set<TenantId>();
  const stage: Stage = tokenStackForSuite({
    tokens: { kinds: ["api", "mcp"] },
    features: () => [
      ...authMailRendererFeatures(),
      createDeliveryFeature(),
      createChannelEmailFeature({
        transport,
        resolveEmail: async (id) =>
          (await fetchOne<{ email: string }>(stage.stack.db, userTable, { id }))?.email ?? null,
      }),
      issueProbe,
    ],
    context: (deps) => ({
      ...createDeliveryTestContext(deps),
      clock,
      // The server entrypoint hands the tier resolver to jobs; the test stack only to handlers.
      effectiveFeatures: (tenantId: TenantId) =>
        new Set(tierWithoutTokens.has(tenantId) ? [] : [PAT_FEATURE]),
    }),
    jobs: { consumerLane: "worker" },
  });

  beforeEach(async () => {
    await seedAuthMailTemplates(stage.stack);
    clock.set(NOW);
  });

  const mailsTo = (user: { readonly email: string }) =>
    transport.sent.filter((mail) => mail.to === user.email);
  const runAt = async (instant: Temporal.Instant) => {
    clock.set(instant);
    await runJob(stage.stack, JOB);
  };

  test("one mail 14 days before, also for a token without the column value, never a second", async () => {
    const owner = await ownerInNewTenant(stage);
    const id = await datedToken(stage, clock, owner, { expiresInDays: 15 });
    expect(await sentColumn(stage, id)).toBeNull();

    await runAt(NOW);
    expect(mailsTo(owner)).toHaveLength(0);

    await runAt(NOW.add(days(1)));
    await runAt(NOW.add(days(2)));
    expect(mailsTo(owner)).toHaveLength(1);
    const [mail] = mailsTo(owner);
    expect(mail?.subject).toBe("Your token “deploy script” expires on January 30, 2030");
    expect(mail?.html).toContain("Create a new token beforehand");
    expect(mail?.html).toContain("My tokens");
    expect(await sentColumn(stage, id)).toBe(NOW.add(days(1)).toString());
  });

  test("a failed send stays open and the next day's run delivers it", async () => {
    const owner = await ownerInNewTenant(stage);
    const id = await datedToken(stage, clock, owner, { expiresInDays: 10 });

    transport.failNext = { message: "mail server down" };
    await runAt(NOW);
    expect(mailsTo(owner)).toHaveLength(0);
    expect(await sentColumn(stage, id)).toBeNull();

    await runAt(NOW.add(days(1)));
    expect(mailsTo(owner)).toHaveLength(1);
  });

  test("no mail for a token that is short-lived, expired, revoked, orphaned or locked by the tier", async () => {
    const [shortLived, expired, revoked, leaver, tierOff] = await Promise.all(
      Array.from({ length: 5 }, () => ownerInNewTenant(stage)),
    );
    if (!shortLived || !expired || !revoked || !leaver || !tierOff) throw new Error("no owners");
    await datedToken(stage, clock, shortLived, { expiresInDays: 13, lifetimeDays: 14 });
    await datedToken(stage, clock, expired, { expiresInDays: -1 });
    const revokedId = await datedToken(stage, clock, revoked, { expiresInDays: 10 });
    await updateMany(stage.stack.db, apiTokenTable, { revokedAt: NOW }, { id: revokedId });
    await datedToken(stage, clock, leaver, { expiresInDays: 10 });
    await deleteMembershipViaEventStore(stage.stack.db, {
      userId: leaver.id,
      tenantId: leaver.tenantId,
    });
    await datedToken(stage, clock, tierOff, { expiresInDays: 10 });
    tierWithoutTokens.add(tierOff.tenantId);

    await runAt(NOW);

    const mailed = Object.entries({ shortLived, expired, revoked, leaver, tierOff })
      .filter(([, owner]) => mailsTo(owner).length > 0)
      .map(([reason]) => reason);
    expect(mailed).toEqual([]);
  });

  test("a token issued by the system renews itself and gets no mail", async () => {
    const owner = await ownerInNewTenant(stage);
    const response = await stage.stack.http.raw("POST", "/pat-issue", {
      userId: owner.id,
      tenantId: owner.tenantId,
    });
    const answer: { data: { tokenId: string } } = await response.json();

    expect(await sentColumn(stage, answer.data.tokenId)).not.toBeNull();
    await runAt(NOW);
    expect(mailsTo(owner)).toHaveLength(0);
  });

  test("the create form names the reminder", async () => {
    const owner = await ownerInNewTenant(stage);
    const form = await stage.stack.http.queryOk<PatCreateFormData>(
      PatQueries.createForm,
      {},
      owner,
    );
    expect(form.reminderDaysBefore).toBe(14);
  });
});

describe("token expiry reminder without the delivery feature", () => {
  const clock = createManualClock(NOW);
  const stage = tokenStackForSuite({
    context: () => ({ clock }),
    jobs: { consumerLane: "worker" },
  });

  test("the job leaves the token open and the create form promises nothing", async () => {
    const owner = await ownerInNewTenant(stage);
    const id = await datedToken(stage, clock, owner, { expiresInDays: 10 });

    await runJob(stage.stack, JOB);

    expect(await sentColumn(stage, id)).toBeNull();
    const form = await stage.stack.http.queryOk<PatCreateFormData>(
      PatQueries.createForm,
      {},
      owner,
    );
    expect(form.reminderDaysBefore).toBeUndefined();
  });
});
