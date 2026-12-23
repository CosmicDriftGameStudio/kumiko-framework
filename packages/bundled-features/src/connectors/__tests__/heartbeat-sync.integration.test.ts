import { describe, expect, test } from "bun:test";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import { createSystemUser, SYSTEM_TENANT_ID } from "@cosmicdrift/kumiko-framework/engine";
import { createTenantDb } from "@cosmicdrift/kumiko-testing/helpers";
import {
  CONNECTOR_ROUTE_PATHS,
  ConnectorHandlers,
  DEFAULT_CONNECTORS_BASE_PATH,
  HEARTBEAT_RATE_LIMIT,
} from "../constants.ts";
import { connectorExecutor } from "../schema/connector.ts";
import { deviceTable } from "../schema/device.ts";
import { postForm } from "../testing.ts";
import { connectorsSuite, HEARTBEAT_PATH } from "./connectors-stack.ts";

const { stack, pair } = connectorsSuite();
type Device = Awaited<ReturnType<typeof pair>>;

const NAMED_ANSWER = { status: 200, ok: true, name: "Office server" };
const STORAGE_FULL = { i18nKey: "connectors.sync.detail.storageFull" };
const syncDetailOf = async (device: Device) => (await device.row())?.syncDetail;
const requestRetry = ({ connectorId, admin }: Device) =>
  stack.http.writeOk(ConnectorHandlers.requestRetry, { id: connectorId }, admin);

describe("heartbeat", () => {
  test("records version and last-seen time, a new version inside the throttle window", async () => {
    const device = await pair();
    await device.deliver("x/first.bin");
    stack.clock?.advance({ minutes: 10 });
    expect(await device.beat(undefined, "1.4.2")).toEqual(NAMED_ANSWER);
    const lastSeenAt = stack.clock?.now().toString() ?? "unreachable";
    expect(await device.row()).toMatchObject({ reportedVersion: "1.4.2", lastSeenAt });
    expect(await device.beat(undefined, "1.5.0")).toEqual(NAMED_ANSWER);
    expect((await device.row())?.reportedVersion).toBe("1.5.0");
  });

  test("without a token is 401", async () => {
    const response = await stack.app.request(HEARTBEAT_PATH, { method: "POST", body: "{}" });
    expect(response.status).toBe(401);
  });

  test("an old satellite without sync still works and shows an unknown sync status", async () => {
    const device = await pair();
    expect(await device.beat()).toEqual(NAMED_ANSWER);
    expect((await device.row())?.syncStatus).toBe("unknown");
  });

  test("a state or failure change is stored at once, inside the throttle window", async () => {
    const device = await pair();
    await device.beat();
    const lastError = "x".repeat(500);
    const syncing = await device.beat({ state: "syncing", queued: 12, failed: 0, lastError });
    expect(syncing).toEqual(NAMED_ANSWER);
    expect(await device.row()).toMatchObject({
      syncStatus: "syncing",
      syncDetail: { i18nKey: "connectors.list.sync.queued", i18nParams: { count: 12 } },
    });

    await device.beat({ state: "idle", queued: 0, failed: 3 });
    expect(await device.row()).toMatchObject({
      syncStatus: "failed",
      syncDetail: { i18nKey: "connectors.list.sync.failedCount", i18nParams: { count: 3 } },
    });
  });

  test("a malformed sync report is a 400", async () => {
    const device = await pair();
    const answer = await device.beat({ state: "bogus", queued: -1, failed: 0 });
    expect(answer["status"]).toBe(400);
  });

  test("the admin's retry rides on exactly one answer, an upload does not take it", async () => {
    const device = await pair();
    const failing = { state: "idle", queued: 0, failed: 2 };
    await device.beat(failing);
    await requestRetry(device);
    await device.deliver("r/a.bin");
    expect(await device.beat(failing)).toEqual({ ...NAMED_ANSWER, retry: true });
    expect(await device.beat(failing)).toEqual(NAMED_ANSWER);
  });

  test("a device whose connector row is gone gets no name, and still the retry once", async () => {
    const device = await pair();
    await requestRetry(device);
    const { tenantId } = device.admin;
    const deleted = await connectorExecutor.delete(
      { id: device.connectorId },
      createSystemUser(tenantId),
      createTenantDb({
        db: stack.db,
        tenantId,
        mode: "system",
        reason: "test removes the connector row while its device stays authenticated",
      }),
      { streamTenantId: tenantId },
    );
    expect(deleted.isSuccess).toBe(true);
    expect(await device.beat()).toEqual({ status: 200, ok: true, retry: true });
    expect(await device.beat()).toEqual({ status: 200, ok: true });
  });
});

describe("the connector list names a full storage after an upload was refused", () => {
  // Two files of this size do not fit into one tenant's quota.
  const LARGE = 240;
  async function pairWithFullStorage() {
    const device = await pair();
    const storedId = await device.deliver("a/one.bin", LARGE);
    await device.beat({ state: "error", queued: 4, failed: 0 });
    expect(await syncDetailOf(device)).toBeNull();
    expect((await device.upload("a/two.bin", LARGE)).status).toBe(507);
    expect(await syncDetailOf(device)).toEqual(STORAGE_FULL);
    return { device, storedId };
  }

  type Decision = ["accepted" | "quotaRejected", uploadDecidedAt: string];
  async function decide({ connectorId }: Device, [upload, uploadDecidedAt]: Decision) {
    const [row] = await selectMany<{ id: string }>(stack.db, deviceTable, { connectorId });
    const touched = await stack.dispatcher.write(
      ConnectorHandlers.touchDevice,
      { deviceId: row?.id, upload, uploadDecidedAt },
      createSystemUser(SYSTEM_TENANT_ID),
    );
    expect(touched.isSuccess).toBe(true);
  }

  test("space and an accepted upload clear it", async () => {
    const { device, storedId } = await pairWithFullStorage();
    await device.deleteFile(storedId);
    await device.deliver("a/two.bin", LARGE);
    expect(await syncDetailOf(device)).toBeNull();
  });

  test("a duplicate delivery of a stored file does not clear it", async () => {
    const { device, storedId } = await pairWithFullStorage();
    expect(await device.redeliver("a/one.bin", LARGE)).toBe(storedId);
    expect(await syncDetailOf(device)).toEqual(STORAGE_FULL);
  });

  test("the late touch of an earlier accepted upload does not clear a later refusal", async () => {
    const { device } = await pairWithFullStorage();
    await decide(device, ["accepted", "2000-01-01T00:00:00Z"]);
    expect(await syncDetailOf(device)).toEqual(STORAGE_FULL);
    await decide(device, ["accepted", "2999-01-01T00:00:00Z"]);
    expect(await syncDetailOf(device)).toBeNull();
  });

  const accepted = (second: number): Decision => ["accepted", `2000-01-01T00:00:0${second}Z`];
  const refused = (second: number): Decision => ["quotaRejected", `2000-01-01T00:00:0${second}Z`];
  test.each([
    ["a late acceptance stays refused", [refused(0), refused(2), accepted(1)], STORAGE_FULL],
    ["a late refusal stays accepted", [accepted(3), refused(2)], null],
    ["a new refusal is refused", [accepted(3), refused(2), refused(4)], STORAGE_FULL],
  ])("the last decision wins in any order: %s", async (_name, decisions, detail) => {
    const device = await pair();
    for (const decision of decisions) await decide(device, decision);
    expect(await syncDetailOf(device)).toEqual(detail);
  });
});

// Several connectors behind one address: a counter shared by the routes took the lowest limit.
test("a heartbeat leaves the upload limit of its address alone", async () => {
  const uploadPath = `${DEFAULT_CONNECTORS_BASE_PATH}${CONNECTOR_ROUTE_PATHS.files}`;
  const statusOf = async (path: string) => (await postForm(stack, path, {})).status;
  expect(await statusOf(HEARTBEAT_PATH)).toBe(401);

  const uploads = Array.from({ length: HEARTBEAT_RATE_LIMIT.limit * 2 }, () =>
    statusOf(uploadPath),
  );
  expect(new Set(await Promise.all(uploads))).toEqual(new Set([401]));
});
