import { propertyOf } from "@cosmicdrift/kumiko-types/type-guards";
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { AppState } from "react-native";
import type { Dispatcher } from "../../headless/index.ts";
import type { NativeFileServer } from "../file-server.ts";
import { scheduleWithTimeout } from "../schedule-with-timeout.ts";
import type { NativeFileStore, NativeNetwork } from "../system-controls.ts";
import {
  createOutboxRunner,
  type OutboxRunner,
  type OutboxSchedule,
  type OutboxSender,
} from "./outbox-runner.ts";
import {
  isOutboxItemOf,
  type OutboxFileInput,
  type OutboxItem,
  outboxStoreFor,
} from "./outbox-store.ts";

/** Thrown by `enqueue` when the binding has no `fileStore`; the app then sends directly. */
export class OutboxUnavailableError extends Error {
  constructor() {
    super("The outbox needs fileStore in the system controls; send directly instead.");
    this.name = "OutboxUnavailableError";
  }
}

export type OutboxEnqueueInput = {
  /** Picks the sender in `outboxSenders`; the list of waiting items shows it through the translation. */
  readonly kind: string;
  /** What the entry is about, e.g. the start of a message with the flat; shown in the list of unsent entries instead of the kind. */
  readonly title?: string;
  /** Must survive JSON. */
  readonly payload: unknown;
  readonly files?: readonly OutboxFileInput[];
};

export type Outbox = {
  /** The signed-in user's items, oldest first; updates live. */
  readonly items: readonly OutboxItem[];
  /** Resolves once the item and its files are stored durably: from then on the app may say "saved". */
  readonly enqueue: (input: OutboxEnqueueInput) => Promise<OutboxItem>;
  /** Puts a failed item back in line and tries at once. */
  readonly retry: (id: string) => Promise<void>;
  readonly discard: (id: string) => Promise<void>;
};

type OutboxState = Outbox & {
  /** Undefined when the binding has no `network` or has not answered yet. */
  readonly online: boolean | undefined;
  readonly discardAll: () => Promise<void>;
};

const NO_ITEMS: readonly OutboxItem[] = [];

const UNAVAILABLE_OUTBOX: OutboxState = {
  items: NO_ITEMS,
  enqueue: () => Promise.reject(new OutboxUnavailableError()),
  retry: async () => undefined,
  discard: async () => undefined,
  online: undefined,
  discardAll: async () => undefined,
};

const OutboxContext = createContext<OutboxState>(UNAVAILABLE_OUTBOX);

export function useOutbox(): Outbox {
  return useContext(OutboxContext);
}

export function useOutboxState(): OutboxState {
  return useContext(OutboxContext);
}

const UUID_TEMPLATE = "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx";

// Hermes has no crypto.randomUUID without a polyfill; the id is a record id and idempotency key, not a secret.
export function newOutboxId(): string {
  const webCrypto = propertyOf(globalThis, "crypto");
  const randomUUID = propertyOf(webCrypto, "randomUUID");
  if (typeof randomUUID === "function") {
    const id: unknown = Reflect.apply(randomUUID, webCrypto, []);
    if (typeof id === "string") return id;
  }
  return UUID_TEMPLATE.replace(/[xy]/g, (slot) => {
    const random = Math.floor(Math.random() * 16);
    return (slot === "x" ? random : (random % 4) + 8).toString(16);
  });
}

function subscribeNothing(): () => void {
  return () => undefined;
}

function noSnapshot(): readonly OutboxItem[] {
  return NO_ITEMS;
}

function useNetworkOnline(network: NativeNetwork | undefined): boolean | undefined {
  const [online, setOnline] = useState<boolean | undefined>(undefined);
  useEffect(() => {
    if (network === undefined) return;
    let active = true;
    let heardChange = false;
    void network
      .isOnline()
      .then((value) => {
        if (active && !heardChange) setOnline(value);
      })
      .catch(() => undefined);
    const stop = network.subscribe((value) => {
      heardChange = true;
      setOnline(value);
    });
    return () => {
      active = false;
      stop();
    };
  }, [network]);
  return online;
}

function useLatest<T>(value: T): { readonly current: T } {
  const ref = useRef(value);
  ref.current = value;
  return ref;
}

export type OutboxProviderProps = {
  readonly userId: string;
  /** Tenant of the session; entries of another tenant are never shown or sent. */
  readonly tenantId: string | undefined;
  readonly senders: Readonly<Record<string, OutboxSender>> | undefined;
  readonly dispatcher: Dispatcher;
  readonly fileServer: NativeFileServer;
  readonly fileStore: NativeFileStore | undefined;
  readonly network: NativeNetwork | undefined;
  readonly now?: () => number;
  readonly schedule?: OutboxSchedule;
  readonly children: ReactNode;
};

const NO_SENDERS: Readonly<Record<string, OutboxSender>> = {};

export function OutboxProvider({
  userId,
  tenantId,
  senders,
  dispatcher,
  fileServer,
  fileStore,
  network,
  now = Date.now,
  schedule = scheduleWithTimeout,
  children,
}: OutboxProviderProps): ReactNode {
  const store = useMemo(
    () => (fileStore === undefined ? undefined : outboxStoreFor(fileStore)),
    [fileStore],
  );
  const online = useNetworkOnline(network);
  const onlineRef = useLatest(online);
  const sendersRef = useLatest(senders ?? NO_SENDERS);
  const sendContextRef = useLatest({ dispatcher, fileServer });
  const nowRef = useLatest(now);
  const runnerRef = useRef<OutboxRunner | undefined>(undefined);

  // Mounting is the sign-in: the runner starts with whatever this user left waiting.
  useEffect(() => {
    if (store === undefined) return;
    const runner = createOutboxRunner({
      store,
      userId,
      tenantId,
      senders: () => sendersRef.current,
      sendContext: () => sendContextRef.current,
      isOffline: () => onlineRef.current === false,
      schedule,
    });
    runnerRef.current = runner;
    runner.kick();
    const foreground = AppState.addEventListener("change", (state) => {
      if (state === "active") runner.kick();
    });
    return () => {
      foreground.remove();
      runner.stop();
      runnerRef.current = undefined;
    };
  }, [store, userId, tenantId, schedule, sendersRef, sendContextRef, onlineRef]);

  const wasOnline = useRef(online);
  useEffect(() => {
    if (online === true && wasOnline.current !== true)
      runnerRef.current?.kick({ resetBackoff: true });
    wasOnline.current = online;
  }, [online]);

  const everything = useSyncExternalStore(
    store?.subscribe ?? subscribeNothing,
    store?.snapshot ?? noSnapshot,
  );
  const items = useMemo(
    () => everything.filter((item) => isOutboxItemOf(item, userId, tenantId)),
    [everything, userId, tenantId],
  );

  const enqueue = useCallback(
    async (input: OutboxEnqueueInput): Promise<OutboxItem> => {
      if (store === undefined) throw new OutboxUnavailableError();
      const item = await store.add({
        id: newOutboxId(),
        kind: input.kind,
        ...(input.title !== undefined && { title: input.title }),
        userId,
        tenantId,
        createdAt: new Date(nowRef.current()).toISOString(),
        payload: input.payload,
        files: input.files ?? [],
      });
      runnerRef.current?.kick();
      return item;
    },
    [store, userId, tenantId, nowRef],
  );

  const retry = useCallback(
    async (id: string): Promise<void> => {
      if (store === undefined) return;
      const item = store.snapshot().find((candidate) => candidate.id === id);
      if (item === undefined || !isOutboxItemOf(item, userId, tenantId)) return;
      if (item.unreadable === true) await store.reread(id);
      else {
        await store.update(id, ({ errorKey: _errorKey, cutOffs: _cutOffs, ...current }) => ({
          ...current,
          state: "waiting",
          attempts: 0,
        }));
      }
      runnerRef.current?.kick({ resetBackoff: true });
    },
    [store, userId, tenantId],
  );

  const discard = useCallback(
    async (id: string): Promise<void> => {
      const item = store?.snapshot().find((candidate) => candidate.id === id);
      if (store === undefined || item === undefined || !isOutboxItemOf(item, userId, tenantId))
        return;
      await store.remove(id);
    },
    [store, userId, tenantId],
  );

  const discardAll = useCallback(async (): Promise<void> => {
    if (store === undefined) return;
    for (const item of store.snapshot()) {
      if (isOutboxItemOf(item, userId, tenantId)) await store.remove(item.id);
    }
  }, [store, userId, tenantId]);

  const value = useMemo(
    () => ({ items, enqueue, retry, discard, discardAll, online }),
    [items, enqueue, retry, discard, discardAll, online],
  );
  return <OutboxContext value={value}>{children}</OutboxContext>;
}
