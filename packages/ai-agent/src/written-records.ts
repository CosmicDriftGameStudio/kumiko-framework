import { hasAccess, toKebab } from "@cosmicdrift/kumiko-framework/engine";
import { PII_ERASED_SENTINEL } from "@cosmicdrift/kumiko-types/kms-adapter-types";
import { sanitizeAgentLabel, stripDisplayControlChars } from "./label.ts";
import { isDeleteHandlerQn } from "./lib/screen-for-proposal.ts";
import { changedRecordOf, isRecordWithId, isRecordWithUsableId } from "./record.ts";
import type { AgentTurn, ToolTurnPayload, WrittenRecordKey } from "./types.ts";

/** A record the user approved in this conversation; `dataLabel` is the name its own tool result carried, if any. */
export type WrittenRecordRef = {
  readonly entity: string;
  readonly id: string;
  readonly dataLabel?: string;
  /** The label the write handler itself gave the record it changed; it wins over a name read from the record. */
  readonly declaredLabel?: string;
};

export const MAX_WRITTEN_RECORDS_PER_TURN = 20;
export const MAX_LINKABLE_RECORDS = 200;

/** Re-adding moves a re-read key to the end; a full set drops its oldest key, so the cap evicts by last read. */
export function touchCappedRecordKey(keys: Set<string>, key: string): void {
  keys.delete(key);
  keys.add(key);
  if (keys.size > MAX_LINKABLE_RECORDS) {
    const oldest = keys.values().next();
    if (!oldest.done) keys.delete(oldest.value);
  }
}

const MAX_READ_ROWS_PER_TURN = 50;

type HandlerView = {
  readonly access: Parameters<typeof hasAccess>[1];
  readonly description?: string;
};

export type WrittenRecordsRegistry = {
  getHandlerEntity(qualifiedHandler: string): string | undefined;
  getAllWriteHandlers(): ReadonlyMap<string, unknown>;
  /** Present on the app registry; a declared changed record is only accepted for a registered entity. */
  getEntity?(entityName: string): unknown;
};

export type WrittenEntityRegistry = {
  getHandlerEntity(qualifiedHandler: string): string | undefined;
  getAllEntities(): ReadonlyMap<string, unknown>;
};

export type ReservedActionsRegistry = {
  getAllWriteHandlers(): ReadonlyMap<string, HandlerView>;
  getAllQueryHandlers(): ReadonlyMap<string, HandlerView>;
};

export const LABEL_FIELDS = ["name", "title", "label"] as const;
const MAX_RESERVED_DESCRIPTION_LENGTH = 300;
const MARKDOWN_LINK_DELIMITERS = /[[\]()]/g;

export function cleanLabelText(value: string): string {
  return sanitizeAgentLabel(value.replace(MARKDOWN_LINK_DELIMITERS, ""));
}

// An erased personal value must read as "no label", not show the sentinel to the user.
export function nameLabelFromData(data: object): string | undefined {
  for (const field of LABEL_FIELDS) {
    const value: unknown = (data as Readonly<Record<string, unknown>>)[field];
    if (typeof value !== "string" || value === PII_ERASED_SENTINEL) continue;
    const cleaned = cleanLabelText(value);
    if (cleaned.length > 0) return cleaned;
  }
  return undefined;
}

/** Entity a write produced when its handler has none in the registry: the workflow handlers return the row
 *  of another feature's entity under that entity's name next to the same `id`. */
export function writtenEntityFromResult(
  registry: WrittenEntityRegistry,
  handlerQn: string,
  writeData: unknown,
): string | undefined {
  const handlerEntity = registry.getHandlerEntity(handlerQn);
  if (handlerEntity !== undefined) return handlerEntity;
  if (!isRecordWithId(writeData)) return undefined;
  const byKebab = new Map(
    [...registry.getAllEntities().keys()].map((name) => [toKebab(name), name]),
  );
  for (const [key, value] of Object.entries(writeData)) {
    if (!isRecordWithId(value) || value.id !== writeData.id) continue;
    const entity = registry.getAllEntities().has(key) ? key : byKebab.get(toKebab(key));
    if (entity !== undefined) return entity;
  }
  return undefined;
}

/** Every top-level `<entity>: { id }` of a write result whose key is a registered entity, deduped; nothing is guessed from other keys. */
export function writtenRecordsFromResult(
  registry: WrittenEntityRegistry,
  writeData: unknown,
): readonly WrittenRecordKey[] {
  if (typeof writeData !== "object" || writeData === null || Array.isArray(writeData)) {
    return [];
  }
  const entities = registry.getAllEntities();
  const byKebab = new Map([...entities.keys()].map((name) => [toKebab(name), name]));
  const records = new Map<string, WrittenRecordKey>();
  for (const [key, value] of Object.entries(writeData)) {
    if (!isRecordWithUsableId(value)) continue;
    const entity = entities.has(key) ? key : byKebab.get(toKebab(key));
    if (entity !== undefined) records.set(`${entity}/${value.id}`, { entity, id: value.id });
  }
  return [...records.values()].slice(0, MAX_WRITTEN_RECORDS_PER_TURN);
}

function declaredChangedRecord(
  payload: ToolTurnPayload,
  registry: WrittenRecordsRegistry,
): WrittenRecordRef | undefined {
  const changed = changedRecordOf(payload.data);
  if (changed === undefined || registry.getEntity?.(toKebab(changed.entity)) === undefined) {
    return undefined;
  }
  const declaredLabel = changed.label === undefined ? "" : cleanLabelText(changed.label);
  return {
    entity: changed.entity,
    id: changed.id,
    ...(declaredLabel.length > 0 && { declaredLabel }),
  };
}

/** The record a successful write tool turn produced; undefined for reads, deletes and results without an id. */
export function writtenRecordRefOf(
  payload: ToolTurnPayload,
  registry: WrittenRecordsRegistry,
): WrittenRecordRef | undefined {
  if (!payload.ok || payload.handlerQn === undefined) return undefined;
  if (!registry.getAllWriteHandlers().has(payload.handlerQn)) return undefined;
  if (isDeleteHandlerQn(payload.handlerQn)) return undefined;
  const declared = declaredChangedRecord(payload, registry);
  if (declared !== undefined) return declared;
  const entity = payload.writtenEntity ?? registry.getHandlerEntity(payload.handlerQn);
  if (entity === undefined || !isRecordWithUsableId(payload.data)) return undefined;
  const dataLabel = nameLabelFromData(payload.data);
  return { entity, id: payload.data.id, ...(dataLabel !== undefined && { dataLabel }) };
}

/** All records a successful write tool turn produced: its own plus the ones its result carried per entity. */
export function writtenRecordRefsOf(
  payload: ToolTurnPayload,
  registry: WrittenRecordsRegistry,
): readonly WrittenRecordRef[] {
  if (!payload.ok || payload.handlerQn === undefined) return [];
  if (!registry.getAllWriteHandlers().has(payload.handlerQn)) return [];
  if (isDeleteHandlerQn(payload.handlerQn)) return [];
  const own = writtenRecordRefOf(payload, registry);
  return [...(own === undefined ? [] : [own]), ...(payload.writtenRecords ?? [])];
}

/** The latest records the user approved in this conversation, oldest first. */
export function writtenRecordRefs(
  history: readonly AgentTurn[],
  registry: WrittenRecordsRegistry,
): readonly WrittenRecordRef[] {
  const byKey = new Map<string, WrittenRecordRef>();
  for (const turn of history) {
    if (turn.payload.kind !== "tool") continue;
    for (const ref of writtenRecordRefsOf(turn.payload, registry)) {
      const key = `${ref.entity}/${ref.id}`;
      // Re-insert so the latest write wins and ends up last; the own ref carries the data label.
      const existing = byKey.get(key);
      byKey.delete(key);
      byKey.set(
        key,
        existing?.dataLabel !== undefined &&
          ref.dataLabel === undefined &&
          ref.declaredLabel === undefined
          ? existing
          : ref,
      );
    }
  }
  return [...byKey.values()].slice(-MAX_WRITTEN_RECORDS_PER_TURN);
}

/** Descriptions of denied actions this caller could run themselves, so the model can name them as open for the user. */
export function reservedActionDescriptions(
  registry: ReservedActionsRegistry,
  denyQns: readonly string[],
  user: Parameters<typeof hasAccess>[0],
): readonly string[] {
  const write = registry.getAllWriteHandlers();
  const query = registry.getAllQueryHandlers();
  const descriptions: string[] = [];
  for (const denied of denyQns) {
    const normalized = kebabNormalizedQn(denied);
    const def = write.get(normalized) ?? query.get(normalized);
    if (def === undefined || !hasAccess(user, def.access)) continue;
    const description = stripDisplayControlChars(def.description ?? "");
    if (description.length === 0) continue;
    descriptions.push(Array.from(description).slice(0, MAX_RESERVED_DESCRIPTION_LENGTH).join(""));
  }
  return descriptions;
}

// The first two colons split scope and type; the name part may itself contain colons.
export function kebabNormalizedQn(value: string): string {
  const [scope = "", type = "", ...nameParts] = value.split(":");
  return [toKebab(scope), type, toKebab(nameParts.join(":"))].join(":");
}

/** Records a successful read tool turn returned as the caller: the result's own `id` or its `rows[].id`, under the
 *  handler's entity. Ids buried in text or nested values are never taken, so a mail body cannot plant a link. */
export function readRecordsOf(
  payload: ToolTurnPayload,
  registry: WrittenRecordsRegistry,
): readonly WrittenRecordKey[] {
  if (!payload.ok || payload.handlerQn === undefined) return [];
  if (registry.getAllWriteHandlers().has(payload.handlerQn)) return [];
  const entity = registry.getHandlerEntity(payload.handlerQn);
  if (entity === undefined) return [];
  const { data } = payload;
  if (isRecordWithUsableId(data)) return [{ entity, id: data.id }];
  if (typeof data !== "object" || data === null || !("rows" in data) || !Array.isArray(data.rows)) {
    return [];
  }
  return data.rows
    .filter(isRecordWithUsableId)
    .slice(0, MAX_READ_ROWS_PER_TURN)
    .map((row) => ({ entity, id: row.id }));
}

/** `entity/id` keys of the records the history's read tool turns returned. */
export function readRecordKeys(
  history: readonly AgentTurn[],
  registry: WrittenRecordsRegistry,
): ReadonlySet<string> {
  const keys = new Set<string>();
  for (const turn of history) {
    if (turn.payload.kind !== "tool") continue;
    for (const record of readRecordsOf(turn.payload, registry)) {
      touchCappedRecordKey(keys, `${record.entity}/${record.id}`);
    }
  }
  return keys;
}
