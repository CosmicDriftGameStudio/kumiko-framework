// The log of token calls: what admins read in it, the warning on abuse up to the inbox, and the
// daily row budget counted from it.
import { beforeAll, describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { createTenantDb, selectMany, updateMany } from "@cosmicdrift/kumiko-framework/db";
import {
  createSystemUser,
  type SessionUser,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import { TestUsers } from "@cosmicdrift/kumiko-framework/seeding";
import { getTemporal } from "@cosmicdrift/kumiko-framework/time";
import { localeDe } from "@cosmicdrift/kumiko-locale-de";
import { colleagueOf, runJob, userOfNewTenant } from "@cosmicdrift/kumiko-testing/helpers";
import type { InAppInboxResult } from "@cosmicdrift/kumiko-types/in-app-notification-types";
import { maxRowsOfToolCall } from "../../agent-tools/index.ts";
import { accessLogTable, appendAccessLogRow } from "../../audit/access-log.ts";
import { createTokenAudit, notifyAdminsOfTokenAbuse, type TokenAudit } from "../../audit/index.ts";
import { AuditQueries, MCP_ROW_BUDGET_PER_DAY_KEY } from "../../audit/web/constants.ts";
import { createChannelInAppFeature } from "../../channel-in-app/feature.ts";
import { createConfigResolver } from "../../config/resolver.ts";
import { createDeliveryFeature } from "../../delivery/feature.ts";
import { createDeliveryTestContext } from "../../delivery/testing.ts";
import { TenantQueries } from "../../tenant/web/constants.ts";
import { updateUserViaEventStore } from "../../user/testing.ts";
import { tokenStackForSuite } from "./token-stage.ts";

const { stack, member, mint, newTenant, turnTokensOff } = tokenStackForSuite({
  tokens: { kinds: ["api", "mcp"] },
  features: () => [createDeliveryFeature(), createChannelInAppFeature(), localeDe()],
  context: (deps, configAccessorFactory) =>
    createDeliveryTestContext(deps, {
      idempotencyRedis: deps.redis,
      tenantUserIdsQuery: TenantQueries.resolveUserIds,
      tenantConfigFor: (tenantId) =>
        configAccessorFactory({
          user: { id: createSystemUser(tenantId).id, tenantId },
          db: createTenantDb({ db: deps.db, tenantId }),
        }),
    }),
  jobs: { consumerLane: "worker" },
});

const auditDeps = () => ({
  db: stack.unscopedDb,
  redis: stack.redis.redis,
  meter: stack.observability.meter,
});
let audit: TokenAudit;
beforeAll(() => {
  audit = createTokenAudit(auditDeps());
});

type LoggedCall = Parameters<TokenAudit["recordTokenAccess"]>[0];
const logCall = (call: Pick<LoggedCall, "tenantId" | "tokenId"> & Partial<LoggedCall>) =>
  audit.recordTokenAccess({
    userId: "u",
    action: "list_things",
    argKeys: [],
    rowCount: 1,
    durationMs: 1,
    outcome: "ok",
    ...call,
  });

type Refusal = Parameters<TokenAudit["recordTokenRejection"]>[0];
async function refuse(times: number, refusal: Omit<Refusal, "reason"> & Partial<Refusal>) {
  for (let i = 0; i < times; i++) {
    await audit.recordTokenRejection({ userId: "u", reason: "scope", ...refusal });
  }
}

type AccessPage = {
  readonly rows: readonly {
    readonly id: string;
    readonly token: string;
    readonly tokenId: string;
    readonly reason: string | null;
    readonly refusals: number | null;
    readonly rowCount: number | null;
  }[];
  readonly nextCursor: string | null;
};
const accessLog = (viewer: SessionUser, payload: object = {}) =>
  stack.http.queryOk<AccessPage>(AuditQueries.tokenAccess, payload, viewer);

describe("the token access log", () => {
  test("pages by cursor, none twice, none lost, null at the end", async () => {
    const viewer = userOfNewTenant();
    const tokenId = randomUUID();
    for (let i = 0; i < 5; i++) await logCall({ tenantId: viewer.tenantId, tokenId });
    const first = await accessLog(viewer, { tokenId, limit: 2 });
    const second = await accessLog(viewer, { tokenId, limit: 2, cursor: first.nextCursor });
    const third = await accessLog(viewer, { tokenId, limit: 2, cursor: second.nextCursor });
    const pages = [first, second, third];
    expect(pages.map(({ rows }) => rows.length)).toEqual([2, 2, 1]);
    expect(third.nextCursor).toBeNull();
    expect(new Set(pages.flatMap(({ rows }) => rows.map(({ id }) => id))).size).toBe(5);
  });

  test("the reason filter keeps only refusals for the chosen reasons", async () => {
    const viewer = userOfNewTenant();
    const refusal = { tenantId: viewer.tenantId, tokenId: randomUUID() };
    await refuse(1, { ...refusal, reason: "scope" });
    await refuse(1, { ...refusal, reason: "revoked" });
    const filters = [{ field: "reason", op: "in", value: ["revoked"] }];
    const { rows } = await accessLog(viewer, { tokenId: refusal.tokenId, filters });
    expect(rows.map(({ reason }) => reason)).toEqual(["revoked"]);
  });

  test("rows carry the token name, and the search finds it in any case", async () => {
    const owner = await member();
    const viewer = colleagueOf(owner);
    const wanted = await mint(owner, { name: "Quokka sync" });
    const other = await mint(owner, { name: "Other tool" });
    for (const { id } of [wanted, other]) await logCall({ ...owner, tokenId: id });

    const { rows } = await accessLog(viewer);
    expect(rows.find(({ tokenId }) => tokenId === wanted.id)?.token).toContain("Quokka sync (");
    const found = async (search: string) =>
      (await accessLog(viewer, { search })).rows.map(({ tokenId }) => tokenId);
    expect(await found("quokka")).toEqual([wanted.id]);
    expect(await found("quokka SYNC")).toEqual([wanted.id]);
    expect(await found("no-such-token-name")).toEqual([]);
  });

  test("with the token feature off it still answers, labelling by token id", async () => {
    const viewer = userOfNewTenant();
    const tokenId = `tok-off-${randomUUID()}`;
    await logCall({ tenantId: viewer.tenantId, tokenId });
    turnTokensOff(viewer.tenantId);
    expect((await accessLog(viewer)).rows).toMatchObject([{ tokenId, token: tokenId }]);
  });
});

describe("refusals", () => {
  test("are logged once per minute, add up, and are cleared by retention", async () => {
    // Stored, because the retention job runs per stored tenant.
    const tenantId = await newTenant();
    const subjectId = randomUUID();
    await refuse(100, { tenantId, tokenId: subjectId });
    const where = { tenantId, subjectType: "api-token", subjectId };
    const rows = await selectMany<{ action: string; details: Record<string, unknown> }>(
      stack.db,
      accessLogTable,
      where,
    );
    // The first, plus the one that trips the alert; together they stand for the 21 counted so far.
    const rejected = { action: "rejected", details: { outcome: "rejected", reason: "scope" } };
    expect(rows).toMatchObject([rejected, rejected]);
    expect(rows.reduce((sum, { details }) => sum + Number(details["repeats"]), 0)).toBe(21);

    const occurredAt = getTemporal()
      .Now.instant()
      .subtract({ hours: 100 * 24 });
    await updateMany(stack.db, accessLogTable, { occurredAt }, { subjectId });
    await runJob(stack, "audit:job:access-log-retention");
    expect(await selectMany(stack.db, accessLogTable, { subjectId })).toHaveLength(0);
  });

  test("the hourly counter always has a TTL and later refusals do not stretch it", async () => {
    const refusal = { tenantId: userOfNewTenant().tenantId, tokenId: randomUUID() };
    const { redis } = stack.redis;
    const counterKey = `kumiko:token-audit:hour:${refusal.tenantId}:${refusal.tokenId}`;
    await refuse(1, refusal);
    const first = await redis.ttl(counterKey);
    expect(first).toBeGreaterThan(0);
    expect(first).toBeLessThanOrEqual(3600);
    await redis.expire(counterKey, 100);
    await refuse(1, refusal);
    const second = await redis.ttl(counterKey);
    expect(second).toBeGreaterThan(0);
    expect(second).toBeLessThanOrEqual(100);
  });
});

describe("the check for abuse", () => {
  type SentAlert = { readonly key: string | undefined; readonly unknown: unknown };

  /** One run of the job body with a recorder for delivery; `unreadable` fails the token lookup. */
  async function checkTenant(
    tenantId: TenantId,
    {
      minutesLater = 0,
      unreadable = "",
      at = undefined as Temporal.Instant | undefined,
      notifyFails = false,
      deliveryFails = false,
    } = {},
  ) {
    const sent: SentAlert[] = [];
    const ctx = {
      notify: async (
        _type: string,
        { idempotencyKey, data }: { idempotencyKey?: string; data?: { unknown?: unknown } },
      ) => {
        if (notifyFails) throw new Error("delivery is down");
        sent.push({ key: idempotencyKey, unknown: data?.unknown });
        const status = deliveryFails ? "failed" : "sent";
        return { kind: "dispatched", deliveries: [{ channel: "inApp", status }] };
      },
      systemUser: { ...TestUsers.systemAdmin, tenantId },
      tz: { now: () => at ?? getTemporal().Now.instant().add({ minutes: minutesLater }) },
      db: stack.db,
      dispatch: {
        query: async (_type: string, { id }: { id?: string }) => {
          if (id === unreadable) throw new Error("feature personal-access-tokens is off");
          return { rows: [{ id, name: "Test token", prefix: "kmcp_test", ownerName: "Owner" }] };
        },
      },
    };
    const alerts = await notifyAdminsOfTokenAbuse(ctx as never);
    expect(sent).toHaveLength(alerts);
    return sent;
  }

  test("100 refusals in one minute are one warning, the next run does not send it again", async () => {
    const { tenantId } = userOfNewTenant();
    const tokenId = randomUUID();
    await refuse(100, { tenantId, tokenId, reason: "rate_limit" });
    const [alert, ...more] = await checkTenant(tenantId);
    expect(more).toEqual([]);
    expect(alert?.key).toContain(tokenId);
    expect(alert?.unknown).toBe(false);
    expect(await checkTenant(tenantId)).toEqual([]);
  });

  test("a token whose facts cannot be read still gets its warning, the others too", async () => {
    const { tenantId } = userOfNewTenant();
    const [unreadable, readable] = [randomUUID(), randomUUID()];
    for (const tokenId of [unreadable, readable]) await refuse(25, { tenantId, tokenId });
    const sent = await checkTenant(tenantId, { unreadable });
    expect(sent).toHaveLength(2);
    expect(sent.find(({ key }) => key?.includes(unreadable))?.unknown).toBe(true);
    expect(sent.find(({ key }) => key?.includes(readable))?.unknown).toBe(false);
  });

  test("one incident hour gets one message, however often the window sees its marker", async () => {
    const { tenantId } = userOfNewTenant();
    await refuse(25, { tenantId, tokenId: randomUUID() });
    expect(await checkTenant(tenantId)).toHaveLength(1);
    for (const minutesLater of [61, 20 * 60, 47 * 60]) {
      expect(await checkTenant(tenantId, { minutesLater })).toEqual([]);
    }
  });

  test("a later marker of a reported hour is not reported again when only it is left in the window", async () => {
    const { tenantId } = userOfNewTenant();
    const subjectId = randomUUID();
    const hourStart = getTemporal()
      .Now.instant()
      .round({ smallestUnit: "hour", roundingMode: "floor" })
      .subtract({ hours: 3 });
    const mark = (minute: number) =>
      appendAccessLogRow(
        stack.db,
        { tenantId, actorId: "test", occurredAt: hourStart.add({ minutes: minute }) },
        { subjectType: "api-token-alert", subjectId, action: "queued" },
      );
    await mark(1);
    expect(await checkTenant(tenantId, { at: hourStart.add({ minutes: 2 }) })).toHaveLength(1);
    await mark(59);
    // The first marker and the report have left the window, the second marker has not.
    const whenWindowSplitsTheHour = hourStart.add({ hours: 48, minutes: 30 });
    expect(await checkTenant(tenantId, { at: whenWindowSplitsTheHour })).toEqual([]);
  });

  test("a warning that could not be sent goes out with the next run", async () => {
    const { tenantId } = userOfNewTenant();
    await refuse(25, { tenantId, tokenId: randomUUID() });
    await expect(checkTenant(tenantId, { notifyFails: true })).rejects.toThrow("delivery is down");
    expect(await checkTenant(tenantId, { deliveryFails: true })).toHaveLength(1);
    expect(await checkTenant(tenantId)).toHaveLength(1);
    expect(await checkTenant(tenantId)).toEqual([]);
  });
});

// Real tokens, the real cron job, real delivery, the inbox over HTTP.
describe("the warning in the inbox", () => {
  async function adminReading(locale: string, tenantId: TenantId, displayName: string) {
    const admin = await member({ tenants: [tenantId], displayName, roles: ["Admin"] });
    await updateUserViaEventStore(stack.db, admin.id, { locale });
    return admin;
  }
  const inbox = async (user: SessionUser) =>
    (await stack.http.queryOk<InAppInboxResult>("channel-in-app:query:inbox", {}, user)).rows;

  test("names token and owner per language, links to its log, and the log adds up", async () => {
    const tenantId = await newTenant();
    const german = await adminReading("de", tenantId, "Sabine");
    const english = await adminReading("en", tenantId, "Sam");
    const { id: tokenId } = await mint(german, { name: "n8n" });
    await refuse(25, { tenantId, userId: german.id, tokenId });
    await runJob(stack, "audit:job:token-alerts");

    // The stored message carries the link, not only the rendered title.
    expect(await inbox(german)).toMatchObject([
      {
        title: "n8n: 21 Zugriffe abgelehnt",
        body: expect.stringMatching(/^Es wurden keine Daten gelesen\.\nToken \S+ von Sabine$/),
      },
    ]);
    expect((await inbox(german))[0]?.target).toEqual({
      screenId: "audit:screen:token-access",
      filter: { field: "tokenId", value: tokenId, label: "n8n" },
    });
    expect((await inbox(english)).map(({ title }) => title)).toEqual(["n8n: 21 calls refused"]);

    const { rows } = await accessLog(german, { tokenId });
    expect(rows.reduce((sum, { refusals }) => sum + (refusals ?? 0), 0)).toBe(21);
    expect(rows.length).toBeLessThan(21);
    // A refused call read nothing, and the log says so (the phone card drops empty values).
    expect(rows.every(({ rowCount }) => rowCount === 0)).toBe(true);
    expect(rows.every(({ refusals }) => refusals !== null && refusals >= 1)).toBe(true);
  });

  test("a warning that waited 25 hours for the app to wake arrives, and only once", async () => {
    const tenantId = await newTenant();
    const german = await adminReading("de", tenantId, "Sabine");
    const { id: tokenId } = await mint(german, { name: "n8n" });
    await refuse(25, { tenantId, userId: german.id, tokenId });
    const occurredAt = getTemporal().Now.instant().subtract({ hours: 25 });
    await updateMany(stack.db, accessLogTable, { occurredAt }, { tenantId });

    await runJob(stack, "audit:job:token-alerts");
    await runJob(stack, "audit:job:token-alerts");

    expect((await inbox(german)).map(({ title }) => title)).toEqual(["n8n: 21 Zugriffe abgelehnt"]);
  });

  test("an unknown token still gets its warning, the other warnings go out", async () => {
    const tenantId = await newTenant();
    const german = await adminReading("de", tenantId, "Sabine");
    const { id: knownId } = await mint(german, { name: "known" });
    const goneId = randomUUID();
    for (const tokenId of [goneId, knownId]) {
      await refuse(25, { tenantId, userId: german.id, tokenId });
    }
    await runJob(stack, "audit:job:token-alerts");

    const rows = await inbox(german);
    const unknownTitle = `Unbekanntes Token ${goneId.slice(0, 8)}: 21 Zugriffe abgelehnt`;
    expect(rows.map(({ title }) => title).sort()).toEqual([
      unknownTitle,
      "known: 21 Zugriffe abgelehnt",
    ]);
    const unknown = rows.find(({ title }) => title === unknownTitle);
    expect(unknown?.body).toContain("einem unbekannten Inhaber");
  });
});

describe("the daily row budget of a user", () => {
  const BUDGET = 10_000;
  const { tenantId } = userOfNewTenant();
  const check = (userId: string, reserveRows: number, now?: Temporal.Instant) =>
    audit.checkTokenRowBudget({ tenantId, userId, reserveRows, ...(now !== undefined && { now }) });
  const fits = async (...call: Parameters<typeof check>) => (await check(...call)).ok;
  async function reserve(userId: string, reserveRows: number) {
    const result = await check(userId, reserveRows);
    if (!result.ok) throw new Error("expected the reservation to fit");
    return result.reservation;
  }

  test("two parallel checks near the budget let exactly one through", async () => {
    const userId = randomUUID();
    await (await reserve(userId, 9_700)).settle(9_700);
    const results = await Promise.all([check(userId, 200), check(userId, 200)]);
    expect(results.filter(({ ok }) => ok)).toHaveLength(1);
    const resets = results.flatMap((r) => (r.ok ? [] : [r.resetsAt.epochMilliseconds]));
    expect(resets[0]).toBeGreaterThan(Date.now());
  });

  test("an app override of the daily budget applies, like every other config read", async () => {
    const appOverrides = new Map([[MCP_ROW_BUDGET_PER_DAY_KEY, 100]]);
    const config = { resolver: createConfigResolver({ appOverrides }), registry: stack.registry };
    const overridden = createTokenAudit({ ...auditDeps(), config });
    const fitsOverride = async (reserveRows: number) =>
      (await overridden.checkTokenRowBudget({ tenantId, userId: randomUUID(), reserveRows })).ok;
    expect([await fitsOverride(101), await fitsOverride(100)]).toEqual([false, true]);
    // The same 101 rows fit under the 10,000 default without the resolver.
    expect(await fits(randomUUID(), 101)).toBe(true);
  });

  test.each([
    [BUDGET - 5, true],
    [BUDGET - 4, false],
  ])("a call that read 5 of 200 reserved rows leaves room: %i more fit: %p", async (rows, ok) => {
    const userId = randomUUID();
    await (await reserve(userId, 200)).settle(5);
    expect(await fits(userId, rows)).toBe(ok);
  });

  test("a failed call returns the whole reservation, settling twice changes nothing", async () => {
    const userId = randomUUID();
    const reservation = await reserve(userId, BUDGET - 1);
    expect(await fits(userId, 2)).toBe(false);
    await reservation.settle(0);
    await reservation.settle(0);
    expect(await fits(userId, BUDGET)).toBe(true);
  });

  test("a missing counter is seeded from the access log once, then counted", async () => {
    const userId = randomUUID();
    await logCall({ tenantId, userId, tokenId: "tok-seed", argKeys: ["a"], rowCount: 9_900 });
    expect(await fits(userId, 200)).toBe(false);
    expect(await fits(userId, 100)).toBe(true);
    expect(await fits(userId, 1)).toBe(false);
  });

  test("a list call reserves its limit: of 50 rows left 20 fit, 60 do not", async () => {
    const list = {
      kind: "server",
      op: "query",
      qn: "things:query:list",
      risk: "low",
      list: { searchableFields: [], filterableFields: [] },
    } as const;
    expect(maxRowsOfToolCall(list, { limit: 20 })).toBe(20);
    expect(maxRowsOfToolCall(list, { limit: 9_999 })).toBe(200);
    expect(maxRowsOfToolCall(list, {})).toBe(10);
    expect(maxRowsOfToolCall({ ...list, list: undefined, detail: true }, {})).toBe(1);
    const userId = randomUUID();
    await (await reserve(userId, 9_950)).settle(9_950);
    expect(await fits(userId, maxRowsOfToolCall(list, { limit: 60 }))).toBe(false);
    expect(await fits(userId, maxRowsOfToolCall(list, { limit: 20 }))).toBe(true);
  });

  test("a new token of the same user does not bring a new budget", async () => {
    const userId = randomUUID();
    // The seed from the log counts the revoked token's rows too.
    await logCall({ tenantId, userId, tokenId: "tok-old", rowCount: BUDGET });
    expect(await fits(userId, 1)).toBe(false);
  });

  test("the next day starts with a fresh counter", async () => {
    const userId = randomUUID();
    await reserve(userId, BUDGET);
    expect(await fits(userId, 1)).toBe(false);
    const tomorrow = getTemporal().Now.instant().add({ hours: 25 });
    expect(await fits(userId, BUDGET, tomorrow)).toBe(true);
  });
});
