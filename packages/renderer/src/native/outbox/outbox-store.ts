import { compareByCodepoint } from "@cosmicdrift/kumiko-types/compare-by-codepoint";
import { isOneOf, isPlainObject } from "@cosmicdrift/kumiko-types/type-guards";
import { rendererWarn } from "../../dev-console.ts";
import type { DeviceFile, NativeFileStore } from "../system-controls.ts";

const OUTBOX_ITEM_STATES = ["waiting", "sending", "failed"] as const;
export type OutboxItemState = (typeof OUTBOX_ITEM_STATES)[number];

export const OUTBOX_UNREADABLE_KEY = "kumiko.native.outbox.error.unreadable";

export type OutboxFile = {
  readonly role: string;
  readonly name: string;
  readonly mimeType?: string;
  /** Name of the copy in the file store. */
  readonly storedName: string;
};

export type OutboxItem = {
  /** Made on the device when the user finished; senders use it as idempotency key and record id. */
  readonly id: string;
  /** Picks the sender. */
  readonly kind: string;
  /** What the entry is about, written by the app; the list of unsent entries shows it instead of the kind. */
  readonly title?: string;
  readonly userId: string;
  /** Tenant of the session that captured it; absent when the server did not name one. */
  readonly tenantId?: string;
  /** ISO timestamp. */
  readonly createdAt: string;
  /** JSON as given to `enqueue`. */
  readonly payload: unknown;
  readonly files: readonly OutboxFile[];
  /** JSON a sender stored with `saveProgress`; null before the first call. */
  readonly progress: unknown;
  readonly state: OutboxItemState;
  readonly attempts: number;
  /** Cut-off requests in a row; absent means none. */
  readonly cutOffs?: number;
  /** Translation key of the reason an item has not gone out: the final one of a failed item, or the temporary one of a waiting item. */
  readonly errorKey?: string;
  /** The item file could not be read; it is kept and shown as failed, never sent. */
  readonly unreadable?: true;
};

export type OutboxFileInput = {
  readonly role: string;
  readonly name: string;
  readonly mimeType?: string;
  /** A device file, e.g. from `pickImage` or a recording; it is copied into the file store. */
  readonly uri: string;
};

export type OutboxStore = {
  /** Settles once leftovers of an interrupted run are cleaned up. */
  readonly ready: Promise<void>;
  readonly snapshot: () => readonly OutboxItem[];
  readonly subscribe: (listener: () => void) => () => void;
  /** Resolves when the item and all its files are durable. */
  readonly add: (item: {
    readonly id: string;
    readonly kind: string;
    readonly title?: string;
    readonly userId: string;
    readonly tenantId: string | undefined;
    readonly createdAt: string;
    readonly payload: unknown;
    readonly files: readonly OutboxFileInput[];
  }) => Promise<OutboxItem>;
  /** No write when the item is gone, so a late update never brings a removed item back. */
  readonly update: (
    id: string,
    change: (item: OutboxItem) => OutboxItem,
  ) => Promise<OutboxItem | undefined>;
  readonly remove: (id: string) => Promise<void>;
  /** Removes an item the server has; if that fails, `removeSent` retries it and it is never sent again in this run of the app. */
  readonly removeSent: (id: string) => Promise<void>;
  /** Ids that were sent but could not be removed yet. */
  readonly isSent: (id: string) => boolean;
  /** Reads an unreadable item file again. */
  readonly reread: (id: string) => Promise<void>;
  readonly storedFile: (file: OutboxFile) => Promise<DeviceFile | undefined>;
};

const ITEM_PREFIX = "outbox-item-";
const ITEM_SUFFIX = ".json";
const FILE_PREFIX = "outbox-file-";

function itemNameOf(id: string): string {
  return `${ITEM_PREFIX}${id}${ITEM_SUFFIX}`;
}

function storedFileNameOf(id: string, index: number): string {
  return `${FILE_PREFIX}${id}-${index}`;
}

function idOfItemName(name: string): string | undefined {
  return name.startsWith(ITEM_PREFIX) && name.endsWith(ITEM_SUFFIX)
    ? name.slice(ITEM_PREFIX.length, -ITEM_SUFFIX.length)
    : undefined;
}

function idOfStoredFileName(name: string): string | undefined {
  if (!name.startsWith(FILE_PREFIX)) return undefined;
  const rest = name.slice(FILE_PREFIX.length);
  const lastDash = rest.lastIndexOf("-");
  return lastDash > 0 ? rest.slice(0, lastDash) : undefined;
}

function isOutboxFile(value: unknown): value is OutboxFile {
  return (
    isPlainObject(value) &&
    typeof value["role"] === "string" &&
    typeof value["name"] === "string" &&
    typeof value["storedName"] === "string" &&
    (value["mimeType"] === undefined || typeof value["mimeType"] === "string")
  );
}

function isOptionalString(value: unknown): boolean {
  return value === undefined || typeof value === "string";
}

function hasSendState(value: Readonly<Record<string, unknown>>): boolean {
  return (
    isOneOf(OUTBOX_ITEM_STATES, value["state"]) &&
    typeof value["attempts"] === "number" &&
    (value["cutOffs"] === undefined || typeof value["cutOffs"] === "number") &&
    isOptionalString(value["errorKey"])
  );
}

function isOutboxItem(value: unknown): value is OutboxItem {
  return (
    isPlainObject(value) &&
    typeof value["id"] === "string" &&
    typeof value["kind"] === "string" &&
    isOptionalString(value["title"]) &&
    typeof value["userId"] === "string" &&
    isOptionalString(value["tenantId"]) &&
    typeof value["createdAt"] === "string" &&
    "payload" in value &&
    Array.isArray(value["files"]) &&
    value["files"].every(isOutboxFile) &&
    hasSendState(value)
  );
}

function stringField(value: unknown, key: string): string {
  const field = isPlainObject(value) ? value[key] : undefined;
  return typeof field === "string" ? field : "";
}

function parseJson(text: string | undefined): unknown {
  if (text === undefined) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    // skip: a broken file is reported as unreadable by the caller
    return undefined;
  }
}

function unreadableItem(id: string, parsed: unknown): OutboxItem {
  return {
    id,
    kind: stringField(parsed, "kind"),
    userId: stringField(parsed, "userId"),
    createdAt: stringField(parsed, "createdAt"),
    payload: null,
    files: [],
    progress: null,
    state: "failed",
    attempts: 0,
    errorKey: OUTBOX_UNREADABLE_KEY,
    unreadable: true,
  };
}

async function readItem(fileStore: NativeFileStore, id: string): Promise<OutboxItem> {
  let text: string | undefined;
  try {
    text = await fileStore.readText(itemNameOf(id));
  } catch (error) {
    rendererWarn(`[kumiko] outbox item ${id} could not be read`, error);
  }
  const parsed = parseJson(text);
  if (isOutboxItem(parsed) && parsed.id === id)
    return { ...parsed, progress: parsed.progress ?? null };
  rendererWarn(`[kumiko] outbox item ${id} is unreadable; it is kept and shown as failed`);
  return unreadableItem(id, parsed);
}

// Durable write that hands back what a later start would read, so a sender sees the same item before and after a restart.
async function writeItem(fileStore: NativeFileStore, item: OutboxItem): Promise<OutboxItem> {
  const { unreadable: _unreadable, ...stored } = item;
  const text = JSON.stringify(stored);
  await fileStore.writeText(itemNameOf(item.id), text);
  const parsed = parseJson(text);
  if (!isOutboxItem(parsed)) throw new Error(`outbox item ${item.id} is not JSON`);
  return parsed;
}

function byAge(a: OutboxItem, b: OutboxItem): number {
  if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? -1 : 1;
  return compareByCodepoint(a.id, b.id);
}

function createOutboxStore(fileStore: NativeFileStore): OutboxStore {
  const items = new Map<string, OutboxItem>();
  const listeners = new Set<() => void>();
  let snapshot: readonly OutboxItem[] = [];
  const sentIds = new Set<string>();
  // One write at a time: an update racing a removal could otherwise write the removed item back.
  let queue: Promise<unknown> = Promise.resolve();
  function serial<T>(task: () => Promise<T>): Promise<T> {
    const run = queue.then(task);
    queue = run.catch(() => undefined);
    return run;
  }
  function publish(): void {
    snapshot = [...items.values()].sort(byAge);
    for (const listener of listeners) listener();
  }

  // Still waiting in memory when the write fails: the entry is sent anyway and rewritten by its next update.
  async function releaseSending(item: OutboxItem): Promise<OutboxItem> {
    try {
      return await writeItem(fileStore, { ...item, state: "waiting" });
    } catch (error) {
      rendererWarn(`[kumiko] outbox item ${item.id} could not be reset to waiting`, error);
      return { ...item, state: "waiting" };
    }
  }

  async function loadAndCleanUp(): Promise<void> {
    const names = await fileStore.list();
    for (const name of names) {
      const id = idOfItemName(name);
      if (id === undefined) continue;
      const item = await readItem(fileStore, id);
      // A "sending" left behind means the app stopped mid-send; the sender's saved progress decides what is repeated.
      items.set(id, item.state === "sending" ? await releaseSending(item) : item);
    }
    // Published before the clean-up: a failing removal must not hide the items that did load.
    publish();
    for (const name of names) {
      const id = idOfStoredFileName(name);
      if (id === undefined || items.has(id)) continue;
      await fileStore.remove(name).catch((error: unknown) => {
        rendererWarn(`[kumiko] orphaned outbox file ${name} could not be removed`, error);
      });
    }
  }

  // The item goes first: files without an item are cleaned up at the next start, the reverse would break an item.
  async function removeNow(id: string): Promise<void> {
    await fileStore.remove(itemNameOf(id));
    items.delete(id);
    sentIds.delete(id);
    publish();
    for (const name of await fileStore.list()) {
      if (idOfStoredFileName(name) === id) await fileStore.remove(name);
    }
  }

  const ready = serial(loadAndCleanUp);
  ready.catch((error: unknown) => rendererWarn("[kumiko] outbox could not be loaded", error));

  return {
    ready,
    snapshot: () => snapshot,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    add: (input) =>
      serial(async () => {
        const files: OutboxFile[] = [];
        try {
          for (const [index, file] of input.files.entries()) {
            const storedName = storedFileNameOf(input.id, index);
            await fileStore.importFile(storedName, file.uri);
            files.push({
              role: file.role,
              name: file.name,
              ...(file.mimeType !== undefined && { mimeType: file.mimeType }),
              storedName,
            });
          }
          // The item goes last, so it never points to a file that is not there yet.
          const item = await writeItem(fileStore, {
            id: input.id,
            kind: input.kind,
            ...(input.title !== undefined && { title: input.title }),
            userId: input.userId,
            ...(input.tenantId !== undefined && { tenantId: input.tenantId }),
            createdAt: input.createdAt,
            payload: input.payload ?? null,
            files,
            progress: null,
            state: "waiting",
            attempts: 0,
          });
          items.set(item.id, item);
          publish();
          return item;
        } catch (error) {
          for (const file of files) await fileStore.remove(file.storedName).catch(() => undefined);
          throw error;
        }
      }),
    update: (id, change) =>
      serial(async () => {
        const current = items.get(id);
        if (current === undefined || current.unreadable === true) return current;
        const next = await writeItem(fileStore, change(current));
        items.set(id, next);
        publish();
        return next;
      }),
    remove: (id) => serial(() => removeNow(id)),
    removeSent: (id) =>
      serial(async () => {
        sentIds.add(id);
        try {
          await removeNow(id);
        } catch (error) {
          rendererWarn(`[kumiko] sent outbox item ${id} could not be removed; trying again`, error);
        }
      }),
    isSent: (id) => sentIds.has(id),
    reread: (id) =>
      serial(async () => {
        if (items.get(id)?.unreadable !== true) return;
        items.set(id, await readItem(fileStore, id));
        publish();
      }),
    storedFile: (file) => fileStore.fileFor(file.storedName),
  };
}

// One store per file store for the whole process: the start-up cleanup must not run while another mount writes an item.
const storesByFileStore = new WeakMap<NativeFileStore, OutboxStore>();

export function outboxStoreFor(fileStore: NativeFileStore): OutboxStore {
  const known = storesByFileStore.get(fileStore);
  if (known !== undefined) return known;
  const created = createOutboxStore(fileStore);
  storesByFileStore.set(fileStore, created);
  return created;
}

/**
 * Items of this person in this tenant; one without a tenant (older server) belongs to the person.
 * An unreadable one without a known owner shows to whoever is signed in, so it can be deleted.
 */
export function isOutboxItemOf(
  item: OutboxItem,
  userId: string,
  tenantId: string | undefined,
): boolean {
  if (item.unreadable === true && item.userId === "") return true;
  return item.userId === userId && (item.tenantId === undefined || item.tenantId === tenantId);
}
