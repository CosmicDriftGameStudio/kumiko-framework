// The mailed link is opened on a host that may resolve to no tenant at all, such as the marketing
// or admin host of a multi-tenant app; the token alone has to be enough there.
import { beforeEach, describe, expect, test } from "bun:test";
import { createInMemoryFileProvider } from "@cosmicdrift/kumiko-framework/files";
import { dataRightsSuite, newTenantId } from "./data-rights-stage.ts";

const store = createInMemoryFileProvider();
const suite = dataRightsSuite({
  fileStore: store,
  anonymousAccess: { tenantResolver: () => null, resolverTrust: "authoritative" },
});
const { stack, member } = suite;
beforeEach(() => store.clear());

const exchange = (token: string) =>
  stack.app.request("https://no-tenant.example/user-export/by-token", {
    method: "POST",
    headers: { "content-type": "application/json", host: "no-tenant.example" },
    body: JSON.stringify({ token }),
  });

describe("the mailed link on a host without a tenant", () => {
  test("hands out the address of the ZIP", async () => {
    const alice = await member({ tenants: [newTenantId()] });
    const jobId = await suite.requestExport(alice);
    const token = (await suite.runExports()).tokenByJobId.get(jobId);
    if (!token) throw new Error("the export has no token");

    const response = await exchange(token);
    expect(await response.json()).toMatchObject({
      data: { url: expect.stringContaining(`${jobId}.zip`) },
    });
    expect(response.status).toBe(200);
  });

  test("refuses a wrong token as not found", async () => {
    const response = await exchange("not-a-real-token");
    expect(response.status).toBe(404);
    expect(await response.json()).toMatchObject({
      error: { i18nKey: "userDataRights.errors.download.notFound" },
    });
  });
});
