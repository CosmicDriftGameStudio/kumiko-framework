import type { EntityDefinition } from "@cosmicdrift/kumiko-types/fields";
import {
  type AccessRule,
  ENTITY_CONVENTION_CROSS_TENANT_BRAND,
} from "@cosmicdrift/kumiko-types/handlers";
import { toKebab } from "@cosmicdrift/kumiko-types/kebab-case";
import type { OwnershipMap } from "@cosmicdrift/kumiko-types/ownership";
import { isPlainObject } from "@cosmicdrift/kumiko-types/type-guards";
import { collectReferenceFields } from "../db/eagerload.ts";
import { hasAccess } from "../engine/access.ts";
import { isGeneratedEntityListFn } from "../engine/define-handler.ts";
import { normalizeAccessEntry } from "../engine/ownership.ts";
import { isAnonymousSessionUser } from "../engine/system-user.ts";
import type { Registry, SessionUser } from "../engine/types/index.ts";
import { stringifyJson } from "../utils/safe-json.ts";
import { requestContext } from "./request-context.ts";

// Rows of one burst of changes are loaded together; the window is what a signal may wait for company.
export const SSE_ROW_WINDOW_MS = 25;
// More changed ids than this in one window mean a bulk write: signals alone are cheaper than the rows.
export const SSE_ROW_MAX_IDS_PER_LOAD = 20;
// A slow query must not hold a signal: after this the signal goes out without its row.
export const SSE_ROW_LOAD_TIMEOUT_MS = 2_000;
// The list query returns every column; a row above this is never sent, the signal alone makes the list refetch.
export const SSE_ROW_MAX_BYTES = 16_384;

function fitsRowBudget(row: SseRow): boolean {
  try {
    return Buffer.byteLength(stringifyJson(row)) <= SSE_ROW_MAX_BYTES;
  } catch {
    // skip: a row that cannot be serialised cannot be sent either
    return false;
  }
}

const SSE_ROW_LOAD_HANDLER = "sse-row-source";

export type SseRow = Readonly<Record<string, unknown>>;

export type SseRowSource = {
  // True when this connection's roles read every row of the entity identically to any other
  // connection with the same roles, so one loaded row can serve them all.
  mayCarryRow(user: SessionUser, aggregateType: string): boolean;
  // Never rejects: a failed, late or missing load resolves to undefined and the signal goes out alone.
  loadRow(
    user: SessionUser,
    aggregateType: string,
    id: string,
    version: unknown,
  ): Promise<SseRow | undefined>;
};

export type SseRowQuery = (type: string, payload: unknown, user: SessionUser) => Promise<unknown>;

type EntityRowPlan = {
  readonly listQueryName: string;
  readonly listAccess: AccessRule;
  // Every read-restriction map whose outcome could differ between two users holding the same roles.
  readonly readMaps: readonly OwnershipMap[];
};

type RowGroup = {
  readonly user: SessionUser;
  readonly plan: EntityRowPlan;
  readonly ids: Set<string>;
  readonly waiters: Array<{
    readonly id: string;
    readonly version: unknown;
    readonly resolve: (row: SseRow | undefined) => void;
  }>;
};

// A map decides per user (not per role set) when a role of the user carries a rule other than "all"
// and none of the user's roles is mapped to "all": from/where/parent rules compare against the user.
function mapIsUniformForRoles(map: OwnershipMap, roles: readonly string[]): boolean {
  let restricted = false;
  for (const role of roles) {
    const rule = map[role];
    if (rule === undefined) continue;
    if (rule === "all") return true;
    restricted = true;
  }
  return !restricted;
}

function collectEntityReadMaps(entity: EntityDefinition): OwnershipMap[] {
  const maps: OwnershipMap[] = [];
  const own = entity.access?.read;
  if (own !== undefined) maps.push(own);
  for (const field of Object.values(entity.fields)) {
    const fieldMap = normalizeAccessEntry(field.access?.read);
    if (fieldMap !== undefined) maps.push(fieldMap);
    if (field.type === "embedded") {
      for (const subField of Object.values(field.schema)) {
        const subMap = normalizeAccessEntry(subField.access?.read);
        if (subMap !== undefined) maps.push(subMap);
      }
    }
  }
  return maps;
}

// The entity's own generated list query, when its answer depends on the caller's roles alone.
function roleOnlyListHandler(registry: Registry, entityName: string) {
  const listQueryName = ownListQueryName(registry, entityName);
  const handler = listQueryName === undefined ? undefined : registry.getQueryHandler(listQueryName);
  if (listQueryName === undefined || handler === undefined) return undefined;
  const generatedForOneTenant =
    isGeneratedEntityListFn(handler.handler) &&
    handler[ENTITY_CONVENTION_CROSS_TENANT_BRAND] !== true &&
    !registry.isHandlerSystemScoped(listQueryName);
  const openToSignedInRoles =
    "roles" in handler.access && handler.dispatchOnly !== true && handler.escapeHatch === undefined;
  const rateLimited =
    handler.rateLimit !== undefined || (handler.additionalRateLimits?.length ?? 0) > 0;
  const rewritten = registry.getPostQueryHooks(listQueryName).length > 0;
  if (!generatedForOneTenant || !openToSignedInRoles || rateLimited || rewritten) return undefined;
  return { listQueryName, listAccess: handler.access };
}

// `_refs` on the row are resolved as the viewer, so each referenced entity must be uniform too.
function referencedReadMaps(
  registry: Registry,
  entity: EntityDefinition,
): readonly OwnershipMap[] | undefined {
  const maps: OwnershipMap[] = [];
  for (const { refEntityName } of collectReferenceFields(entity)) {
    const target = registry.getEntity(refEntityName);
    if (target === undefined || isGatedPerRow(target)) return undefined;
    maps.push(...collectEntityReadMaps(target));
  }
  return maps;
}

const isGatedPerRow = (entity: EntityDefinition): boolean =>
  entity.readGate !== undefined || entity.parentRef !== undefined;

// Rows are shared across connections only for entities whose read result depends on roles alone.
// Fail closed: anything not provably role-uniform keeps the signal-only frame.
function planEntityRows(registry: Registry, entityName: string): EntityRowPlan | undefined {
  const entity = registry.getEntity(entityName);
  if (entity === undefined || entity.tenancy === "global" || isGatedPerRow(entity))
    return undefined;
  if (registry.getEntityPostQueryHooks(entityName).length > 0) return undefined;
  const list = roleOnlyListHandler(registry, entityName);
  const refMaps = referencedReadMaps(registry, entity);
  if (list === undefined || refMaps === undefined) return undefined;
  return { ...list, readMaps: [...collectEntityReadMaps(entity), ...refMaps] };
}

// Exactly one generated "<entity>:list" handler must map to the entity; a hand-written query
// that merely names it in liveEntities never qualifies.
function ownListQueryName(registry: Registry, entityName: string): string | undefined {
  const suffix = `:query:${toKebab(entityName)}:list`;
  const matches: string[] = [];
  for (const queryName of registry.getAllQueryHandlers().keys()) {
    if (queryName.endsWith(suffix) && registry.getHandlerEntity(queryName) === entityName) {
      matches.push(queryName);
    }
  }
  return matches.length === 1 ? matches[0] : undefined;
}

export function collectEntityRowPlans(registry: Registry): ReadonlyMap<string, EntityRowPlan> {
  const plans = new Map<string, EntityRowPlan>();
  for (const entityName of registry.getAllEntities().keys()) {
    const plan = planEntityRows(registry, entityName);
    if (plan === undefined) continue;
    for (const aggregateType of new Set([entityName, toKebab(entityName)])) {
      plans.set(aggregateType, plan);
    }
  }
  return plans;
}

function isSessionWithoutOwnIdentity(user: SessionUser): boolean {
  return isAnonymousSessionUser(user) || user.pat !== undefined || user.origin !== undefined;
}

function sortedRolesOf(user: SessionUser): readonly string[] {
  return [...user.roles].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

function groupKeyOf(user: SessionUser, aggregateType: string): string {
  return JSON.stringify([
    user.tenantId,
    aggregateType,
    sortedRolesOf(user),
    user.locale ?? null,
    user.timezone ?? null,
  ]);
}

function pageRowsOf(result: unknown): readonly unknown[] {
  if (!isPlainObject(result)) return [];
  const rows = result["rows"];
  return Array.isArray(rows) ? rows : [];
}

function isStaleFor(row: SseRow, eventVersion: unknown): boolean {
  const rowVersion = row["version"];
  if (typeof rowVersion !== "number") return true;
  return typeof eventVersion === "number" && rowVersion < eventVersion;
}

export type SseRowSourceOptions = {
  readonly registry: Registry;
  readonly query: SseRowQuery;
  readonly windowMs?: number;
  readonly loadTimeoutMs?: number;
};

export function createSseRowSource(options: SseRowSourceOptions): SseRowSource {
  const plans = collectEntityRowPlans(options.registry);
  const windowMs = options.windowMs ?? SSE_ROW_WINDOW_MS;
  const loadTimeoutMs = options.loadTimeoutMs ?? SSE_ROW_LOAD_TIMEOUT_MS;
  const uniformByRoles = new Map<string, boolean>();
  const openGroups = new Map<string, RowGroup>();

  const isUniformFor = (aggregateType: string, plan: EntityRowPlan, user: SessionUser): boolean => {
    const cacheKey = JSON.stringify([aggregateType, sortedRolesOf(user)]);
    const cached = uniformByRoles.get(cacheKey);
    if (cached !== undefined) return cached;
    const uniform = plan.readMaps.every((map) => mapIsUniformForRoles(map, user.roles));
    uniformByRoles.set(cacheKey, uniform);
    return uniform;
  };

  const loadGroup = async (group: RowGroup): Promise<ReadonlyMap<string, SseRow>> => {
    const ids = [...group.ids];
    const loadRequestId = requestContext.generateId();
    const payload = { filters: [{ field: "id", op: "in", value: ids }], limit: ids.length };
    const abort = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<undefined>((resolve) => {
      timer = setTimeout(() => {
        abort.abort();
        resolve(undefined);
      }, loadTimeoutMs);
    });
    const rowsById = new Map<string, SseRow>();
    try {
      const result = await Promise.race([
        // Own scope: the load runs from a broker callback, so the writer's request (abort signal, token
        // marker, entry handler, tenant override) must not leak into the query.
        requestContext.run(
          {
            requestId: loadRequestId,
            correlationId: loadRequestId,
            handler: SSE_ROW_LOAD_HANDLER,
            tenantId: group.user.tenantId,
            signal: abort.signal,
          },
          () => options.query(group.plan.listQueryName, payload, group.user),
        ),
        timeout,
      ]);
      for (const row of pageRowsOf(result)) {
        if (isPlainObject(row) && typeof row["id"] === "string" && fitsRowBudget(row)) {
          rowsById.set(row["id"], row);
        }
      }
    } catch {
      // skip: a failed load (feature off, access, db) only costs the rows, the signals still go out
    } finally {
      clearTimeout(timer);
    }
    return rowsById;
  };

  const flush = async (key: string, group: RowGroup): Promise<void> => {
    openGroups.delete(key);
    const rowsById =
      group.ids.size > SSE_ROW_MAX_IDS_PER_LOAD
        ? new Map<string, SseRow>()
        : await loadGroup(group);
    for (const waiter of group.waiters) {
      const row = rowsById.get(waiter.id);
      waiter.resolve(row !== undefined && !isStaleFor(row, waiter.version) ? row : undefined);
    }
  };

  return {
    mayCarryRow(user, aggregateType) {
      const plan = plans.get(aggregateType);
      if (plan === undefined) return false;
      if (isSessionWithoutOwnIdentity(user)) return false;
      if (!hasAccess(user, plan.listAccess)) return false;
      return isUniformFor(aggregateType, plan, user);
    },
    loadRow(user, aggregateType, id, version) {
      const plan = plans.get(aggregateType);
      if (plan === undefined) return Promise.resolve(undefined);
      const key = groupKeyOf(user, aggregateType);
      let group = openGroups.get(key);
      if (group === undefined) {
        const created: RowGroup = { user, plan, ids: new Set(), waiters: [] };
        group = created;
        openGroups.set(key, created);
        setTimeout(() => void flush(key, created), windowMs);
      }
      group.ids.add(id);
      const waiters = group.waiters;
      return new Promise((resolve) => {
        waiters.push({ id, version, resolve });
      });
    },
  };
}
