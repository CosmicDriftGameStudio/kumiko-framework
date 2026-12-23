import type { OwnershipMap } from "@cosmicdrift/kumiko-types/ownership";
import {
  SEARCH_INDEXED_EVENT_TYPE,
  SOURCE_CHANGED_EVENT_TYPE,
} from "@cosmicdrift/kumiko-types/search-indexed-event-type";
import { hasAccess } from "../engine/access.ts";
import { isAnonymousSessionUser } from "../engine/system-user.ts";
import type { SessionUser } from "../engine/types/index.ts";
import type { SseEvent } from "./sse-broker.ts";
import type { SseRouteOptions } from "./sse-route.ts";

// Entity events carry aggregateType in data (live-signal-consumer.ts's SSE-broadcast
// consumer) — the wire frame is named after the entity so the client can
// wire a single listener per entity instead of one per verb. Non-entity
// events (e.g. channel-in-app:event:delivered) have no aggregateType and
// keep their event.type as the frame name.
function isEntityEventData(data: Record<string, unknown>): data is { aggregateType: string } {
  return typeof data["aggregateType"] === "string";
}

type AnonymousEntitySignalWire = {
  readonly aggregateType: string;
  readonly eventType: string;
  readonly createdAt: unknown;
};

type EntitySignalWire = AnonymousEntitySignalWire & {
  readonly id: unknown;
  readonly version: unknown;
  // Bundled frame (many changed rows): names the rows, carries none.
  readonly ids?: readonly string[];
};

function isStringArray(value: unknown): value is readonly string[] {
  return Array.isArray(value) && value.every((entry) => typeof entry === "string");
}

// These frames are not one row's change, so a row load would only repeat work the index or source already did.
function isRowlessEventType(eventType: string): boolean {
  return (
    eventType === SEARCH_INDEXED_EVENT_TYPE ||
    eventType === SOURCE_CHANGED_EVENT_TYPE ||
    eventType.endsWith(".deleted")
  );
}

// Whitelist, never a spread: the wire frame is a signal without field
// values even if a broker or pusher put a payload into event.data.
function toEntitySignalWire(
  event: SseEvent,
  data: { aggregateType: string } & Record<string, unknown>,
): EntitySignalWire {
  return {
    id: data["id"],
    aggregateType: data.aggregateType,
    eventType: event.type,
    version: data["version"],
    createdAt: data["createdAt"],
    ...(isStringArray(data["ids"]) && { ids: data["ids"] }),
  };
}

// The signal covers every row of the entity, including rows the anonymous
// query hides, so id and version would leak which hidden rows exist and
// change. Anonymous clients refetch the whole query anyway.
function toAnonymousEntitySignalWire(
  event: SseEvent,
  data: { aggregateType: string } & Record<string, unknown>,
): AnonymousEntitySignalWire {
  return {
    aggregateType: data.aggregateType,
    eventType: event.type,
    createdAt: data["createdAt"],
  };
}

// The tenant channel fans out to every member, so a frame without an entity
// (e.g. channel-in-app:event:delivered) reaches only its addressee; a frame
// lacking userId is dropped (fail-closed).
function isAddressedTo(event: SseEvent, userId: string): boolean {
  const addressee = event.data["userId"];
  return typeof addressee === "string" && addressee === userId;
}

type SignalDetail = "identified" | "anonymous" | "none";

// A role-gated rule means every holder may read every row, so id and version leak nothing.
// An openToAll rule leaves row visibility to the handler (e.g. an owner check on form drafts),
// which the signal cannot know: such a connection only learns that the entity changed.
function entitySignalDetail(
  user: SessionUser,
  aggregateType: string,
  options: SseRouteOptions,
): SignalDetail {
  if (isAnonymousSessionUser(user)) {
    return options.anonymousLiveEntities.has(aggregateType) ? "anonymous" : "none";
  }
  const granting = (options.entityReadAccess.get(aggregateType) ?? []).filter((rule) =>
    hasAccess(user, rule),
  );
  if (granting.length === 0) return "none";
  if (!granting.some((rule) => "roles" in rule)) return "anonymous";
  return readsEveryRow(user, options.entityRowReadMaps?.get(aggregateType))
    ? "identified"
    : "anonymous";
}

// Mirrors buildOwnershipClause: without a map every row is visible, otherwise only a role mapped to "all" sees them all.
function readsEveryRow(user: SessionUser, rowReadMap: OwnershipMap | undefined): boolean {
  if (rowReadMap === undefined) return true;
  return user.roles.some((role) => rowReadMap[role] === "all");
}

export type SseWireFrame = {
  readonly name: string;
  readonly data: unknown;
  // Set only for a frame whose connection may receive the changed row with it.
  readonly rowRequest?: { readonly id: string; readonly version: unknown };
};

export function decideWireFrame(
  event: SseEvent,
  user: SessionUser,
  options: SseRouteOptions,
): SseWireFrame | undefined {
  const data = event.data;
  if (isEntityEventData(data)) {
    // skip: connections only get signals for entities a query lets their roles read
    const detail = entitySignalDetail(user, data.aggregateType, options);
    if (detail === "none") return undefined;
    const signal =
      detail === "anonymous"
        ? toAnonymousEntitySignalWire(event, data)
        : toEntitySignalWire(event, data);
    const id = event.data["id"];
    if (
      detail === "identified" &&
      typeof id === "string" &&
      !isRowlessEventType(event.type) &&
      options.rowSource?.mayCarryRow(user, data.aggregateType) === true
    ) {
      return {
        name: data.aggregateType,
        data: signal,
        rowRequest: { id, version: event.data["version"] },
      };
    }
    return { name: data.aggregateType, data: signal };
  }
  // skip: frames without an entity belong to their addressee only
  if (!isAddressedTo(event, user.id)) return undefined;
  return { name: event.type, data };
}
