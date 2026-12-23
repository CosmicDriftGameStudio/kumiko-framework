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

type AddInput = Parameters<OutboxStore["add"]>[0];

const itemInput = (id: string, overrides: Partial<AddInput> = {}): AddInput => ({
  id,
  kind: "inspection",
  userId: "user-a",
  tenantId: "tenant-1",
  createdAt: "2026-12-16T10:00:00Z",
  payload: null,
  files: [],
  ...overrides,
});

let idCounter = 0;
async function addItem(store: OutboxStore, overrides: Partial<AddInput> = {}): Promise<OutboxItem> {
  idCounter += 1;
  return store.add(
    itemInput(`item-${idCounter}`, {
      createdAt: `2026-12-16T10:00:${String(idCounter % 60).padStart(2, "0")}Z`,
      payload: { note: `entry ${idCounter}` },
      ...overrides,
    }),
  );
}

function startedStore(disk: FakeDisk = fakeDisk()): OutboxStore {
  return outboxStoreFor(fakeFileStore(disk));
}

function runnerFor(
  store: OutboxStore,
  inspection: OutboxSender,
  options: { readonly userId?: string; readonly offline?: () => boolean } = {},
) {
  const timers = manualSchedule();
  const runner = createOutboxRunner({
    store,
    userId: options.userId ?? "user-a",
    tenantId: "tenant-1",
    senders: () => ({ inspection }),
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

async function kicked(...args: Parameters<typeof runnerFor>) {
  const run = runnerFor(...args);
  run.runner.kick();
  await settle();
  return run;
}

function sendingAll() {
  const sent: string[] = [];
  const sender: OutboxSender = async (item) => {
    sent.push(item.id);
    return "sent";
  };
  return { sent, sender };
}

const dispatchError = (code: string, httpStatus: number, message = "") => ({
  code,
  httpStatus,
  i18nKey: "x",
  message,
});

type LiveDispatcher = ReturnType<typeof createLiveDispatcher>;
type DispatchResult = Awaited<ReturnType<LiveDispatcher["write"] | LiveDispatcher["query"]>>;

const outcomeOfResult = (result: DispatchResult) =>
  result.isSuccess ? undefined : outboxOutcomeOfError(result.error);

type LiveFetch = NonNullable<Parameters<typeof createLiveDispatcher>[0]>["fetch"];
const liveDispatcher = (fetch: LiveFetch) =>
  createLiveDispatcher({ baseUrl: "https://example.test", fetch });

const failingRemoval = (disk: FakeDisk, failing: () => boolean) => {
  const base = fakeFileStore(disk);
  return {
    ...base,
    remove: async (name: string) => {
      if (failing() && name.startsWith("outbox-item-")) throw new Error("busy");
      return base.remove(name);
    },
  };
};

describe("outbox store", () => {
  test("writes the files first and the item last, and keeps it across a restart", async () => {
    const disk = fakeDisk();
    const store = startedStore(disk);
    await store.ready;
    const photo = { role: "photo", name: "a.jpg", mimeType: "image/jpeg" };
    const payload = { note: "garage level 2" };
    await store.add(
      itemInput("photo-1", { payload, files: [{ ...photo, uri: "file:///camera/a.jpg" }] }),
    );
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
        payload,
        files: [{ ...photo, storedName: "outbox-file-photo-1-0" }],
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
    const adding = store.add(
      itemInput("two-files", {
        files: [
          { role: "photo", name: "a.jpg", uri: "file:///a" },
          { role: "photo", name: "b.jpg", uri: "file:///b" },
        ],
      }),
    );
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
    const store = outboxStoreFor({
      ...fakeFileStore(disk),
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
    const store = startedStore();
    const newer = await addItem(store, { createdAt: "2026-12-16T11:00:00Z" });
    const older = await addItem(store, { createdAt: "2026-12-16T09:00:00Z" });
    const order: string[] = [];
    let inFlight = 0;
    let maxInFlight = 0;
    const { runner } = runnerFor(store, async (item) => {
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      order.push(item.id);
      await settle();
      inFlight -= 1;
      return "sent";
    });
    runner.kick();
    for (let round = 0; round < 5; round += 1) await settle();
    expect(order).toEqual([older.id, newer.id]);
    expect(maxInFlight).toBe(1);
    expect(store.snapshot()).toEqual([]);
  });

  test("a failed item does not hold back the next one", async () => {
    const store = startedStore();
    const first = await addItem(store);
    const second = await addItem(store);
    const sent: string[] = [];
    await kicked(store, async (item): Promise<OutboxSendOutcome> => {
      if (item.id === first.id) return { failed: "inspection.rejected" };
      sent.push(item.id);
      return "sent";
    });
    expect(sent).toEqual([second.id]);
    expect(store.snapshot()).toMatchObject([
      { id: first.id, state: "failed", errorKey: "inspection.rejected", attempts: 1 },
    ]);
  });

  test("a 5xx, a 429 and no network are tried again after 5, 15, 30 and 60 seconds, never failed", async () => {
    const store = startedStore();
    const item = await addItem(store);
    const answers: (() => Promise<OutboxSendOutcome>)[] = [
      async () => outboxOutcomeOfError(dispatchError("internal", 503, "down")),
      async () => outboxOutcomeOfError(dispatchError("rate", 429, "slow")),
      async () => {
        throw new NetworkUnreachableError("Network request failed");
      },
      async () => outboxOutcomeOfError(dispatchError("network_error", 0)),
      async () => "sent",
    ];
    let call = 0;
    const { runner, timers } = runnerFor(store, () => {
      const answer = answers[call];
      call += 1;
      if (answer === undefined) throw new Error("sent too often");
      return answer();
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

  test.each(["AbortError", "TimeoutError"])(
    "a request cut off by %s while the server hung is retried and says there is no connection",
    async (name) => {
      const store = startedStore();
      const item = await addItem(store);
      await kicked(store, async () => {
        throw new DOMException("The operation was aborted", name);
      });
      expect(store.snapshot()).toMatchObject([
        { id: item.id, state: "waiting", errorKey: "kumiko.native.outbox.error.noConnection" },
      ]);
    },
  );

  test("an oldest item that always hangs does not hold the younger ones back, and is listed as not sent after five cut-offs", async () => {
    const store = startedStore();
    const hanging = await addItem(store);
    const younger = await addItem(store);
    const sent: string[] = [];
    const { timers } = await kicked(store, async (item) => {
      if (item.id === hanging.id) throw new DOMException("timed out", "TimeoutError");
      sent.push(item.id);
      return "sent";
    });
    expect(sent).toEqual([younger.id]);
    expect(store.snapshot()).toMatchObject([{ id: hanging.id, state: "waiting", attempts: 1 }]);
    for (let attempt = 2; attempt <= 5; attempt += 1) {
      timers.fire();
      await settle();
    }
    const errorKey = "kumiko.native.outbox.error.gaveUp";
    expect(store.snapshot()).toMatchObject([
      { id: hanging.id, state: "failed", attempts: 5, errorKey },
    ]);
  });

  test("a write the dispatcher reports as aborted is a cut-off", async () => {
    const controller = new AbortController();
    const dispatcher = liveDispatcher(
      (_input, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () =>
            reject(new DOMException("The operation was aborted.", "AbortError")),
          );
        }),
    );
    const pending = dispatcher.write("demo:write:create", {}, { signal: controller.signal });
    controller.abort();
    expect(outcomeOfResult(await pending)).toEqual({ retry: true, cutOff: true });
  });

  test("a query the query timeout ended is a cut-off", async () => {
    let expire = (): void => {};
    const dispatcher = liveDispatcher(
      withQueryTimeout(() => new Promise<Response>(() => {}), {
        wait: (run) => {
          expire = run;
          return () => {};
        },
      }),
    );
    const pending = dispatcher.query("demo:query:list", {});
    expire();
    expect(outcomeOfResult(await pending)).toEqual({ retry: true, cutOff: true });
  });

  test("a fetch that fails on the network is still noNetwork", async () => {
    const dispatcher = liveDispatcher(async () => {
      throw new TypeError("Network request failed");
    });
    const result = await dispatcher.write("demo:write:create", {});
    expect(outcomeOfResult(result)).toEqual({ retry: true, noNetwork: true });
  });

  test("earlier network failures do not use up the cut-off limit", async () => {
    const store = startedStore();
    const item = await addItem(store);
    let calls = 0;
    const { timers } = await kicked(store, async () => {
      calls += 1;
      if (calls <= 4) throw new NetworkUnreachableError("offline");
      throw new DOMException("timed out", "TimeoutError");
    });
    for (let attempt = 2; attempt <= 5; attempt += 1) {
      timers.fire();
      await settle();
    }
    expect(store.snapshot()).toMatchObject([
      { id: item.id, state: "waiting", attempts: 5, cutOffs: 1 },
    ]);
  });

  test.each<[string, string, number, string | undefined]>([
    ["a 401 waits without a reason, the server did answer", "auth", 401, undefined],
    [
      "a server that answers 503 keeps the item waiting with its own reason",
      "internal",
      503,
      "kumiko.native.outbox.error.serverUnavailable",
    ],
  ])("%s", async (_name, code, status, errorKey) => {
    const store = startedStore();
    await addItem(store);
    await kicked(store, async () => outboxOutcomeOfError(dispatchError(code, status)));
    expect(store.snapshot()).toMatchObject([{ state: "waiting" }]);
    expect(store.snapshot()[0]?.errorKey).toBe(errorKey);
  });

  test("an item keeps the title it was queued with", async () => {
    const store = startedStore();
    const item = await store.add(itemInput("titled", { title: "Heizung ausgefallen" }));
    expect(item.title).toBe("Heizung ausgefallen");
  });

  test("a 4xx answer marks the item failed with the server's reason", () => {
    const error = { code: "invalid", httpStatus: 422, i18nKey: "inspection.invalid", message: "" };
    expect(outboxOutcomeOfError(error)).toEqual({ failed: "inspection.invalid" });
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
    const store = startedStore();
    const stuck = await addItem(store, { createdAt: "2026-12-16T08:00:00Z" });
    const younger = await addItem(store, { createdAt: "2026-12-16T09:00:00Z" });
    const calls: string[] = [];
    const { timers } = await kicked(store, async (item) => {
      calls.push(item.id);
      return item.id === stuck.id ? outboxOutcomeOfError(dispatchError("internal", 500)) : "sent";
    });
    expect(calls).toEqual([stuck.id, younger.id]);
    expect(store.snapshot()).toMatchObject([{ id: stuck.id, state: "waiting", attempts: 1 }]);
    expect(timers.delays).toEqual([5_000]);
  });

  test("no network ends the pass: the next items are not tried in vain", async () => {
    const store = startedStore();
    const first = await addItem(store, { createdAt: "2026-12-16T08:00:00Z" });
    await addItem(store, { createdAt: "2026-12-16T09:00:00Z" });
    const calls: string[] = [];
    const { timers } = await kicked(store, async (item) => {
      calls.push(item.id);
      throw new NetworkUnreachableError("Network request failed");
    });
    expect(calls).toEqual([first.id]);
    expect(timers.delays).toEqual([5_000]);
  });

  test("a TypeError from the sender's own code fails the item and the younger one is still sent", async () => {
    const store = startedStore();
    const broken = await addItem(store, { createdAt: "2026-12-16T08:00:00Z" });
    const younger = await addItem(store, { createdAt: "2026-12-16T09:00:00Z" });
    const sent: string[] = [];
    const { timers } = await kicked(store, async (item) => {
      if (item.id === broken.id) return Reflect.get(Reflect.get(item.payload as object, "x"), "y");
      sent.push(item.id);
      return "sent";
    });
    expect(sent).toEqual([younger.id]);
    expect(store.snapshot()).toMatchObject([{ id: broken.id, state: "failed" }]);
    expect(timers.delays).toEqual([]);
  });

  test("an item left on sending because the write back failed is tried again by the next pass", async () => {
    const base = fakeFileStore(fakeDisk());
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
    const { timers } = await kicked(store, async () => {
      calls += 1;
      return calls === 1 ? { retry: true } : "sent";
    });
    expect(store.snapshot()).toMatchObject([{ id: item.id, state: "sending" }]);
    expect(timers.pendingCount()).toBe(1);
    timers.fire();
    await settle();
    expect(calls).toBe(2);
    expect(store.snapshot()).toEqual([]);
  });

  test("an item a replaced runner puts back to waiting is sent by the current runner without another trigger", async () => {
    const store = startedStore();
    await addItem(store);
    let finishFirstSend: (outcome: OutboxSendOutcome) => void = () => {};
    const replaced = await kicked(
      store,
      () =>
        new Promise<OutboxSendOutcome>((resolve) => {
          finishFirstSend = resolve;
        }),
    );
    replaced.runner.stop();
    const current = sendingAll();
    await kicked(store, current.sender);
    expect(current.sent).toEqual([]);
    finishFirstSend({ retry: true });
    await settle();
    expect(current.sent).toHaveLength(1);
    expect(store.snapshot()).toEqual([]);
  });

  test("a sent item whose removal failed is removed on the next pass, never sent again", async () => {
    const disk = fakeDisk();
    let failRemoval = true;
    const store = outboxStoreFor(failingRemoval(disk, () => failRemoval));
    const item = await addItem(store);
    const { sent, sender } = sendingAll();
    const { runner } = await kicked(store, sender);
    expect(store.snapshot().map((each) => each.id)).toEqual([item.id]);

    failRemoval = false;
    runner.kick();
    await settle();
    expect(sent).toHaveLength(1);
    expect(store.snapshot()).toEqual([]);
    expect(disk.files.has(`outbox-item-${item.id}.json`)).toBe(false);
  });

  test("a sent item still on sending is removed even when writes fail, never put back to waiting", async () => {
    let failRemoval = true;
    const base = failingRemoval(fakeDisk(), () => failRemoval);
    const store = outboxStoreFor({
      ...base,
      writeText: async (name, text) => {
        if (!failRemoval && text.includes('"state":"waiting"')) throw new Error("disk full");
        return base.writeText(name, text);
      },
    });
    const item = await addItem(store);
    const { sent, sender } = sendingAll();
    const { runner } = await kicked(store, sender);
    expect(store.snapshot()).toMatchObject([{ id: item.id, state: "sending" }]);

    failRemoval = false;
    runner.kick();
    await settle();
    expect(sent).toHaveLength(1);
    expect(store.snapshot()).toEqual([]);
  });

  test("an item of another tenant is never sent; one without tenant belongs to the person", async () => {
    const store = startedStore();
    const otherTenant = await addItem(store, { tenantId: "tenant-2" });
    const olderServer = await addItem(store, { tenantId: undefined });
    const { sent, sender } = sendingAll();
    await kicked(store, sender);
    expect(sent).toEqual([olderServer.id]);
    expect(store.snapshot().map((each) => each.id)).toEqual([otherTenant.id]);
  });

  test("offline nothing is sent and no timer runs; the next kick sends", async () => {
    const store = startedStore();
    await addItem(store);
    let offline = true;
    const { sent, sender } = sendingAll();
    const { runner, timers } = await kicked(store, sender, { offline: () => offline });
    expect(sent).toHaveLength(0);
    expect(timers.pendingCount()).toBe(0);
    offline = false;
    runner.kick({ resetBackoff: true });
    await settle();
    expect(sent).toHaveLength(1);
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
    const first = await kicked(store, sender);
    first.runner.stop();

    networkDropsAfterUpload = false;
    const restarted = startedStore(disk);
    await kicked(restarted, sender);
    expect(uploads).toHaveLength(1);
    expect(writes).toHaveLength(1);
    expect(restarted.snapshot()).toEqual([]);
  });

  test("another user's items are never sent", async () => {
    const store = startedStore();
    const mine = await addItem(store, { userId: "user-a" });
    const theirs = await addItem(store, { userId: "user-b" });
    const { sent, sender } = sendingAll();
    await kicked(store, sender, { userId: "user-b" });
    expect(sent).toEqual([theirs.id]);
    expect(store.snapshot().map((item) => item.id)).toEqual([mine.id]);
  });
});
