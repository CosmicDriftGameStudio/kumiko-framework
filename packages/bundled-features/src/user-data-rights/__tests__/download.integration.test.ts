// Downloading a finished export, by the mailed link and by the signed-in person: who gets the ZIP,
// what each refusal says, what is recorded about the caller, and how often an address may try.
import { beforeEach, describe, expect, test } from "bun:test";
import {
  configuredPiiSubjectKms,
  isPiiCiphertext,
  PII_ERASED_SENTINEL,
} from "@cosmicdrift/kumiko-framework/crypto";
import { asRawClient } from "@cosmicdrift/kumiko-framework/db";
import { createInMemoryFileProvider } from "@cosmicdrift/kumiko-framework/files";
import { rebuildProjection } from "@cosmicdrift/kumiko-framework/pipeline";
import { storedEvents, userOfNewTenant } from "@cosmicdrift/kumiko-testing/helpers";
import type { TestStack } from "@cosmicdrift/kumiko-testing/stack";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import type { Account } from "../../__tests__/account-stage.ts";
import { ConfigHandlers } from "../../config/web/constants.ts";
import { USER_STATUS } from "../../user/index.ts";
import { updateUserLifecycle } from "../lib/update-user-lifecycle.ts";
import { runUserExport } from "../run-user-export.ts";
import { downloadAttemptsTable } from "../schema/download-attempt.ts";
import { EXPORT_JOB_STATUS } from "../schema/export-job.ts";
import { UserDataRightsQueries } from "../web/constants.ts";
import {
  aMinuteAgo,
  dataRightsSuite,
  encryptedAccounts,
  inDays,
  newTenantId,
  storeFeature,
} from "./data-rights-stage.ts";

const { downloadByJob, downloadByToken, listDownloadAttempts } = UserDataRightsQueries;
const TENANT = newTenantId();
const OTHER_TENANT = newTenantId();
const store = createInMemoryFileProvider();
const { getSignedUrl: _omitted, ...withoutSignedUrls } = store;
const stores = { fileStore: store, features: [storeFeature(withoutSignedUrls, "no-signed-url")] };

type Headers = Readonly<Record<string, string>>;
type ErrorBody = { error: { code: string; i18nKey: string } };

/** The link's page exchanges its token here; `socket` is the address of the connection. */
async function exchange(stack: TestStack, payload: object, headers: Headers = {}, socket = "::1") {
  const request = new Request("http://test/user-export/by-token", {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(payload),
  });
  return stack.app.fetch(request, socket);
}
const errorOf = async (response: Response) => {
  const { error }: ErrorBody = await response.json();
  return `${response.status} ${error.code} ${error.i18nKey}`;
};
const refusal = (key: string) => `404 not_found userDataRights.errors.download.${key}`;
const NOT_FOUND = refusal("notFound");
const NO_SIGNED_URL = "422 unprocessable userDataRights.errors.download.signedUrlNotSupported";

const suite = dataRightsSuite({
  ...stores,
  anonymousAccess: { defaultTenantId: TENANT },
  trustedProxyHops: 1,
});
const { stack, member, jobOf, tokensOf, changeJob, changeToken } = suite;
beforeEach(() => store.clear());

const adminOf = (tenantId: Account["tenantId"], roles = ["TenantAdmin", "SystemAdmin"]) => ({
  ...userOfNewTenant(roles),
  tenantId,
});
const useStoreWithoutSignedUrls = (on: TestStack, tenantId: Account["tenantId"]) =>
  on.http.writeOk(
    ConfigHandlers.set,
    { key: "file-foundation:config:provider", value: "no-signed-url" },
    adminOf(tenantId),
  );

async function finishedExport(of: Pick<typeof suite, "member" | "requestExport" | "runExports">) {
  const alice = await of.member({ tenants: [TENANT, OTHER_TENANT] });
  const jobId = await of.requestExport(alice);
  const token = (await of.runExports()).tokenByJobId.get(jobId);
  if (!token) throw new Error("the export has no token");
  return { alice, jobId, token };
}
type Export = Awaited<ReturnType<typeof finishedExport>>;
const urlOf = ({ jobId }: Export) =>
  expect.stringMatching(new RegExp(`^memory://.*exports/${TENANT}/${jobId}\\.zip`));

const byToken = ({ token, alice }: Export) => stack.http.query(downloadByToken, { token }, alice);
const byJob = ({ jobId, alice }: Export) => stack.http.query(downloadByJob, { jobId }, alice);

const usesOf = async (jobId: string) => (await tokensOf(jobId))[0]?.useCount;
const unusedAfter = (jobId: string) => expect(usesOf(jobId)).resolves.toBe(0);
const usedOnceBy = async (jobId: string, ip: string, userAgent: unknown) =>
  expect(await tokensOf(jobId)).toMatchObject([
    {
      useCount: 1,
      lastUsedAt: expect.any(Temporal.Instant),
      lastUsedFromIp: ip,
      lastUsedUserAgent: userAgent,
    },
  ]);

describe("a finished export is downloaded", () => {
  test("by its token, as often as wanted until it expires; the caller is recorded", async () => {
    const job = await finishedExport(suite);
    const auditMeta = { ip: "192.168.1.42", userAgent: "test-agent/1.0" };
    const { token, jobId, alice } = job;
    expect(await stack.http.queryOk(downloadByToken, { token, auditMeta }, alice)).toMatchObject({
      url: urlOf(job),
      expiresAt: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/),
    });
    await usedOnceBy(jobId, auditMeta.ip, auditMeta.userAgent);
    expect((await byToken(job)).status).toBe(200);
    expect(await usesOf(jobId)).toBe(2);
  });

  test("by the signed-in person; the address is the one the own proxy saw", async () => {
    const job = await finishedExport(suite);
    const { jobId, alice } = job;
    const forwarded = { "x-forwarded-for": "10.0.0.5, 10.0.0.1" };
    const response = await stack.http.queryWithHeaders(downloadByJob, { jobId }, alice, forwarded);
    expect(await response.json()).toMatchObject({ data: { url: urlOf(job) } });
    expect(await tokensOf(jobId)).toMatchObject([{ useCount: 1, lastUsedFromIp: "10.0.0.1" }]);
  });

  test("by the person from another tenant of theirs, out of the store of the export", async () => {
    const job = await finishedExport(suite);
    const elsewhere = { ...job, alice: { ...job.alice, tenantId: OTHER_TENANT } };
    expect(await (await byJob(elsewhere)).json()).toMatchObject({ data: { url: urlOf(job) } });
    await useStoreWithoutSignedUrls(stack, TENANT);
    expect(await errorOf(await byJob(elsewhere))).toBe(NO_SIGNED_URL);
  });
});

describe("a download is refused", () => {
  test("for an unknown token and the export of somebody else, with the same words", async () => {
    const job = await finishedExport(suite);
    const bob = await member({ tenants: [TENANT] });
    expect(await errorOf(await byToken({ ...job, token: "not-a-real-token" }))).toBe(NOT_FOUND);
    expect(await errorOf(await byJob({ ...job, alice: bob }))).toBe(NOT_FOUND);
    await unusedAfter(job.jobId);
  });

  const expired = (jobId: string) => changeToken(jobId, { expiresAt: inDays(-365) });
  const failed = (jobId: string) => changeJob(jobId, { status: EXPORT_JOB_STATUS.Failed });
  const cleanedUp = (jobId: string) => changeJob(jobId, { downloadStorageKey: null });
  test.each([
    ["an expired token", expired, byToken, "expired"],
    ["the token of a failed export", failed, byToken, "unavailable"],
    ["the token of a cleaned-up export", cleanedUp, byToken, "expired"],
    ["a failed export", failed, byJob, "unavailable"],
    ["a cleaned-up export", cleanedUp, byJob, "expired"],
  ] as const)("for %s", async (_case, change, download, key) => {
    const job = await finishedExport(suite);
    await change(job.jobId);
    expect(await errorOf(await download(job))).toBe(refusal(key));
  });

  test.each([
    ["token", byToken],
    ["person", byJob],
  ] as const)(
    "by %s while the store has no signed links; the export stays",
    async (_by, download) => {
      const job = await finishedExport(suite);
      await useStoreWithoutSignedUrls(stack, TENANT);
      expect(await errorOf(await download(job))).toBe(NO_SIGNED_URL);
      expect((await jobOf(job.jobId)).status).toBe(EXPORT_JOB_STATUS.Done);
    },
  );
});

describe("the page of the mailed link", () => {
  const get = (path: string) => stack.app.request(`/user-export/${path}`);

  test("reads the token in the browser; one in the address is ignored, not used", async () => {
    const { jobId, token } = await finishedExport(suite);
    for (const path of ["by-token", `by-token?token=${token}`]) {
      const page = await get(path);
      expect(page.status).toBe(200);
      expect(page.headers.get("content-type")).toContain("text/html");
      expect(await page.text()).toContain("/user-export/by-token.js");
    }
    await unusedAfter(jobId);
    const script = await get("by-token.js");
    expect(script.status).toBe(200);
    expect(script.headers.get("content-type")).toContain("application/javascript");
    const code = await script.text();
    expect(code).toContain("location.hash");
    expect(code).toContain("/user-export/by-token");
  });

  test("exchanges the token for the ZIP and records the caller", async () => {
    const job = await finishedExport(suite);
    const headers = { "user-agent": "e2e-test/3.0", "x-forwarded-for": "203.0.113.9, 10.0.0.1" };
    const response = await exchange(stack, { token: job.token }, headers);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ data: { url: urlOf(job) } });
    await usedOnceBy(job.jobId, "10.0.0.1", "e2e-test/3.0");
  });

  test("says what is wrong without a token and with an unknown one", async () => {
    const missing = await exchange(stack, {});
    expect(missing.status).toBe(400);
    expect(await missing.json()).toMatchObject({ error: "missing_token" });
    expect(await errorOf(await exchange(stack, { token: "not-a-real-token" }))).toBe(NOT_FOUND);
  });
});

describe("a refused download is recorded with the encrypted address of the caller", () => {
  encryptedAccounts();
  const CLIENT = { ip: "198.51.100.77", userAgent: "kumiko-attempt-probe/9.9.9" };
  const HEADERS = {
    "x-forwarded-for": `203.0.113.9, ${CLIENT.ip}`,
    "user-agent": CLIENT.userAgent,
  };
  const BOTH = [
    { via: "job", ...CLIENT },
    { via: "token", ...CLIENT },
  ];
  type Attempt = { via: string; ip: string | null; userAgent: string | null };
  type StoredAttempt = { via: string; ip: string; user_agent: string; ip_bidx: string };

  let alice: Account;
  beforeEach(async () => {
    const job = await finishedExport(suite);
    alice = job.alice;
    await changeToken(job.jobId, { expiresAt: inDays(-365) });
    const unknownJob = { jobId: crypto.randomUUID() };
    for (const response of [
      await exchange(stack, { token: job.token }, HEADERS),
      await stack.http.queryWithHeaders(downloadByJob, unknownJob, alice, HEADERS),
    ]) {
      expect(response.status).toBe(404);
    }
  });

  const stored = async () => [
    ...(await asRawClient(stack.db).unsafe<StoredAttempt>(
      `SELECT via, ip, user_agent, ip_bidx FROM "${downloadAttemptsTable.tableName}" ORDER BY via`,
    )),
  ];
  async function listed(query: string, filter: object, role: string) {
    const admin = adminOf(TENANT, [role]);
    const { rows } = await stack.http.queryOk<{ rows: Attempt[] }>(query, filter, admin);
    return rows
      .map(({ via, ip, userAgent }) => ({ via, ip, userAgent }))
      .sort((a, b) => a.via.localeCompare(b.via));
  }

  test("in the table with a search hash, and in the events", async () => {
    const attempts = await stored();
    expect(attempts.map(({ via }) => via)).toEqual(["job", "token"]);
    for (const { ip, user_agent, ip_bidx } of attempts) {
      expect([isPiiCiphertext(ip), isPiiCiphertext(user_agent)]).toEqual([true, true]);
      expect(`${ip} ${user_agent}`).not.toContain(CLIENT.ip);
      expect(`${ip} ${user_agent}`).not.toContain(CLIENT.userAgent);
      expect(ip_bidx).toStartWith("kumiko-bidx:v1:");
    }
    const events = (await storedEvents(stack.db, {})).filter(({ type }) =>
      type.startsWith("download-attempt"),
    );
    expect(events).toHaveLength(2);
    const payloads = JSON.stringify(events.map(({ payload }) => payload));
    expect(payloads).not.toContain(CLIENT.ip);
    expect(payloads).not.toContain(CLIENT.userAgent);
  });

  test("readable for admins, who can search for an address", async () => {
    const entityList = "user-data-rights:query:download-attempt:list";
    expect(await listed(entityList, {}, "SystemAdmin")).toEqual(BOTH);
    expect(await listed(listDownloadAttempts, { ip: CLIENT.ip }, "TenantAdmin")).toEqual(BOTH);
    expect(await listed(listDownloadAttempts, { ip: "192.0.2.1" }, "TenantAdmin")).toEqual([]);
  });

  test("unreadable once the key of the person is erased, except one without a person", async () => {
    await configuredPiiSubjectKms()?.eraseKey(
      { kind: "user", userId: alice.id },
      { requestId: "test", userId: alice.id, eraseReason: "test" },
    );
    expect(await listed(listDownloadAttempts, {}, "TenantAdmin")).toEqual([
      { via: "job", ip: PII_ERASED_SENTINEL, userAgent: PII_ERASED_SENTINEL },
      { via: "token", ...CLIENT },
    ]);
  });

  test("in the export of the person, who sees only the own one", async () => {
    const { db, registry } = stack;
    const now = Temporal.Now.instant();
    const { tenants } = await runUserExport({ db, registry, userId: alice.id, now });
    const attempts = tenants
      .flatMap(({ entities }) => entities)
      .filter(({ entity, rows }) => entity === "download-attempt" && rows.length > 0);
    expect(attempts.map(({ rows }) => rows)).toMatchObject([[{ via: "job", ...CLIENT }]]);
  });

  test("gone for good when the person is forgotten, except the one without a person", async () => {
    await updateUserLifecycle(stack.db, alice.id, {
      status: USER_STATUS.DeletionRequested,
      gracePeriodEnd: aMinuteAgo(),
    });
    const { errors, processedUserIds } = await suite.runForget();
    expect([errors, processedUserIds]).toEqual([[], [alice.id]]);
    const left = async () => (await stored()).map(({ via }) => via);
    expect(await left()).toEqual(["token"]);
    const { db, registry } = stack;
    const projection = "user-data-rights:projection:download-attempt-entity";
    await rebuildProjection(projection, { db, registry });
    expect(await left()).toEqual(["token"]);
  });
});

describe("an address may try 30 tokens a minute, each address on its own", () => {
  const FORGED = { "x-forwarded-for": "ignored-without-a-proxy" };
  const via = (client: string) => ({
    "x-forwarded-for": `client-forged, ${client}, 10.0.0.9`,
  });

  describe.each([
    ["the connection without a proxy", 0, [FORGED, "203.0.113.10"], [FORGED, "203.0.113.20"]],
    ["the header behind two proxies", 2, [via("10.1.1.1")], [via("10.2.2.2")]],
  ] as const)("known from %s", (_source, trustedProxyHops, caller, otherCaller) => {
    const { stack: proxied } = dataRightsSuite({
      ...stores,
      anonymousAccess: { defaultTenantId: TENANT },
      trustedProxyHops,
    });

    test("so that the next caller still gets an answer", async () => {
      const guess = async ([headers, socket]: readonly [Headers, string?]) =>
        (await exchange(proxied, { token: "not-a-real-token" }, headers, socket)).status;
      for (let attempt = 1; attempt <= 30; attempt++) expect(await guess(caller)).toBe(404);
      expect(await guess(caller)).toBe(429);
      expect(await guess(otherCaller)).toBe(404);
    });
  });
});

describe("a host that belongs to another tenant", () => {
  const hosted = dataRightsSuite({
    ...stores,
    anonymousAccess: {
      tenantResolver: () => OTHER_TENANT,
      resolverTrust: "authoritative",
      tenantExists: async (id) => id === TENANT || id === OTHER_TENANT,
    },
  });

  test("still leads to the ZIP in the store of the export", async () => {
    await useStoreWithoutSignedUrls(hosted.stack, OTHER_TENANT);
    const job = await finishedExport(hosted);
    const response = await exchange(hosted.stack, { token: job.token });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ data: { url: urlOf(job) } });
  });
});
