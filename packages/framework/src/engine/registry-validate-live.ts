import { declaredRateLimitOptions, type RateLimitOption } from "@cosmicdrift/kumiko-types/handlers";
import { hasAccess } from "./access.ts";
import type { RegistryState } from "./registry-state.ts";
import { ANONYMOUS_ROLE } from "./system-user.ts";

// Folded into liveEntities/liveSources here, so every reader of the registry sees one list.
export function resolveLiveIfMounted(state: RegistryState): void {
  for (const [handlerQn, handler] of state.queryHandlerMap) {
    const { liveIfMounted, ...rest } = handler;
    if (liveIfMounted === undefined) continue;
    const entities = liveIfMounted.filter((name) => state.entityMap.has(name));
    const sources = liveIfMounted.filter((name) => isLiveSource(state, name));
    state.queryHandlerMap.set(handlerQn, {
      ...rest,
      liveEntities: [...new Set([...(handler.liveEntities ?? []), ...entities])],
      liveSources: [...new Set([...(handler.liveSources ?? []), ...sources])],
    });
  }
}

// A stream without an entity (a subscription, a payment) feeds inline projections; its events
// already signal under the stream's aggregate type, so that type is a name a query may listen to.
function isProjectedStream(state: RegistryState, name: string): boolean {
  if (state.entityMap.has(name)) return false;
  return [...state.projectionMap.values()].some(({ source }) => [source].flat().includes(name));
}

const isLiveSource = (state: RegistryState, name: string): boolean =>
  state.multiStreamProjectionMap.has(name) ||
  state.storeTableMap.has(name) ||
  isProjectedStream(state, name);

export function validateLiveSources(state: RegistryState): void {
  for (const [handlerQn, handler] of state.queryHandlerMap) {
    for (const sourceName of handler.liveSources ?? []) {
      if (isLiveSource(state, sourceName)) continue;
      throw new Error(
        `Query handler "${handlerQn}" declares liveSources "${sourceName}" but no multi-stream projection, store table or projected event stream with that name is registered`,
      );
    }
  }
}

// The shared answer is computed outside any HTTP request, so a per-user, per-tenant or per-handler bucket
// would be charged by the server (and shared by every visitor) instead of being skipped for want of an IP.
const IP_ONLY_RATE_LIMIT_PERS: readonly RateLimitOption["per"][] = ["ip", "ip+handler"];

export function validateSharedAnswers(state: RegistryState): void {
  for (const [handlerQn, handler] of state.queryHandlerMap) {
    if (handler.sharedAnswer !== true) continue;
    const reject = (reason: string): never => {
      throw new Error(`Query handler "${handlerQn}" sets sharedAnswer but ${reason}`);
    };
    if (handler.dispatchOnly === true) reject("is dispatchOnly, so no visitor can ask for it");
    if (!hasAccess({ roles: [ANONYMOUS_ROLE] }, handler.access)) {
      reject('is not callable anonymously (access must include the "anonymous" role)');
    }
    if (!handler.schema.safeParse({}).success) {
      reject("its schema does not accept the empty payload {} the shared answer is computed with");
    }
    if ((handler.liveEntities ?? []).length + (handler.liveSources ?? []).length === 0) {
      reject(
        "declares neither liveEntities nor liveSources, so nothing would trigger a new answer",
      );
    }
    if (
      declaredRateLimitOptions(handler.rateLimit).some(
        (option) => !IP_ONLY_RATE_LIMIT_PERS.includes(option.per),
      )
    ) {
      reject('has a rateLimit that is not per "ip" or "ip+handler"');
    }
    if ((handler.additionalRateLimits ?? []).length > 0) {
      reject("has additionalRateLimits, which every recomputation would be charged to");
    }
  }
}
