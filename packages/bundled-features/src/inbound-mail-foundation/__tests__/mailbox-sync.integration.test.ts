// What one poll does with the mailboxes of all tenants: what it hands the provider plugins, that a
// mailbox whose server never answers holds up no other one, and whose mailboxes it no longer reads.

import { beforeEach, describe, expect, test } from "bun:test";
import { SYSTEM_USER_ID } from "@cosmicdrift/kumiko-framework/engine";
import type { MetricsHandle } from "@cosmicdrift/kumiko-framework/observability";
import { colleagueOf, userOfNewTenant, waitFor } from "@cosmicdrift/kumiko-testing/helpers";
import { hangFetchesOf, lastFetchSignalOf } from "../../inbound-provider-inmemory/index.ts";
import { seedTenantMembership } from "../../tenant/seeding.ts";
import type { InboundMailContext } from "../index.ts";
import {
  isIngest,
  mailAdmin,
  mailbox,
  mailProviderFeature,
  mailStackForSuite,
  rawMsg,
  syncedMailbox,
} from "./mail-stage.ts";

type ProbedFetch = {
  readonly ctx: InboundMailContext;
  readonly unknownIds: readonly string[] | undefined;
};
const listings = new Map<string, readonly string[]>();
const lastFetches = new Map<string, ProbedFetch>();

// Ids with this prefix only exercise the lookup; ingesting tens of thousands is not the point.
const LISTING_ONLY_PREFIX = "bulk-";

const probeProvider = mailProviderFeature("probe", {
  fetch: async (ctx, { id }, _cursor, { filterUnknownMessageIds }) => {
    const unknown = await filterUnknownMessageIds?.(listings.get(id) ?? []);
    const unknownIds = unknown && [...unknown];
    lastFetches.set(id, { ctx, unknownIds });
    const fresh = (unknownIds ?? []).filter((known) => !known.startsWith(LISTING_ONLY_PREFIX));
    return {
      messages: fresh.map((providerMessageId) => rawMsg({ providerMessageId })),
      nextCursor: { offset: 0 },
      hasMore: false,
    };
  },
});

const mail = mailStackForSuite({ features: [probeProvider] });

beforeEach(() => listings.clear());

const connectProbe = () => mail.connect(mailAdmin(), { provider: "probe" });

describe("what a provider plugin gets on fetch", () => {
  const contextOfPoll = async (extra: Partial<InboundMailContext>) => {
    const accountId = await connectProbe();
    const providerCtx = { registry: mail.stack.registry, ...extra };
    await mail.supervisor({ providerCtx }).pollOnce();
    return lastFetches.get(accountId)?.ctx;
  };

  test("the metrics and the audit identity the app set, else the system user", async () => {
    const metricsFor = (): MetricsHandle => ({ inc() {}, observe() {}, set() {} });
    expect((await contextOfPoll({ metricsFor }))?.metricsFor).toBe(metricsFor);
    expect((await contextOfPoll({}))?.auditUserId).toBe(SYSTEM_USER_ID);
    const auditUserId = "custom-worker";
    expect((await contextOfPoll({ auditUserId }))?.auditUserId).toBe(auditUserId);
  });

  test("a filter for the ids this very mailbox has not ingested yet", async () => {
    const supervisor = mail.supervisor();
    const unknownOf = async (accountId: string, listing: readonly string[]) => {
      listings.set(accountId, listing);
      await supervisor.pollOnce();
      return lastFetches.get(accountId)?.unknownIds;
    };
    const accountId = await connectProbe();
    expect(await unknownOf(accountId, [])).toEqual([]);
    expect(await unknownOf(accountId, ["one", "two"])).toEqual(["one", "two"]);
    expect(await unknownOf(accountId, ["one", "two", "three"])).toEqual(["three"]);

    const ofOtherTenant = await connectProbe();
    expect(await unknownOf(ofOtherTenant, ["one"])).toEqual(["one"]);
    expect(await unknownOf(accountId, ["one"])).toEqual([]);

    // More ids than Postgres takes bind parameters in one statement.
    const bulk = Array.from({ length: 70_000 }, (_, index) => `${LISTING_ONLY_PREFIX}${index}`);
    expect(await unknownOf(accountId, ["one", ...bulk])).toEqual(bulk);
  });
});

describe("a mailbox whose server never answers", () => {
  const hangingBesideHealthy = async () => {
    const hungId = await mail.connect(mailAdmin());
    const healthyId = await mail.connect(mailAdmin());
    await mail.seed(hungId, "hung-1", { text: "a" });
    await mail.seed(healthyId, "healthy-1", { text: "b" });
    return { hungId, healthyId, hang: hangFetchesOf(hungId) };
  };

  test("holds up neither the other mailboxes nor the next tick", async () => {
    const { hungId, healthyId, hang } = await hangingBesideHealthy();
    const supervisor = mail.supervisor();
    const firstTick = supervisor.pollOnce();
    try {
      await waitFor(async () => {
        expect(await mail.mailboxOf(healthyId)).toEqual(syncedMailbox("healthy-1"));
        expect(lastFetchSignalOf(hungId)?.aborted).toBe(false);
      });
      // Joining the running sync would never return; skipping it lets the second tick finish.
      await supervisor.pollOnce();
      expect(await mail.mailboxOf(hungId)).toEqual(mailbox());
    } finally {
      hang.release();
      await firstTick;
    }
  });

  test("is abandoned at the deadline, keeps its cursor and is polled again", async () => {
    const { hungId, healthyId, hang } = await hangingBesideHealthy();
    const supervisor = mail.supervisor({ accountPollDeadlineMs: 150 });
    // A skipped tick would leave the previous, already aborted signal in place.
    const signals = new Set<AbortSignal | undefined>();
    for (let tick = 0; tick < 3; tick++) {
      await supervisor.pollOnce();
      signals.add(lastFetchSignalOf(hungId));
    }
    expect([...signals].map((signal) => signal?.aborted)).toStrictEqual([true, true, true]);
    expect(await mail.mailboxOf(healthyId)).toEqual(syncedMailbox("healthy-1"));
    const abandoned = mailbox({ status: "degraded", lastError: "connection_failed" });
    expect(await mail.mailboxOf(hungId)).toEqual(abandoned);

    // The abandoned fetches finish now. A whole sync that starts after them gives a wrong write
    // of their late result the time to land.
    hang.release();
    await mail.seed(healthyId, "healthy-2", { text: "c" });
    await mail.supervisor().syncAccountNow(healthyId);
    expect(await mail.mailboxOf(healthyId)).toEqual(syncedMailbox("healthy-1", "healthy-2"));
    expect(await mail.mailboxOf(hungId)).toEqual(abandoned);

    // With the default deadline: a slow machine must not run into the short one above.
    await mail.supervisor().pollOnce();
    expect(await mail.mailboxOf(hungId)).toEqual(syncedMailbox("hung-1"));
  });

  test("ingests no further mail of a batch once the deadline has passed", async () => {
    const accountId = await mail.connect(mailAdmin());
    const otherId = await mail.connect(mailAdmin());
    for (const id of ["late-1", "late-2", "late-3"]) await mail.seed(accountId, id, { text: id });
    const abandoned = Promise.withResolvers<void>();
    const firstIngest = Promise.withResolvers<void>();
    let ingests = 0;
    const supervisor = mail.supervisor({
      accountPollDeadlineMs: 100,
      wrapWrite: (write) => async (args) => {
        if (!isIngest(args)) return write(args);
        ingests += 1;
        await abandoned.promise;
        const written = await write(args);
        firstIngest.resolve();
        return written;
      },
    });
    // The poll returns at the deadline, while the first ingest is still held up.
    await supervisor.pollOnce();
    abandoned.resolve();
    await firstIngest.promise;
    await mail.seed(otherId, "other-1", { text: "b" });
    await mail.supervisor().syncAccountNow(otherId);
    expect(await mail.mailboxOf(otherId)).toEqual(syncedMailbox("other-1"));
    expect(ingests).toBe(1);
  });
});

test("a personal mailbox is read only while its owner is a member of its tenant", async () => {
  const admin = mailAdmin();
  const member = colleagueOf(admin, ["User"]);
  const removed = colleagueOf(admin, ["User"]);
  const memberElsewhere = userOfNewTenant(["User"]);
  for (const { id, tenantId, roles } of [member, memberElsewhere]) {
    await seedTenantMembership(mail.stack.db, { userId: id, tenantId, roles });
  }
  const connectOwned = async (address: string, ownerUserIdOverride: string | null) => {
    const accountId = await mail.connect(admin, { address, scope: "user", ownerUserIdOverride });
    await mail.seed(accountId, "mail");
    return accountId;
  };
  const accounts = {
    ofMember: await connectOwned("member@tenant.example", member.id),
    shared: await connectOwned("shared@tenant.example", null),
    ofRemoved: await connectOwned("removed@tenant.example", removed.id),
    ofMemberElsewhere: await connectOwned("elsewhere@tenant.example", memberElsewhere.id),
  };
  const lines: string[] = [];
  await mail.supervisor({ log: (line) => lines.push(line) }).pollOnce();

  expect(await mail.mailboxOf(accounts.ofMember)).toEqual(syncedMailbox("mail"));
  expect(await mail.mailboxOf(accounts.shared)).toEqual(syncedMailbox("mail"));
  for (const accountId of [accounts.ofRemoved, accounts.ofMemberElsewhere]) {
    expect(await mail.mailboxOf(accountId)).toEqual(mailbox());
    expect(lines.filter((line) => line.includes(accountId)).join()).toContain("member");
  }
});
