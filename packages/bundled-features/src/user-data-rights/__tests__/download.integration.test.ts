// Download-Endpoint Integration-Tests.
//
// Covers both paths:
//   - download-by-token (Magic-Link, anonymous)
//   - download-by-job (UI-click, session-auth)
//
// Plus audit updates (useCount, lastUsedAt, IP, UA), TTL checks,
// cross-user isolation, cross-tenant same-user.

import { beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import { defineFeature } from "@cosmicdrift/kumiko-framework/engine";
import { eventsTable } from "@cosmicdrift/kumiko-framework/event-store";
import {
  createInMemoryFileProvider,
  type FileStorageProvider,
} from "@cosmicdrift/kumiko-framework/files";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { getTemporal } from "@cosmicdrift/kumiko-framework/time";
import {
  createTestEnvelopeCipher,
  resetTestTables,
  seedRowViaEventStore,
  setupTestStackForSuite,
} from "@cosmicdrift/kumiko-testing/helpers";
import { unsafeCreateEntityTable } from "@cosmicdrift/kumiko-testing/stack";
import { userDataRightsFeatures } from "../../__tests__/feature-bundles.ts";
import { tenantComplianceProfileTable } from "../../compliance-profiles/index.ts";
import { createConfigAccessorFactory } from "../../config/feature.ts";
import { createConfigFeature } from "../../config/index.ts";
import { createConfigResolver } from "../../config/resolver.ts";
import { configValuesTable } from "../../config/table.ts";
import { ConfigHandlers } from "../../config/web/constants.ts";
import { createFileFoundationFeature } from "../../file-foundation/index.ts";
import { createFileProviderInMemoryFeature } from "../../file-provider-inmemory/index.ts";
import { tenantMembershipEntity, tenantMembershipsTable } from "../../tenant/membership-table.ts";
import { createUserFeature } from "../../user/index.ts";
import { runExportJobs } from "../run-export-jobs.ts";
import { exportDownloadTokensTable } from "../schema/download-token.ts";
import { exportJobsTable } from "../schema/export-job.ts";
import { changeExportJob, changeExportTokenOfJob } from "./export-job-writes.ts";

let providerPerTenant: Map<string, ReturnType<typeof createInMemoryFileProvider>>;

const tenantA = testTenantId(1);
const tenantB = testTenantId(2);
const aliceUser = createTestUser({ id: 42, tenantId: tenantA, roles: ["Member"] });
const bobUser = createTestUser({ id: 43, tenantId: tenantA, roles: ["Member"] });
// Admin for config-set (file-foundation:provider="inmemory")
const tenantAdmin = createTestUser({
  id: 99,
  tenantId: tenantA,
  roles: ["TenantAdmin", "SystemAdmin"],
});

const testEncryptionKey = randomBytes(32).toString("base64");

// A provider without getSignedUrl exercises the signedUrlNotSupported path (422, not 404).
const noSignedUrlProviderFeature = defineFeature("test-no-signed-url-provider", (r) => {
  r.requires({ features: ["file-foundation"] });
  r.applyExtension({
    name: "fileProvider",
    entity: "no-signed-url",
    build: async () => ({
      async write() {},
      async writeStream() {},
      async read() {
        return new Uint8Array();
      },
      readStream() {
        return {
          async *[Symbol.asyncIterator]() {
            yield new Uint8Array();
          },
        };
      },
      async delete() {},
      async exists() {
        return true;
      },
      async list() {
        return [];
      },
    }),
  });
});

const stack = setupTestStackForSuite(() => {
  const encryption = createTestEnvelopeCipher(testEncryptionKey);
  const resolver = createConfigResolver({ cipher: encryption });

  return {
    features: [
      createConfigFeature(),
      createUserFeature(),
      ...userDataRightsFeatures(),
      createFileFoundationFeature(),
      createFileProviderInMemoryFeature(),
      noSignedUrlProviderFeature,
    ],
    extraContext: ({ registry }) => ({
      configResolver: resolver,
      configEncryption: encryption,
      configAccessorFactory: createConfigAccessorFactory(registry, resolver),
    }),
    // For the anonymous Magic-Link path; only a fallback without an X-Tenant header.
    anonymousAccess: {
      defaultTenantId: tenantA,
    },
    // The audit-ip tests need a trusted hop to read x-forwarded-for at all.
    trustedProxyHops: 1,
  };
});

beforeAll(async () => {
  await unsafeCreateEntityTable(stack.db, tenantMembershipEntity);
});

async function selectProvider(value: string, admin = tenantAdmin) {
  await stack.http.writeOk(
    ConfigHandlers.set,
    { key: "file-foundation:config:provider", value },
    admin,
  );
}

beforeEach(async () => {
  await resetTestTables(stack.db, [
    exportDownloadTokensTable,
    exportJobsTable,
    eventsTable,
    tenantComplianceProfileTable,
    tenantMembershipsTable,
    configValuesTable,
  ]);
  providerPerTenant = new Map();
  await selectProvider("inmemory");
  await selectProvider("inmemory", { ...tenantAdmin, tenantId: tenantB });
});

const NOW = () => getTemporal().Now.instant();

function buildProvider(tenantId: string): Promise<FileStorageProvider> {
  let p = providerPerTenant.get(tenantId);
  if (!p) {
    p = createInMemoryFileProvider();
    providerPerTenant.set(tenantId, p);
  }
  return Promise.resolve(p);
}

// A completed job and its plain token, created through the real request and worker path.
async function seedDoneJobWithToken(): Promise<{ jobId: string; plainToken: string }> {
  const { jobId } = await stack.http.writeOk<{ jobId: string }>(
    "user-data-rights:write:request-export",
    {},
    aliceUser,
  );
  const provider = await buildProvider(tenantA);
  await provider.write(`exports/${tenantA}/${jobId}.zip`, new Uint8Array([1, 2, 3]));
  const result = await runExportJobs({
    db: stack.db,
    registry: stack.registry,
    buildStorageProvider: buildProvider,
    now: NOW(),
  });
  const plainToken = result.tokenByJobId.get(jobId);
  if (!plainToken) {
    throw new Error("seedDoneJobWithToken: token-create failed in worker run");
  }
  return { jobId, plainToken };
}

const downloadByToken = (token: string) =>
  stack.http.query("user-data-rights:query:download-by-token", { token }, aliceUser);

const downloadByJob = (jobId: string, user = aliceUser) =>
  stack.http.query("user-data-rights:query:download-by-job", { jobId }, user);

async function expectDownloadError(
  res: Response,
  status: number,
  error: { i18nKey: string; code?: string },
) {
  expect(res.status).toBe(status);
  const body = (await res.json()) as { error: { code: string; i18nKey: string } };
  expect(body.error).toMatchObject(error);
}

const expectSignedUrlNotSupported = (res: Response) =>
  expectDownloadError(res, 422, {
    code: "unprocessable",
    i18nKey: "userDataRights.errors.download.signedUrlNotSupported",
  });

async function auditRow(jobId: string) {
  const [row] = await selectMany<{
    useCount: number;
    lastUsedAt: { toString(): string } | null;
    lastUsedFromIp: string | null;
    lastUsedUserAgent: string | null;
  }>(stack.db, exportDownloadTokensTable, { jobId });
  return row;
}

const byTokenRequest = (path: string, init: RequestInit = {}) =>
  stack.app.fetch(new Request(`http://test/user-export/${path}`, init));

const postExchange = (body: object, headers: Record<string, string> = {}) =>
  byTokenRequest("by-token", {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });

// Signs Alice in to Tenant B; the persisted membership makes the auth stack accept her.
async function aliceInTenantB() {
  await seedRowViaEventStore(stack.db, tenantMembershipsTable, {
    tenantId: tenantB,
    userId: String(aliceUser.id),
    roles: "[]",
  });
  return createTestUser({ id: 42, tenantId: tenantB, roles: ["Member"] });
}

const expireToken = (jobId: string) =>
  changeExportTokenOfJob(
    stack.db,
    jobId,
    {
      expiresAt: getTemporal().Instant.fromEpochMilliseconds(
        Date.now() - 365 * 24 * 60 * 60 * 1000,
      ),
    },
    tenantA,
  );
const failJob = (jobId: string) => changeExportJob(stack.db, jobId, { status: "failed" }, tenantA);
const clearStorageKey = (jobId: string) =>
  changeExportJob(stack.db, jobId, { downloadStorageKey: null }, tenantA);

describe("download-by-token :: happy path", () => {
  test("valid Token → returns signed URL + audit-update", async () => {
    const { jobId, plainToken } = await seedDoneJobWithToken();

    const res = await stack.http.query(
      "user-data-rights:query:download-by-token",
      { token: plainToken, auditMeta: { ip: "192.168.1.42", userAgent: "test-agent/1.0" } },
      aliceUser, // the anonymous path accepts any user
    );
    const body = (await res.json()) as {
      data?: { url?: string; expiresAt?: string; bytesWritten?: number | null };
      error?: unknown;
    };
    if (!body.data?.url) {
      throw new Error(`Expected url in response. Got: ${JSON.stringify(body)}`);
    }

    expect(body.data.url).toMatch(/^memory:\/\//);
    expect(body.data.url).toContain(`exports/${tenantA}/${jobId}.zip`);
    expect(body.data.expiresAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    const row = await auditRow(jobId);
    expect(row?.useCount).toBe(1);
    expect(row?.lastUsedAt).not.toBeNull();
    expect(row?.lastUsedFromIp).toBe("192.168.1.42");
    expect(row?.lastUsedUserAgent).toBe("test-agent/1.0");
  });

  test("Multi-use within TTL: 2× Downloads → useCount=2", async () => {
    const { jobId, plainToken } = await seedDoneJobWithToken();

    for (const _use of [1, 2]) {
      await stack.http.queryOk(
        "user-data-rights:query:download-by-token",
        { token: plainToken },
        aliceUser,
      );
    }

    expect((await auditRow(jobId))?.useCount).toBe(2);
  });
});

describe("download-by-token :: error paths", () => {
  test("invalid Token → 404 not_found", async () => {
    await seedDoneJobWithToken();

    await expectDownloadError(await downloadByToken("definitely-not-a-real-token-xxxxx"), 404, {
      code: "not_found",
      i18nKey: "userDataRights.errors.download.notFound",
    });
  });

  test.each<[string, (jobId: string) => Promise<void>, string]>([
    ["expired Token", expireToken, "userDataRights.errors.download.expired"],
    ["failed Job", failJob, "userDataRights.errors.download.unavailable"],
    ["storage cleared", clearStorageKey, "userDataRights.errors.download.expired"],
  ])("%s → 404", async (_case, tamper, i18nKey) => {
    const { jobId, plainToken } = await seedDoneJobWithToken();
    await tamper(jobId);

    await expectDownloadError(await downloadByToken(plainToken), 404, { i18nKey });
  });

  test("provider without getSignedUrl → 422 unprocessable signedUrlNotSupported", async () => {
    // Operator misconfiguration; the specific i18nKey lets the DPO diagnose it from the log.
    const { jobId, plainToken } = await seedDoneJobWithToken();
    await selectProvider("no-signed-url");

    await expectSignedUrlNotSupported(await downloadByToken(plainToken));

    // An operator configuration error must not change the job state.
    const [row] = await selectMany<{ status: string }>(stack.db, exportJobsTable, { id: jobId });
    expect(row?.status).toBe("done");
  });
});

describe("download-by-job :: happy path", () => {
  test("session-auth: Job owner → returns signed URL + audit (IP from X-Forwarded-For)", async () => {
    const { jobId } = await seedDoneJobWithToken();

    // The audit IP comes from the entry the trusted proxy appended, never from a client field.
    const res = await stack.http.queryWithHeaders(
      "user-data-rights:query:download-by-job",
      { jobId },
      aliceUser,
      { "x-forwarded-for": "10.0.0.5, 10.0.0.1" },
    );

    expect(res.status).toBe(200);
    const body = (await res.json()) as { data: { url: string } };
    expect(body.data.url).toMatch(/^memory:\/\//);
    // A UI click also counts as a use.
    const row = await auditRow(jobId);
    expect(row?.useCount).toBe(1);
    expect(row?.lastUsedFromIp).toBe("10.0.0.1");
  });

  test.each<[string, (jobId: string) => Promise<void>, string]>([
    ["failed Job (status != done)", failJob, "userDataRights.errors.download.unavailable"],
    ["downloadStorageKey null", clearStorageKey, "userDataRights.errors.download.expired"],
  ])("%s → 404 on the job path", async (_case, tamper, i18nKey) => {
    const { jobId } = await seedDoneJobWithToken();
    await tamper(jobId);

    await expectDownloadError(await downloadByJob(jobId), 404, { i18nKey });
  });
});

describe("r.httpRoute :: /user-export/by-token (Magic-Link e2e)", () => {
  test("`?token=` in query is ignored — serves interstitial HTML instead of resolving it (no access-log leak)", async () => {
    const { jobId, plainToken } = await seedDoneJobWithToken();

    const res = await byTokenRequest(`by-token?token=${plainToken}`, {
      headers: { "user-agent": "e2e-test/1.0", "x-forwarded-for": "203.0.113.42" },
    });

    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/html");
    expect(await res.text()).toContain("/user-export/by-token.js");
    expect((await auditRow(jobId))?.useCount).toBe(0);
  });

  test("no query token (fragment path) → serves interstitial HTML instead of 400", async () => {
    const res = await byTokenRequest("by-token");

    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/html");
    expect(await res.text()).toContain("/user-export/by-token.js");
  });

  test("by-token.js → same-origin exchange-script, application/javascript", async () => {
    const res = await byTokenRequest("by-token.js");

    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("application/javascript");
    const body = await res.text();
    expect(body).toContain("location.hash");
    expect(body).toContain("/user-export/by-token");
  });

  test("POST-Exchange (fragment path): happy path + IP/UA audit from httpRoute headers", async () => {
    const { jobId, plainToken } = await seedDoneJobWithToken();

    // The resolver trusts the last XFF entry, not the client-spoofable first one.
    const res = await postExchange(
      { token: plainToken },
      { "user-agent": "e2e-test/3.0", "x-forwarded-for": "203.0.113.9, 10.0.0.1" },
    );

    expect(res.status).toBe(200);
    const body = (await res.json()) as { data?: { url?: string } };
    expect(body.data?.url).toBeTruthy();
    const row = await auditRow(jobId);
    expect(row?.useCount).toBe(1);
    expect(row?.lastUsedFromIp).toBe("10.0.0.1");
    expect(row?.lastUsedFromIp).not.toBe("203.0.113.9");
    expect(row?.lastUsedUserAgent).toBe("e2e-test/3.0");
  });

  test("POST-Exchange: missing token → 400", async () => {
    const res = await postExchange({});

    expect(res.status).toBe(400);
    const body = (await res.json()) as { error?: string };
    expect(body.error).toBe("missing_token");
  });

  test("POST-Exchange: invalid token → 404 + download.notFound i18nKey", async () => {
    await expectDownloadError(await postExchange({ token: "fake-xxxxx" }), 404, {
      i18nKey: "userDataRights.errors.download.notFound",
    });
  });
});

describe("download-by-job :: cross-user + cross-tenant", () => {
  test("cross-user: Bob requests Alice's Job → 404 not_found (no existence leak)", async () => {
    const { jobId } = await seedDoneJobWithToken();

    // Same i18nKey as an invalid token, so existence cannot be probed.
    await expectDownloadError(await downloadByJob(jobId, bobUser), 404, {
      code: "not_found",
      i18nKey: "userDataRights.errors.download.notFound",
    });
  });

  test("provider without getSignedUrl → 422 unprocessable signedUrlNotSupported (job path)", async () => {
    const { jobId } = await seedDoneJobWithToken();
    await selectProvider("no-signed-url");

    await expectSignedUrlNotSupported(await downloadByJob(jobId));
  });

  test("cross-tenant same-user: Alice from Tenant B downloadet Tenant-A-Job → success", async () => {
    const { jobId } = await seedDoneJobWithToken();
    const aliceFromTenantB = await aliceInTenantB();

    const result = await stack.http.queryOk<{ url: string }>(
      "user-data-rights:query:download-by-job",
      { jobId },
      aliceFromTenantB,
    );

    expect(result.url).toMatch(/^memory:\/\//);
  });

  test("cross-tenant same-user: provider is resolved for the job's tenant, not the ambient session tenant", async () => {
    // Regression: the provider selection was read from the session tenant's config. Tenant B
    // keeps "inmemory", so picking it would answer 200 instead of 422.
    const { jobId } = await seedDoneJobWithToken();
    await selectProvider("no-signed-url"); // Tenant A only
    const aliceFromTenantB = await aliceInTenantB();

    await expectSignedUrlNotSupported(await downloadByJob(jobId, aliceFromTenantB));
  });
});
