import { toKebab } from "@cosmicdrift/kumiko-types/kebab-case";
import { SEARCH_INDEXED_EVENT_TYPE } from "@cosmicdrift/kumiko-types/search-indexed-event-type";
import { tenantChannel } from "../engine/constants.ts";
import { createAnonymousUser } from "../engine/system-user.ts";
import type { Registry, SessionUser, TenantId } from "../engine/types/index.ts";
import { stringifyJson } from "../utils/safe-json.ts";
import { requestContext } from "./request-context.ts";
import type { SseBroker, SseEvent } from "./sse-broker.ts";

// A burst of signals (one write touches several entities) is answered by one computation.
export const SHARED_ANSWER_COALESCE_MS = 50;
// Start-to-start spacing of two computations of one (tenant, query) under a sustained stream of changes.
export const SHARED_ANSWER_MIN_INTERVAL_MS = 1_000;
// After this the frame goes out without data and each browser fetches the answer itself.
export const SHARED_ANSWER_TIMEOUT_MS = 5_000;
export const SHARED_ANSWER_MAX_BYTES = 512 * 1024;
export const SSE_MAX_SHARED_ANSWERS_PER_CONNECTION = 5;

const SHARED_ANSWER_HANDLER = "sse-shared-answer";

export function sharedAnswerFrameName(query: string): string {
  return `answer:${query}`;
}

export type SharedAnswerSink = (frameName: string, body: string) => void;

export type SharedAnswers = {
  isAllowed(query: string): boolean;
  // Returns the detach function; state of a (tenant, query) is dropped when its last sink detaches.
  attach(tenantId: TenantId, queries: readonly string[], sink: SharedAnswerSink): () => void;
  watchedKeyCount(): number;
};

export type SharedAnswersOptions = {
  readonly registry: Registry;
  readonly broker: SseBroker;
  readonly query: (type: string, payload: unknown, user: SessionUser) => Promise<unknown>;
  readonly now?: () => number;
  // Returns the cancel function.
  readonly schedule?: (fn: () => void, ms: number) => () => void;
  readonly coalesceMs?: number;
  readonly minIntervalMs?: number;
  readonly timeoutMs?: number;
  readonly maxBytes?: number;
};

export type SharedAnswerRequest =
  | { readonly ok: true; readonly queries: readonly string[] }
  | { readonly ok: false };

// One refusal for every cause, so the response never tells which queries exist.
export function parseSharedAnswerRequest(
  raw: string | undefined,
  sharedAnswers: SharedAnswers | undefined,
): SharedAnswerRequest {
  if (raw === undefined) return { ok: true, queries: [] };
  const names = raw.split(",").map((name) => name.trim());
  const unique = [...new Set(names)];
  if (
    sharedAnswers === undefined ||
    unique.length > SSE_MAX_SHARED_ANSWERS_PER_CONNECTION ||
    !unique.every((name) => name !== "" && sharedAnswers.isAllowed(name))
  ) {
    return { ok: false };
  }
  return { ok: true, queries: unique };
}

// Entity frames are named by the entity as written or kebab-cased, so both spellings trigger.
function triggerNamesOf(registry: Registry, queryName: string): ReadonlySet<string> {
  const handler = registry.getQueryHandler(queryName);
  const names = new Set<string>();
  const add = (name: string) => {
    names.add(name);
    names.add(toKebab(name));
  };
  for (const name of handler?.liveEntities ?? []) add(name);
  for (const name of handler?.liveSources ?? []) add(name);
  const ownEntity = registry.getHandlerEntity(queryName);
  if (ownEntity !== undefined) add(ownEntity);
  return names;
}

export function collectSharedAnswerQueries(
  registry: Registry,
): ReadonlyMap<string, ReadonlySet<string>> {
  const queries = new Map<string, ReadonlySet<string>>();
  for (const [queryName, handler] of registry.getAllQueryHandlers()) {
    if (handler.sharedAnswer === true) queries.set(queryName, triggerNamesOf(registry, queryName));
  }
  return queries;
}

type KeyState = {
  readonly queryName: string;
  readonly sinks: Set<SharedAnswerSink>;
  // Attached since the last frame: what they loaded themselves may be older or newer than lastBody.
  readonly newSinks: Set<SharedAnswerSink>;
  cancelTimer: (() => void) | undefined;
  running: boolean;
  signalledDuringRun: boolean;
  closed: boolean;
  lastStartedAt: number | undefined;
  lastBody: string | undefined;
};

type TenantState = {
  readonly keys: Map<string, KeyState>;
  clientId: string;
};

function defaultSchedule(fn: () => void, ms: number): () => void {
  const timer = setTimeout(fn, ms);
  return () => clearTimeout(timer);
}

export function createSharedAnswers(options: SharedAnswersOptions): SharedAnswers {
  const queries = collectSharedAnswerQueries(options.registry);
  const now = options.now ?? Date.now;
  const schedule = options.schedule ?? defaultSchedule;
  const coalesceMs = options.coalesceMs ?? SHARED_ANSWER_COALESCE_MS;
  const minIntervalMs = options.minIntervalMs ?? SHARED_ANSWER_MIN_INTERVAL_MS;
  const timeoutMs = options.timeoutMs ?? SHARED_ANSWER_TIMEOUT_MS;
  const maxBytes = options.maxBytes ?? SHARED_ANSWER_MAX_BYTES;

  const queriesByTrigger = new Map<string, string[]>();
  for (const [queryName, triggers] of queries) {
    for (const trigger of triggers) {
      queriesByTrigger.set(trigger, [...(queriesByTrigger.get(trigger) ?? []), queryName]);
    }
  }

  const tenants = new Map<string, TenantState>();

  const withoutData = (queryName: string): string => stringifyJson({ query: queryName });

  const computeBody = async (tenantId: TenantId, queryName: string): Promise<string> => {
    const abort = new AbortController();
    let cancelTimeout: (() => void) | undefined;
    const timedOut = new Promise<"timeout">((resolve) => {
      cancelTimeout = schedule(() => {
        abort.abort();
        resolve("timeout");
      }, timeoutMs);
    });
    try {
      const requestId = requestContext.generateId();
      // Own scope without an IP: per-IP limits skip, so neither a visitor's budget nor the limit itself is touched.
      const outcome = await Promise.race([
        requestContext.run(
          {
            requestId,
            correlationId: requestId,
            handler: SHARED_ANSWER_HANDLER,
            tenantId,
            signal: abort.signal,
          },
          () => options.query(queryName, {}, createAnonymousUser(tenantId)),
        ),
        timedOut,
      ]);
      if (outcome === "timeout") return withoutData(queryName);
      const body = stringifyJson({ query: queryName, data: outcome });
      return Buffer.byteLength(body) > maxBytes ? withoutData(queryName) : body;
    } catch {
      // skip: a failed computation only costs the pushed answer, browsers fetch it themselves
      return withoutData(queryName);
    } finally {
      cancelTimeout?.();
    }
  };

  const publish = (key: KeyState, body: string): void => {
    // A frame without data asks the browser to load, so it is never a repetition of the last one.
    const isRepetition = body === key.lastBody && body !== withoutData(key.queryName);
    const audience = [...(isRepetition ? key.newSinks : key.sinks)];
    key.lastBody = body;
    key.newSinks.clear();
    const frameName = sharedAnswerFrameName(key.queryName);
    for (const sink of audience) {
      try {
        sink(frameName, body);
      } catch {
        // skip: one broken connection must not stop the others
      }
    }
  };

  const onSignal = (tenantId: TenantId, key: KeyState): void => {
    if (key.closed) return;
    if (key.running) {
      key.signalledDuringRun = true;
      return;
    }
    // skip: a run is already scheduled and will see this change
    if (key.cancelTimer !== undefined) return;
    const sinceLastStart = key.lastStartedAt === undefined ? Infinity : now() - key.lastStartedAt;
    const wait = Math.max(coalesceMs, minIntervalMs - sinceLastStart);
    key.cancelTimer = schedule(() => {
      key.cancelTimer = undefined;
      void run(tenantId, key);
    }, wait);
  };

  const run = async (tenantId: TenantId, key: KeyState): Promise<void> => {
    key.running = true;
    key.signalledDuringRun = false;
    key.lastStartedAt = now();
    const body = await computeBody(tenantId, key.queryName);
    key.running = false;
    if (key.closed) return;
    publish(key, body);
    if (key.signalledDuringRun) onSignal(tenantId, key);
  };

  const handleEvent = (tenantId: TenantId, tenant: TenantState, event: SseEvent): void => {
    const aggregateType = event.data["aggregateType"];
    // skip: the search index changes after the entity, which already asked for a new answer
    if (event.type === SEARCH_INDEXED_EVENT_TYPE) return;
    if (typeof aggregateType !== "string") return;
    for (const queryName of queriesByTrigger.get(aggregateType) ?? []) {
      const key = tenant.keys.get(queryName);
      if (key !== undefined) onSignal(tenantId, key);
    }
  };

  return {
    isAllowed: (query) => queries.has(query),
    watchedKeyCount: () => [...tenants.values()].reduce((sum, t) => sum + t.keys.size, 0),
    attach(tenantId, queryNames, sink) {
      let tenant = tenants.get(tenantId);
      if (tenant === undefined) {
        const created: TenantState = { keys: new Map(), clientId: "" };
        created.clientId = options.broker.addClient(
          tenantChannel(tenantId),
          (event) => {
            try {
              handleEvent(tenantId, created, event);
            } catch {
              // skip: the broker loops over all clients, a failure here must not stop them
            }
          },
          () => {},
        );
        tenants.set(tenantId, created);
        tenant = created;
      }
      const attached = tenant;
      for (const queryName of queryNames) {
        let key = attached.keys.get(queryName);
        if (key === undefined) {
          key = {
            queryName,
            sinks: new Set(),
            newSinks: new Set(),
            cancelTimer: undefined,
            running: false,
            signalledDuringRun: false,
            closed: false,
            lastStartedAt: undefined,
            lastBody: undefined,
          };
          attached.keys.set(queryName, key);
        }
        key.sinks.add(sink);
        key.newSinks.add(sink);
      }
      let detached = false;
      return () => {
        // skip: the route releases from onAbort and its finally block
        if (detached) return;
        detached = true;
        for (const queryName of queryNames) {
          const key = attached.keys.get(queryName);
          if (key === undefined) continue;
          key.sinks.delete(sink);
          key.newSinks.delete(sink);
          if (key.sinks.size > 0) continue;
          key.closed = true;
          key.cancelTimer?.();
          key.cancelTimer = undefined;
          attached.keys.delete(queryName);
        }
        if (attached.keys.size === 0 && tenants.get(tenantId) === attached) {
          options.broker.removeClient(tenantChannel(tenantId), attached.clientId);
          tenants.delete(tenantId);
        }
      };
    },
  };
}
