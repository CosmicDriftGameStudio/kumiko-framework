import { describe, expect, test } from "bun:test";
import {
  configureBlindIndexKey,
  configurePiiSubjectKms,
  encryptPiiValueForSubject,
  InMemoryKmsAdapter,
  isPiiCiphertext,
} from "@cosmicdrift/kumiko-framework/crypto";
import { TestUsers } from "@cosmicdrift/kumiko-framework/seeding";
import {
  resetBlindIndexKeyForTests,
  resetPiiSubjectKmsForTests,
} from "@cosmicdrift/kumiko-testing/helpers";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import * as jose from "jose";
import { KMS_POOL_CONCURRENCY } from "../../shared/index.ts";
import { SessionHandlers, SessionQueries, USER_SESSION_SOURCE } from "../constants.ts";
import { type Member, OTHER_TENANT, PASSWORD, sessionsSuite, TENANT } from "./test-helpers.ts";

const CHROME_ON_MAC =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) " +
  "Chrome/141.0.0.0 Safari/537.36";

const { stack, h, callbacks, signUp, signInAgain, queryData, queryOutcome, ...app } =
  sessionsSuite();

type ListedSession = {
  id: string;
  userId: string;
  createdAt: string;
  revokedAt: string | null;
  ip: string | null;
  deviceLabel: string | null;
};
type Page<Row> = { rows: Row[]; nextCursor: string | null };

const list = async ({ token }: Member, payload: object = {}) =>
  (await queryData<Page<ListedSession>>(token, SessionQueries.list, payload)).rows;
const detail = ({ token }: Member, id: string) =>
  queryData<Record<string, unknown> | null>(token, SessionQueries.detail, { id });
const numbered = (prefix: string, count: number) =>
  Array.from({ length: count }, (_, index) => `${prefix}-${String(index).padStart(12, "0")}`);
const byTime = (rows: readonly ListedSession[]) => rows.map((row) => Date.parse(row.createdAt));

test("only the tenant-wide queries follow the session store live", () => {
  const liveSources = (name: string) => stack.registry.getQueryHandler(name)?.liveSources;
  expect(liveSources(SessionQueries.list)).toEqual([USER_SESSION_SOURCE]);
  expect(liveSources(SessionQueries.detail)).toEqual([USER_SESSION_SOURCE]);
  expect(stack.registry.getQueryHandler(SessionQueries.mine)).toBeDefined();
  expect(liveSources(SessionQueries.mine)).toBeUndefined();
});

describe("list", () => {
  test("shows an admin every session of the tenant, revoked too, and a user none", async () => {
    const alice = await signUp();
    const bob = await signUp();
    expect(await queryOutcome(alice.token, SessionQueries.list)).toBe("403 access_denied");

    // The handler revokes the session from before the promotion.
    await h.updateMemberRoles(alice.userId, ["Admin"]);
    const admin = await signInAgain(alice);

    const page = await queryData<Page<ListedSession>>(admin.token, SessionQueries.list);
    expect(page.nextCursor).toBeNull();
    // The operator behind the seeds holds sessions here as well.
    const members = page.rows.filter((row) => row.userId !== TestUsers.systemAdmin.id);
    expect(members.map(({ id, userId, revokedAt }) => [id, userId, revokedAt !== null])).toEqual([
      [admin.sid, alice.userId, false],
      [bob.sid, bob.userId, false],
      [alice.sid, alice.userId, true],
    ]);
    expect(page.rows[0]?.id).toBe(admin.sid);
  });

  test("sorts by an allowed column in both directions", async () => {
    const admin = await signUp(["Admin"]);
    const members = [admin.userId, (await signUp()).userId, (await signUp()).userId];
    const userIds = async (sortDirection: "asc" | "desc") =>
      (await list(admin, { sort: "userId", sortDirection }))
        .map((row) => row.userId)
        .filter((userId) => userId !== TestUsers.systemAdmin.id);

    const ascending = await userIds("asc");
    expect(ascending).toEqual((await userIds("desc")).toReversed());
    expect(ascending.toSorted()).toEqual(members.toSorted());
  });

  // A client may not sort by an unexposed column and gets the default instead of an error.
  test.each<[sort: string, payload: object]>([
    ["no sort", {}],
    ["ip", { sort: "ip" }],
    ["createdAt; DROP TABLE", { sort: "createdAt; DROP TABLE" }],
  ])("%s falls back to newest first", async (_sort, payload) => {
    await signUp();
    const admin = await signUp(["Admin"]);
    const rows = await list(admin, payload);
    expect(rows[0]?.id).toBe(admin.sid);
    expect(byTime(rows)).toEqual(byTime(rows).toSorted((left, right) => right - left));
  });

  // Postgres orders ties differently for a small and a full LIMIT; it took 25 equal rows at page
  // size 3 to show without the id as tie-breaker.
  test("keeps the order of equal createdAt values across page sizes", async () => {
    const admin = await signUp(["Admin"]);
    const createdAt = Temporal.Instant.from("2026-01-01T00:00:00Z");
    const tied = numbered("22222222-2222-2222-2222", 25);
    await app.seedSessions(tied.map((id) => ({ id, userId: admin.userId, createdAt })));

    const all = await list(admin, { limit: 26 });
    expect(all).toHaveLength(26);
    expect(await list(admin, { limit: 3 })).toEqual(all.slice(0, 3));
  });
});

describe("detail", () => {
  test("shows an admin one session, null for an unknown id, and nothing to a user", async () => {
    const admin = await signUp(["Admin"]);
    const { token } = await signUp();
    const { sid: id, userId } = admin;
    expect(await detail(admin, id)).toMatchObject({ id, userId, revokedAt: null });
    expect(await detail(admin, "00000000-0000-4000-8000-0000deadbeef")).toBeNull();
    expect(await queryOutcome(token, SessionQueries.detail, { id })).toBe("403 access_denied");
  });
});

// Only the tenant-scoped database keeps them apart, no predicate in the handlers.
test("list and detail show an admin nothing of another tenant", async () => {
  const carol = await signUp(["Admin"]);
  const dave = await signUp(["Admin"], OTHER_TENANT);
  expect(await detail(dave, carol.sid)).toBeNull();
  expect((await list(dave)).map((row) => row.id)).toEqual([dave.sid]);
});

describe("mine", () => {
  type OwnSession = {
    id: string;
    current: boolean;
    os: string | null;
    thisDevice: string | null;
    ip: string | null;
    userAgent: string | null;
  };
  const mine = ({ token }: Member) => queryData<Page<OwnSession>>(token, SessionQueries.mine);

  test("shows the own live sessions, newest first, and marks the current one", async () => {
    const first = await signUp();
    const revoked = await signInAgain(first, "Gone/1.0");
    const current = await signInAgain(first);
    await signUp();
    await app.writeData(first.token, SessionHandlers.revoke, { id: revoked.sid });

    const { rows, nextCursor } = await mine(current);
    expect(nextCursor).toBeNull();
    expect(
      rows.map(({ id, current, os, thisDevice }) => ({ id, current, os, thisDevice })),
    ).toEqual([
      {
        id: current.sid,
        current: true,
        os: null,
        thisDevice: "sessions.mine.current.thisDevice",
      },
      { id: first.sid, current: false, os: null, thisDevice: null },
    ]);
  });

  test("folds equal sign-ins into one row, the current one stays on its own", async () => {
    const current = await signUp();
    await signInAgain(current, "Laptop/1.0");
    const latest = await signInAgain(current, "Laptop/1.0");

    const { rows } = await mine(current);
    expect(rows.map(({ id }) => id).sort()).toEqual([current.sid, latest.sid].sort());
    expect(rows.find(({ id }) => id === latest.sid)).toMatchObject({ sessionCount: 2 });
  });

  test("shows the latest of equal sign-ins when its time has more digits", async () => {
    const member = await signUp();
    const earlier = "33333333-3333-3333-3333-000000000000";
    const latest = "33333333-3333-3333-3333-000000000001";
    const device = { userId: member.userId, ip: "203.0.113.7", userAgent: "Laptop/1.0" };
    await app.seedSessions([
      { ...device, id: earlier, lastSeenAt: Temporal.Instant.from("2026-01-01T00:00:00.5Z") },
      { ...device, id: latest, lastSeenAt: Temporal.Instant.from("2026-01-01T00:00:00.512Z") },
    ]);

    const { rows } = await mine(member);
    expect(rows.map(({ id }) => id).sort()).toEqual([member.sid, latest].sort());
  });

  test("hides an expired session that nobody revoked", async () => {
    const member = await signUp();
    const expiresAt = Temporal.Now.instant().subtract({ hours: 1 });
    await app.seedSessions([{ userId: member.userId, expiresAt }]);
    expect(await app.liveSidsOf(member.userId)).toHaveLength(2);
    expect((await mine(member)).rows.map((row) => row.id)).toEqual([member.sid]);
  });

  test("shows ip and user agent in clear although both are encrypted at rest", async () => {
    configurePiiSubjectKms(new InMemoryKmsAdapter());
    configureBlindIndexKey(Buffer.alloc(32, 7).toString("base64"));
    try {
      // The login already finds the user by the blind index of the encrypted email.
      const member = await signUp();
      const plain = { ip: "203.0.113.7", userAgent: "TestBrowser/1.0" };
      const user = { id: member.userId, tenantId: TENANT, roles: ["User"] };
      const sid = await callbacks.get().sessionCreator(user, plain);

      const stored = await app.sessionRow(sid);
      expect(isPiiCiphertext(stored.ip)).toBe(true);
      expect(isPiiCiphertext(stored.userAgent)).toBe(true);
      const { rows } = await mine(member);
      expect(rows.find((row) => row.id === sid)).toMatchObject(plain);
    } finally {
      resetPiiSubjectKmsForTests();
      resetBlindIndexKeyForTests();
    }
  });
});

test("every query names a known device and leaves an unknown one without a label", async () => {
  const admin = await signUp(["Admin"]);
  const signInFrom = async (userAgent: string) => {
    const credentials = { email: admin.email, password: PASSWORD };
    const headers = { "User-Agent": userAgent };
    const response = await stack.http.raw("POST", "/api/auth/login", credentials, headers);
    expect(response.status).toBe(200);
    const body: { token: string } = await response.json();
    return String(jose.decodeJwt(body.token).jti);
  };
  const known = await signInFrom(CHROME_ON_MAC);
  const unknown = await signInFrom("curl/8.7.1");

  // "My devices" sends a translation key for the unknown one, so the phone never shows an empty row.
  for (const [type, unnamed] of [
    [SessionQueries.list, null],
    [SessionQueries.mine, "sessions.device.unknown"],
  ] as const) {
    const { rows } = await queryData<Page<ListedSession>>(admin.token, type);
    const labelOf = (sid: string) => rows.find((row) => row.id === sid)?.deviceLabel;
    expect([labelOf(known), labelOf(unknown)]).toStrictEqual(["Chrome 141 · macOS", unnamed]);
  }
  const knownDetail = await detail(admin, known);
  expect(knownDetail?.["deviceLabel"]).toBe("Chrome 141 · macOS");
  expect(knownDetail?.["device"]).toEqual({ browser: "Chrome", browserMajor: 141, os: "macOS" });
  expect(await detail(admin, unknown)).toMatchObject({ deviceLabel: null, device: null });
});

class ConcurrencyTrackingKms extends InMemoryKmsAdapter {
  inFlight = 0;
  peakInFlight = 0;

  override async getKey(...args: Parameters<InMemoryKmsAdapter["getKey"]>) {
    this.inFlight += 1;
    this.peakInFlight = Math.max(this.peakInFlight, this.inFlight);
    try {
      await new Promise<void>((resolve) => setImmediate(resolve));
      return await super.getKey(...args);
    } finally {
      this.inFlight -= 1;
    }
  }
}

test("list decrypts with at most KMS_POOL_CONCURRENCY key lookups in flight", async () => {
  const admin = await signUp(["Admin"]);
  const kms = new ConcurrencyTrackingKms();
  configurePiiSubjectKms(kms);
  try {
    const ips = new Map<string, string>();
    for (const userId of numbered("33333333-3333-3333-3333", KMS_POOL_CONCURRENCY * 3)) {
      const encrypt = (value: string, field: string) =>
        encryptPiiValueForSubject(kms, { kind: "user", userId }, value, { requestId: "t" }, field);
      const ip = `10.0.0.${ips.size}`;
      ips.set(userId, ip);
      const userAgent = await encrypt("Mozilla/5.0 (X11; Linux x86_64)", "userAgent");
      await app.seedSessions([{ userId, ip: await encrypt(ip, "ip"), userAgent }]);
    }
    kms.peakInFlight = 0;

    const listed = (await list(admin)).filter((row) => ips.has(row.userId));

    expect(new Map(listed.map((row) => [row.userId, row.ip]))).toEqual(ips);
    expect(kms.peakInFlight).toBeGreaterThan(0);
    expect(kms.peakInFlight).toBeLessThanOrEqual(KMS_POOL_CONCURRENCY);
  } finally {
    resetPiiSubjectKmsForTests();
  }
});
