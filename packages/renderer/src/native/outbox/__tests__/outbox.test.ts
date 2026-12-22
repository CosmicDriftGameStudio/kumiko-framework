import { describe, expect, test } from "bun:test";
import { createLiveDispatcher } from "../../../live/index.ts";
import { createMockDispatcher } from "../../../testing.ts";
import { createNativeFileServer } from "../../file-server.ts";
import { withQueryTimeout } from "../../query-timeout.ts";
import { NetworkUnreachableError } from "../../server-access.ts";
import {
  createOutboxRunner,
  type OutboxSender,
  type OutboxSendOutcome,
  outboxOutcomeOfError,
} from "../outbox-runner.ts";
import { type OutboxItem, type OutboxStore, outboxStoreFor } from "../outbox-store.ts";
import { type FakeDisk, fakeDisk, fakeFileStore, manualSchedule } from "./fake-file-store.ts";

// Store work is promise-only, so one macrotask lets every pending send and write finish.
const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

let idCounter = 0;
async function addItem(
  store: OutboxStore,
  overrides: {
    readonly userId?: string;
    readonly tenantId?: string | undefined;
    readonly kind?: string;
    readonly createdAt?: string;
  } = {},
): Promise<OutboxItem> {
  idCounter += 1;
  return store.add({
    id: `item-${idCounter}`,
    kind: overrides.kind ?? "inspection",
    userId: overrides.userId ?? "user-a",
    tenantId: "tenantId" in overrides ? overrides.tenantId : "tenant-1",
    createdAt:
      overrides.createdAt ?? `2026-12-16T10:00:${String(idCounter % 60).padStart(2, "0")}Z`,
    payload: { note: `entry ${idCounter}` },
    files: [],
  });
}

function startedStore(disk: FakeDisk): OutboxStore {
  return outboxStoreFor(fakeFileStore(disk));
}

function runnerFor(
  store: OutboxStore,
  senders: Readonly<Record<string, OutboxSender>>,
  options: {
    readonly userId?: string;
    readonly tenantId?: string;
    readonly offline?: () => boolean;
  } = {},
) {
  const timers = manualSchedule();
  const runner = createOutboxRunner({
    store,
    userId: options.userId ?? "user-a",
    tenantId: options.tenantId ?? "tenant-1",
    senders: () => senders,
    sendContext: () => ({
      dispatcher: createMockDispatcher(),
      fileServer: createNativeFileServer({
        serverUrl: "http://srv",
        fetchWithToken: async () => new Response(null),
        getToken: () => undefined,
      }),
    }),
    isOffline: options.offline ?? (() => false),
    schedule: timers.schedule,
  });
  return { runner, timers };
}

describe("outbox store", () => {
  test("writes the files first and the item last, and keeps it across a restart", async () => {
    const disk = fakeDisk();
    const store = startedStore(disk);
    await store.ready;
    await store.add({
      id: "photo-1",
      kind: "inspection",
      userId: "user-a",
      tenantId: "tenant-1",
      createdAt: "2026-12-16T10:00:00Z",
      payload: { note: "garage level 2" },
      files: [
        { role: "photo", name: "a.jpg", mimeType: "image/jpeg", uri: "file:///camera/a.jpg" },
      ],
    });
    expect(disk.log).toEqual(["import:outbox-file-photo-1-0", "write:outbox-item-photo-1.json"]);

    const restarted = startedStore(disk);
    await restarted.ready;
    expect(restarted.snapshot()).toEqual([
      {
        id: "photo-1",
        kind: "inspection",
        userId: "user-a",
        tenantId: "tenant-1",
        createdAt: "2026-12-16T10:00:00Z",
        payload: { note: "garage level 2" },
        files: [
          {
            role: "photo",
            name: "a.jpg",
            mimeType: "image/jpeg",
            storedName: "outbox-file-photo-1-0",
          },
        ],
        progress: null,
        state: "waiting",
        attempts: 0,
      },
    ]);
  });

  test("a failed file copy leaves no item and no partial files", async () => {
    const disk = fakeDisk();
    const base = fakeFileStore(disk);
    let imports = 0;
    const store = outboxStoreFor({
      ...base,
      importFile: async (name, uri) => {
        imports += 1;
        if (imports === 2) throw new Error("disk full");
        return base.importFile(name, uri);
      },
    });
    await store.ready;
    const adding = store.add({
      id: "two-files",
      kind: "inspection",
      userId: "user-a",
      tenantId: "tenant-1",
      createdAt: "2026-12-16T10:00:00Z",
      payload: null,
      files: [
        { role: "photo", name: "a.jpg", uri: "file:///a" },
        { role: "photo", name: "b.jpg", uri: "file:///b" },
      ],
    });
    await expect(adding).rejects.toThrow("disk full");
    expect([...disk.files.keys()]).toEqual([]);
    expect(store.snapshot()).toEqual([]);
  });

  test("at start, files without an item are removed and a left-over sending counts as waiting", async () => {
    const disk = fakeDisk();
    const store = startedStore(disk);
    await store.ready;
    const item = await addItem(store);
    await store.update(item.id, (current) => ({ ...current, state: "sending" }));
    disk.files.set("outbox-file-orphan-0", "half a photo");

    const restarted = startedStore(disk);
    await restarted.ready;
    expect(disk.files.has("outbox-file-orphan-0")).toBe(false);
    expect(restarted.snapshot().map((each) => each.state)).toEqual(["waiting"]);
  });

  test("a file that cannot be removed or a sending that cannot be reset does not hide the loaded items", async () => {
    const disk = fakeDisk();
    const first = startedStore(disk);
    await first.ready;
    const stuck = await addItem(first);
    await first.update(stuck.id, (current) => ({ ...current, state: "sending" }));
    const waiting = await addItem(first);
    disk.files.set("outbox-file-orphan-0", "half a photo");
    const base = fakeFileStore(disk);
    const store = outboxStoreFor({
      ...base,
      writeText: async () => {
        throw new Error("disk full");
      },
      remove: async () => {
        throw new Error("locked");
      },
    });
    await store.ready;
    expect(store.snapshot().map((each) => [each.id, each.state])).toEqual([
      [stuck.id, "waiting"],
      [waiting.id, "waiting"],
    ]);
  });

  test("an unreadable item stays on the disk and shows as failed", async () => {
    const disk = fakeDisk();
    disk.files.set("outbox-item-broken.json", '{"kind":"inspection","userId":"user-a"');
    disk.files.set("outbox-file-broken-0", "photo");
    const store = startedStore(disk);
    await store.ready;
    expect(store.snapshot()).toMatchObject([
      {
        id: "broken",
        state: "failed",
        errorKey: "kumiko.native.outbox.error.unreadable",
        unreadable: true,
      },
    ]);
    expect(disk.files.has("outbox-item-broken.json")).toBe(true);
    expect(disk.files.has("outbox-file-broken-0")).toBe(true);
  });
});

describe("outbox runner", () => {
  test("sends one at a time, oldest first, and removes what was sent", async () => {
    const store = startedStore(fakeDisk());
    const newer = await addItem(store, { createdAt: "2026-12-16T11:00:00Z" });
    const older = await addItem(store, { createdAt: "2026-12-16T09:00:00Z" });
    const order: string[] = [];
    let inFlight = 0;
    let maxInFlight = 0;
    const { runner } = runnerFor(store, {
      inspection: async (item) => {
        inFlight += 1;
        maxInFlight = Math.max(maxInFlight, inFlight);
        order.push(item.id);
        await settle();
        inFlight -= 1;
        return "sent";
      },
    });
    runner.kick();
    for (let round = 0; round < 5; round += 1) await settle();
    expect(order).toEqual([older.id, newer.id]);
    expect(maxInFlight).toBe(1);
    expect(store.snapshot()).toEqual([]);
  });

  test("a failed item does not hold back the next one", async () => {
    const store = startedStore(fakeDisk());
    const first = await addItem(store);
    const second = await addItem(store);
    const sent: string[] = [];
    const { runner } = runnerFor(store, {
      inspection: async (item): Promise<OutboxSendOutcome> => {
        if (item.id === first.id) return { failed: "inspection.rejected" };
        sent.push(item.id);
        return "sent";
      },
    });
    runner.kick();
    await settle();
    expect(sent).toEqual([second.id]);
    expect(store.snapshot()).toMatchObject([
      { id: first.id, state: "failed", errorKey: "inspection.rejected", attempts: 1 },
    ]);
  });

  test("a 5xx, a 429 and no network are tried again after 5, 15, 30 and 60 seconds, never failed", async () => {
    const store = startedStore(fakeDisk());
    const item = await addItem(store);
    const answers: (() => Promise<OutboxSendOutcome>)[] = [
      async () =>
        outboxOutcomeOfError({ code: "internal", httpStatus: 503, i18nKey: "x", message: "down" }),
      async () =>
        outboxOutcomeOfError({ code: "rate", httpStatus: 429, i18nKey: "x", message: "slow" }),
      async () => {
        throw new NetworkUnreachableError("Network request failed");
      },
      async () =>
        outboxOutcomeOfError({ code: "network_error", httpStatus: 0, i18nKey: "x", message: "" }),
      async () => "sent",
    ];
    let call = 0;
    const { runner, timers } = runnerFor(store, {
      inspection: () => {
        const answer = answers[call];
        call += 1;
        if (answer === undefined) throw new Error("sent too often");
        return answer();
      },
    });
    runner.kick();
    for (let attempt = 1; attempt <= 4; attempt += 1) {
      await settle();
      expect(store.snapshot()).toMatchObject([
        { id: item.id, state: "waiting", attempts: attempt },
      ]);
      timers.fire();
    }
    await settle();
    expect(timers.delays).toEqual([5_000, 15_000, 30_000, 60_000]);
    expect(store.snapshot()).toEqual([]);
    expect(call).toBe(5);
  });

  test("a request cut off while the server hung is tried again and says there is no connection", async () => {
    for (const name of ["AbortError", "TimeoutError"]) {
      const store = startedStore(fakeDisk());
      const item = await addItem(store);
      const { runner } = runnerFor(store, {
        inspection: async () => {
          throw new DOMException("The operation was aborted", name);
        },
      });
      runner.kick();
      await settle();
      expect(store.snapshot()).toMatchObject([
        {
          id: item.id,
          state: "waiting",
          errorKey: "kumiko.native.outbox.error.noConnection",
        },
      ]);
    }
  });

  test("an oldest item that always hangs does not hold the younger ones back, and is listed as not sent after five cut-offs", async () => {
    const store = startedStore(fakeDisk());
    const hanging = await addItem(store);
    const younger = await addItem(store);
    const sent: string[] = [];
    const { runner, timers } = runnerFor(store, {
      inspection: async (item) => {
        if (item.id === hanging.id) throw new DOMException("timed out", "TimeoutError");
        sent.push(item.id);
        return "sent";
      },
    });
    runner.kick();
    await settle();
    expect(sent).toEqual([younger.id]);
    expect(store.snapshot()).toMatchObject([{ id: hanging.id, state: "waiting", attempts: 1 }]);
    for (let attempt = 2; attempt <= 5; attempt += 1) {
      timers.fire();
      await settle();
    }
    expect(store.snapshot()).toMatchObject([
      {
        id: hanging.id,
        state: "failed",
        attempts: 5,
        errorKey: "kumiko.native.outbox.error.gaveUp",
      },
    ]);
  });

  test("a write the dispatcher reports as aborted is a cut-off", async () => {
    const controller = new AbortController();
    const dispatcher = createLiveDispatcher({
      baseUrl: "https://example.test",
      fetch: (_input, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () =>
            reject(new DOMException("The operation was aborted.", "AbortError")),
          );
        }),
    });
    const pending = dispatcher.write("demo:write:create", {}, { signal: controller.signal });
    controller.abort();
    const result = await pending;
    expect(result.isSuccess ? undefined : outboxOutcomeOfError(result.error)).toEqual({
      retry: true,
      cutOff: true,
    });
  });

  test("a query the query timeout ended is a cut-off", async () => {
    let expire = (): void => {};
    const dispatcher = createLiveDispatcher({
      baseUrl: "https://example.test",
      fetch: withQueryTimeout(() => new Promise<Response>(() => {}), {
        wait: (run) => {
          expire = run;
          return () => {};
        },
      }),
    });
    const pending = dispatcher.query("demo:query:list", {});
    expire();
    const result = await pending;
    expect(result.isSuccess ? undefined : outboxOutcomeOfError(result.error)).toEqual({
      retry: true,
      cutOff: true,
    });
  });

  test("a fetch that fails on the network is still noNetwork", async () => {
    const dispatcher = createLiveDispatcher({
      baseUrl: "https://example.test",
      fetch: async () => {
        throw new TypeError("Network request failed");
      },
    });
    const result = await dispatcher.write("demo:write:create", {});
    expect(result.isSuccess ? undefined : outboxOutcomeOfError(result.error)).toEqual({
      retry: true,
      noNetwork: true,
    });
  });

  test("earlier network failures do not use up the cut-off limit", async () => {
    const store = startedStore(fakeDisk());
    const item = await addItem(store);
    let calls = 0;
    const { runner, timers } = runnerFor(store, {
      inspection: async () => {
        calls += 1;
        if (calls <= 4) throw new NetworkUnreachableError("offline");
        throw new DOMException("timed out", "TimeoutError");
      },
    });
    runner.kick();
    await settle();
    for (let attempt = 2; attempt <= 5; attempt += 1) {
      timers.fire();
      await settle();
    }
    expect(store.snapshot()).toMatchObject([
      { id: item.id, state: "waiting", attempts: 5, cutOffs: 1 },
    ]);
  });

  test("a 401 waits without a reason, the server did answer", async () => {
    const store = startedStore(fakeDisk());
    await addItem(store);
    const { runner } = runnerFor(store, {
      inspection: async () =>
        outboxOutcomeOfError({ code: "auth", httpStatus: 401, i18nKey: "x", message: "" }),
    });
    runner.kick();
    await settle();
    const [item] = store.snapshot();
    expect(item?.state).toBe("waiting");
    expect(item?.errorKey).toBeUndefined();
  });

  test("a server that answers 503 keeps the item waiting with its own reason", async () => {
    const store = startedStore(fakeDisk());
    await addItem(store);
    const { runner } = runnerFor(store, {
      inspection: async () =>
        outboxOutcomeOfError({ code: "internal", httpStatus: 503, i18nKey: "x", message: "down" }),
    });
    runner.kick();
    await settle();
    expect(store.snapshot()).toMatchObject([
      { state: "waiting", errorKey: "kumiko.native.outbox.error.serverUnavailable" },
    ]);
  });

  test("an item keeps the title it was queued with", async () => {
    const store = startedStore(fakeDisk());
    const item = await store.add({
      id: "titled",
      kind: "inspection",
      userId: "user-a",
      tenantId: "tenant-1",
      createdAt: "2026-01-01T00:00:00.000Z",
      payload: {},
      files: [],
      title: "Heizung ausgefallen",
    });
    expect(item.title).toBe("Heizung ausgefallen");
  });

  test("a 4xx answer marks the item failed with the server's reason", () => {
    expect(
      outboxOutcomeOfError({
        code: "invalid",
        httpStatus: 422,
        i18nKey: "inspection.invalid",
        message: "",
      }),
    ).toEqual({ failed: "inspection.invalid" });
  });

  test("a record that already exists under the item's id counts as sent, any other conflict fails", () => {
    const conflict = (entityId: string, expectedVersion: number) => ({
      code: "version_conflict",
      httpStatus: 409,
      i18nKey: "errors.versionConflict",
      message: "",
      details: { entityId, expectedVersion, currentVersion: 1 },
    });
    expect(outboxOutcomeOfError(conflict("item-1", 0), "item-1")).toBe("sent");
    const failed = { failed: "errors.versionConflict" };
    expect(outboxOutcomeOfError(conflict("item-1", 0))).toEqual(failed);
    expect(outboxOutcomeOfError(conflict("other", 0), "item-1")).toEqual(failed);
    expect(outboxOutcomeOfError(conflict("item-1", 3), "item-1")).toEqual(failed);
  });

  test("an item the server keeps refusing does not hold back the younger ones", async () => {
    const store = startedStore(fakeDisk());
    const stuck = await addItem(store, { createdAt: "2026-12-16T08:00:00Z" });
    const younger = await addItem(store, { createdAt: "2026-12-16T09:00:00Z" });
    const calls: string[] = [];
    const { runner, timers } = runnerFor(store, {
      inspection: async (item) => {
        calls.push(item.id);
        return item.id === stuck.id
          ? outboxOutcomeOfError({ code: "internal", httpStatus: 500, i18nKey: "x", message: "" })
          : "sent";
      },
    });
    runner.kick();
    await settle();
    expect(calls).toEqual([stuck.id, younger.id]);
    expect(store.snapshot()).toMatchObject([{ id: stuck.id, state: "waiting", attempts: 1 }]);
    expect(timers.delays).toEqual([5_000]);
  });

  test("no network ends the pass: the next items are not tried in vain", async () => {
    const store = startedStore(fakeDisk());
    const first = await addItem(store, { createdAt: "2026-12-16T08:00:00Z" });
    await addItem(store, { createdAt: "2026-12-16T09:00:00Z" });
    const calls: string[] = [];
    const { runner, timers } = runnerFor(store, {
      inspection: async (item) => {
        calls.push(item.id);
        throw new NetworkUnreachableError("Network request failed");
      },
    });
    runner.kick();
    await settle();
    expect(calls).toEqual([first.id]);
    expect(timers.delays).toEqual([5_000]);
  });

  test("a TypeError from the sender's own code fails the item and the younger one is still sent", async () => {
    const store = startedStore(fakeDisk());
    const broken = await addItem(store, { createdAt: "2026-12-16T08:00:00Z" });
    const younger = await addItem(store, { createdAt: "2026-12-16T09:00:00Z" });
    const sent: string[] = [];
    const { runner, timers } = runnerFor(store, {
      inspection: async (item) => {
        if (item.id === broken.id)
          return Reflect.get(Reflect.get(item.payload as object, "x"), "y");
        sent.push(item.id);
        return "sent";
      },
    });
    runner.kick();
    await settle();
    expect(sent).toEqual([younger.id]);
    expect(store.snapshot()).toMatchObject([{ id: broken.id, state: "failed" }]);
    expect(timers.delays).toEqual([]);
  });

  test("an item left on sending because the write back failed is tried again by the next pass", async () => {
    const disk = fakeDisk();
    const base = fakeFileStore(disk);
    let failWaitingWrite = false;
    const store = outboxStoreFor({
      ...base,
      writeText: async (name, text) => {
        if (failWaitingWrite && text.includes('"state":"waiting"')) {
          failWaitingWrite = false;
          throw new Error("disk full");
        }
        return base.writeText(name, text);
      },
    });
    await store.ready;
    const item = await addItem(store);
    failWaitingWrite = true;
    let calls = 0;
    const { runner, timers } = runnerFor(store, {
      inspection: async () => {
        calls += 1;
        return calls === 1 ? { retry: true } : "sent";
      },
    });
    runner.kick();
    await settle();
    expect(store.snapshot()).toMatchObject([{ id: item.id, state: "sending" }]);
    expect(timers.pendingCount()).toBe(1);
    timers.fire();
    await settle();
    expect(calls).toBe(2);
    expect(store.snapshot()).toEqual([]);
  });

  test("an item a replaced runner puts back to waiting is sent by the current runner without another trigger", async () => {
    const store = startedStore(fakeDisk());
    await addItem(store);
    let finishFirstSend: (outcome: OutboxSendOutcome) => void = () => {};
    const sentByCurrent: string[] = [];
    const replaced = runnerFor(store, {
      inspection: () =>
        new Promise<OutboxSendOutcome>((resolve) => {
          finishFirstSend = resolve;
        }),
    });
    replaced.runner.kick();
    await settle();
    replaced.runner.stop();
    const current = runnerFor(store, {
      inspection: async (item) => {
        sentByCurrent.push(item.id);
        return "sent";
      },
    });
    current.runner.kick();
    await settle();
    expect(sentByCurrent).toEqual([]);
    finishFirstSend({ retry: true });
    await settle();
    expect(sentByCurrent).toHaveLength(1);
    expect(store.snapshot()).toEqual([]);
  });

  test("a sent item whose removal failed is removed on the next pass, never sent again", async () => {
    const disk = fakeDisk();
    const base = fakeFileStore(disk);
    let failRemoval = true;
    const store = outboxStoreFor({
      ...base,
      remove: async (name) => {
        if (failRemoval && name.startsWith("outbox-item-")) throw new Error("busy");
        return base.remove(name);
      },
    });
    const item = await addItem(store);
    let sends = 0;
    const { runner } = runnerFor(store, {
      inspection: async () => {
        sends += 1;
        return "sent";
      },
    });
    runner.kick();
    await settle();
    expect(store.snapshot().map((each) => each.id)).toEqual([item.id]);

    failRemoval = false;
    runner.kick();
    await settle();
    expect(sends).toBe(1);
    expect(store.snapshot()).toEqual([]);
    expect(disk.files.has(`outbox-item-${item.id}.json`)).toBe(false);
  });

  test("a sent item still on sending is removed even when writes fail, never put back to waiting", async () => {
    const disk = fakeDisk();
    const base = fakeFileStore(disk);
    let failRemoval = true;
    const store = outboxStoreFor({
      ...base,
      remove: async (name) => {
        if (failRemoval && name.startsWith("outbox-item-")) throw new Error("busy");
        return base.remove(name);
      },
      writeText: async (name, text) => {
        if (!failRemoval && text.includes('"state":"waiting"')) throw new Error("disk full");
        return base.writeText(name, text);
      },
    });
    const item = await addItem(store);
    let sends = 0;
    const { runner } = runnerFor(store, {
      inspection: async () => {
        sends += 1;
        return "sent";
      },
    });
    runner.kick();
    await settle();
    expect(store.snapshot()).toMatchObject([{ id: item.id, state: "sending" }]);

    failRemoval = false;
    runner.kick();
    await settle();
    expect(sends).toBe(1);
    expect(store.snapshot()).toEqual([]);
  });

  test("an item of another tenant is never sent; one without tenant belongs to the person", async () => {
    const store = startedStore(fakeDisk());
    const otherTenant = await addItem(store, { tenantId: "tenant-2" });
    const olderServer = await addItem(store, { tenantId: undefined });
    const sent: string[] = [];
    const { runner } = runnerFor(store, {
      inspection: async (item) => {
        sent.push(item.id);
        return "sent";
      },
    });
    runner.kick();
    await settle();
    expect(sent).toEqual([olderServer.id]);
    expect(store.snapshot().map((each) => each.id)).toEqual([otherTenant.id]);
  });

  test("offline nothing is sent and no timer runs; the next kick sends", async () => {
    const store = startedStore(fakeDisk());
    await addItem(store);
    let offline = true;
    let calls = 0;
    const { runner, timers } = runnerFor(
      store,
      {
        inspection: async () => {
          calls += 1;
          return "sent";
        },
      },
      { offline: () => offline },
    );
    runner.kick();
    await settle();
    expect(calls).toBe(0);
    expect(timers.pendingCount()).toBe(0);
    offline = false;
    runner.kick({ resetBackoff: true });
    await settle();
    expect(calls).toBe(1);
  });

  test("saved progress survives a restart, so the photo is not uploaded twice", async () => {
    const disk = fakeDisk();
    const store = startedStore(disk);
    await addItem(store);
    const uploads: string[] = [];
    const writes: string[] = [];
    let networkDropsAfterUpload = true;
    const sender: OutboxSender = async (item, { saveProgress }) => {
      const progress = item.progress;
      const uploaded = typeof progress === "object" && progress !== null && "fileId" in progress;
      if (!uploaded) {
        uploads.push(item.id);
        await saveProgress({ fileId: "file-1" });
      }
      if (networkDropsAfterUpload) throw new NetworkUnreachableError("Network request failed");
      writes.push(item.id);
      return "sent";
    };
    const first = runnerFor(store, { inspection: sender });
    first.runner.kick();
    await settle();
    first.runner.stop();

    networkDropsAfterUpload = false;
    const restarted = startedStore(disk);
    const second = runnerFor(restarted, { inspection: sender });
    second.runner.kick();
    await settle();
    expect(uploads).toHaveLength(1);
    expect(writes).toHaveLength(1);
    expect(restarted.snapshot()).toEqual([]);
  });

  test("another user's items are never sent", async () => {
    const store = startedStore(fakeDisk());
    const mine = await addItem(store, { userId: "user-a" });
    const theirs = await addItem(store, { userId: "user-b" });
    const sent: string[] = [];
    const { runner } = runnerFor(
      store,
      {
        inspection: async (item) => {
          sent.push(item.id);
          return "sent";
        },
      },
      { userId: "user-b" },
    );
    runner.kick();
    await settle();
    expect(sent).toEqual([theirs.id]);
    expect(store.snapshot().map((item) => item.id)).toEqual([mine.id]);
  });
});
