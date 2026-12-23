import { propertyOf } from "@cosmicdrift/kumiko-types/type-guards";
import {
  type AccessInvalidationScope,
  readNonEmptyStringArray,
  type SseBroker,
} from "../api/sse-broker.ts";
import type { AppContext, Registry } from "../engine/types/index.ts";
import type { StoredEvent } from "../event-store/index.ts";
import type { EventConsumer } from "./event-dispatcher.ts";
import { readLiveProjectionRow } from "./live-projection-row.ts";

export const ACCESS_INVALIDATION_CONSUMER_NAME = "system:consumer:access-invalidation";

const MEMBERSHIP = "tenant-membership";

const BACKOFF_INITIAL_MS = 250;
const BACKOFF_MAX_MS = 10_000;

type Invalidation = {
  readonly userId: string | undefined;
  /** Which of the user's streams end; all of them without it. */
  readonly scope?: AccessInvalidationScope;
};

/**
 * Ends the open streams of a user who lost access: a revoked session or token, a changed role, a removed
 * membership. One end too many is harmless, the client reconnects and is checked again.
 */
export function createAccessInvalidationEventConsumer(
  sseBroker: SseBroker,
  registry: Registry,
  { now = Date.now }: { readonly now?: () => number } = {},
): EventConsumer {
  return {
    name: ACCESS_INVALIDATION_CONSUMER_NAME,
    errorPolicy: { isTransientError: isTransportError },
    // One process reads the event; the broker passes it on to the open streams of all others.
    delivery: "shared",
    // What was revoked before this start has no open stream here.
    startFrom: "now",
    handler: withTransportBackoff(async (event, ctx) => {
      const { userId, scope } = (await invalidationOf(event, ctx, registry)) ?? {};
      // skip: another kind of event, or a broken payload; stopping here for one bad event would leave
      // every later revocation without effect
      if (userId === undefined) return;
      try {
        await sseBroker.publishAccessInvalidation(userId, scope);
      } catch (cause) {
        throw new AccessInvalidationTransportError(cause);
      }
    }, now),
  };
}

// The events belong to bundled features, which this package cannot import; hence the plain names.
async function invalidationOf(
  event: StoredEvent,
  ctx: AppContext,
  registry: Registry,
): Promise<Invalidation | undefined> {
  const { type, payload } = event;
  switch (type) {
    case "sessions:event:session-revoked":
      return { userId: userIdIn(payload), scope: revokedSessions(payload) };
    case "personal-access-tokens:event:pat-revoked":
    case "personal-access-tokens:event:pat-rekeyed":
      return { userId: userIdIn(payload), scope: revokedTokens(payload) };
    case `${MEMBERSHIP}.updated`: {
      const changedUserId = userIdIn(propertyOf(payload, "changes"));
      if (changedUserId !== undefined) return { userId: changedUserId };
      // An update carries only what changed, usually the roles.
      const { tenantId, aggregateId: entityId } = event;
      const membership = { ctx, registry, tenantId, entityName: MEMBERSHIP, entityId };
      return { userId: userIdIn(await readLiveProjectionRow(membership)) };
    }
    case `${MEMBERSHIP}.deleted`:
      return { userId: userIdIn(propertyOf(payload, "previous")) };
    default:
      return undefined;
  }
}

function userIdIn(source: unknown): string | undefined {
  const userId = propertyOf(source, "userId");
  return typeof userId === "string" && userId.length > 0 ? userId : undefined;
}

/** Exactly the named sessions, all but the kept one ("log out everywhere else"), or all of them. */
function revokedSessions(payload: StoredEvent["payload"]): AccessInvalidationScope {
  if (payload["streamScope"] === "revoked-sessions") {
    const sessionIds = readNonEmptyStringArray(payload["sessionIds"]);
    if (sessionIds) return { kind: "sessions", sessionIds };
  }
  const keptSessionId = payload["keptSessionId"];
  return typeof keptSessionId === "string" && keptSessionId.length > 0
    ? { kind: "all-except-session", keptSessionId }
    : { kind: "user" };
}

/** Only the streams of these tokens; without usable ids all of the user's, never none. */
function revokedTokens(payload: StoredEvent["payload"]): AccessInvalidationScope {
  const tokenIds = readNonEmptyStringArray(payload["tokenIds"]);
  return tokenIds ? { kind: "pat-tokens", tokenIds } : { kind: "user" };
}

// Redis is down. Retried until it is back; any other error keeps the attempt limit, so one bad event
// cannot hold back every later revocation.
class AccessInvalidationTransportError extends Error {
  constructor(cause: unknown) {
    super(cause instanceof Error ? cause.message : String(cause), { cause });
    this.name = "AccessInvalidationTransportError";
  }
}

function isTransportError(error: unknown): error is AccessInvalidationTransportError {
  return error instanceof AccessInvalidationTransportError;
}

/** After a failure Redis is left alone for a while; until then the last error is thrown again. */
function withTransportBackoff(
  handle: (event: StoredEvent, ctx: AppContext) => Promise<void>,
  now: () => number,
): (event: StoredEvent, ctx: AppContext) => Promise<void> {
  let delayMs = BACKOFF_INITIAL_MS;
  let pause: { readonly error: unknown; readonly until: number } | undefined;
  return async (event, ctx) => {
    if (pause && now() < pause.until) throw pause.error;
    try {
      await handle(event, ctx);
      delayMs = BACKOFF_INITIAL_MS;
      pause = undefined;
    } catch (error) {
      if (isTransportError(error)) {
        pause = { error, until: now() + delayMs };
        delayMs = Math.min(delayMs * 2, BACKOFF_MAX_MS);
      }
      throw error;
    }
  };
}
