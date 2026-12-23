import { compareByCodepoint } from "@cosmicdrift/kumiko-types/compare-by-codepoint";
import { addTool, type CatalogSink, claimDispatchName, objectSchema } from "./catalog-sink.ts";
import {
  addGetTools,
  addListTools,
  addRegistrySearchTools,
  collectEntityHandlerQns,
} from "./entity-tools.ts";
import { assertCatalogMirrorsManifestDenyQns } from "./manifest-deny-qns.ts";
import type {
  AgentManifest,
  AgentManifestHandler,
  AgentToolMode,
  RegistrySearchView,
  ToolCatalog,
  ToolCatalogOptions,
} from "./types.ts";

const MAX_TOOL_NAME_LENGTH = 64;

const VERSION_HINT =
  " Pass `version` from your latest read of the record; on a version_conflict error, read it again and retry only if the change still applies.";

function handlerDescription(handler: AgentManifestHandler): string {
  return handler.description ?? `Run ${handler.qn}.`;
}

/** Drops the `query`/`write` verb segment from a handler QN, joins the rest with `_`, and
 *  sanitizes to a valid tool-call identifier. Only the FIRST matching segment is dropped —
 *  QNs are `<feature>:query|write:<entity>:<verb>`, so the verb only ever appears once at that
 *  position; a blanket filter could accidentally eat a legitimately-named later segment. */
export function toolNameForQn(qn: string): string {
  const segments = qn.split(":");
  const verbIndex = segments.findIndex((segment) => segment === "query" || segment === "write");
  if (verbIndex !== -1) segments.splice(verbIndex, 1);
  const joined = segments.join("_");
  const sanitized = joined.replace(/[^A-Za-z0-9_]/g, "_").replace(/_+/g, "_");
  return sanitized.slice(0, MAX_TOOL_NAME_LENGTH);
}

// FNV-1a: only needs to be stable and well-spread, not collision-proof — a hash clash
// on top of a name clash falls through to the sink's drop-later-tool guard.
function shortQnHash(qn: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < qn.length; index++) {
    hash = Math.imul(hash ^ qn.charCodeAt(index), 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, "0");
}

/** Sanitizing, verb-dropping and truncation make distinct QNs share a tool name; the
 *  first QN in manifest order keeps the plain name, later ones get a QN-hash suffix so
 *  no handler silently disappears from the catalog. */
function uniqueToolNameForQn(qn: string, sink: CatalogSink): string {
  const plainName = toolNameForQn(qn);
  if (!sink.usedNames.has(plainName)) return plainName;
  if (sink.strictNames) {
    throw new Error(`tool name "${plainName}" is claimed twice (${qn}); tool names are a contract`);
  }
  const hashSuffix = `_${shortQnHash(qn)}`;
  return `${plainName.slice(0, MAX_TOOL_NAME_LENGTH - hashSuffix.length)}${hashSuffix}`;
}

export const OPEN_FORM_TOOL_NAME = "open_form";

function buildFormScreens(manifest: AgentManifest): ReadonlyMap<string, string> {
  const formScreens = new Map<string, string>();
  for (const screen of manifest.screens) {
    if (screen.type === "actionForm" && screen.handler !== undefined) {
      formScreens.set(screen.handler, screen.id);
    }
  }
  for (const screen of manifest.screens) {
    if (screen.type !== "entityEdit" || screen.entity === undefined) continue;
    for (const handler of manifest.handlers) {
      if (handler.kind !== "write") continue;
      if (
        handler.qn.endsWith(`:${screen.entity}:create`) ||
        handler.qn.endsWith(`:${screen.entity}:update`)
      ) {
        formScreens.set(handler.qn, screen.id);
      }
    }
  }
  return formScreens;
}

function addQueryHandlerTools(
  manifest: AgentManifest,
  entityListDetailQns: ReadonlySet<string>,
  denyQns: ReadonlySet<string>,
  sink: CatalogSink,
): void {
  for (const handler of manifest.handlers) {
    if (handler.kind !== "query" || denyQns.has(handler.qn)) continue;
    if (entityListDetailQns.has(handler.qn)) continue;
    const name = uniqueToolNameForQn(handler.qn, sink);

    addTool(
      sink,
      { name, description: handlerDescription(handler), inputSchema: handler.inputSchema },
      {
        kind: "server",
        op: "query",
        qn: handler.qn,
        risk: handler.risk,
        ...(handler.entity !== undefined && { entity: handler.entity }),
      },
    );
  }
}

function addWriteHandlerTools(
  manifest: AgentManifest,
  detailQnByEntity: ReadonlyMap<string, string>,
  denyQns: ReadonlySet<string>,
  sink: CatalogSink,
): void {
  for (const handler of manifest.handlers) {
    if (handler.kind !== "write" || denyQns.has(handler.qn)) continue;
    const name = uniqueToolNameForQn(handler.qn, sink);

    const detailQn =
      handler.entity !== undefined ? detailQnByEntity.get(handler.entity) : undefined;
    const required = handler.inputSchema["required"];
    const description =
      Array.isArray(required) && required.includes("version")
        ? `${handlerDescription(handler)}${VERSION_HINT}`
        : handlerDescription(handler);

    addTool(
      sink,
      { name, description, inputSchema: handler.inputSchema },
      {
        kind: "server",
        op: "write",
        qn: handler.qn,
        risk: handler.risk,
        ...(handler.effect !== undefined && { effect: handler.effect }),
        ...(handler.entity !== undefined && { entity: handler.entity }),
        ...(detailQn !== undefined && { detailQn }),
      },
    );
  }
}

function addNavigateTool(manifest: AgentManifest, sink: CatalogSink): void {
  const entityScreens = new Map<string, string>();
  for (const screen of manifest.screens) {
    if (screen.detailFor !== undefined && !entityScreens.has(screen.detailFor)) {
      entityScreens.set(screen.detailFor, screen.id);
    }
  }
  // A screen is navigable iff it is present in the role-filtered manifest — do not filter
  // additionally on `workspaces`. `buildScreens` gives detail screens (which have no nav
  // pointing at them) `workspaces: []`, and the `{entity,id}` form is exactly the detail-screen
  // case, so a `workspaces.length > 0` filter would reject every legitimate navigate.
  const screenIds = new Set(manifest.screens.map((screen) => screen.id));
  addTool(
    sink,
    {
      name: "navigate",
      description:
        "Navigate the UI. Either { entity, id } to open an entity's detail screen, or " +
        "{ screenId, params } to open a specific screen.",
      inputSchema: objectSchema({
        entity: { type: "string", description: "Entity name; resolved to its detail screen." },
        id: { type: "string", description: "Record id, required with `entity`." },
        screenId: { type: "string", enum: [...screenIds].sort(compareByCodepoint) },
        params: { type: "object", additionalProperties: { type: "string" } },
      }),
    },
    { kind: "client", op: "navigate", entityScreens, screenIds },
  );
}

function addClientTools(manifest: AgentManifest, mode: AgentToolMode, sink: CatalogSink): void {
  // Same precedence rule as every loop above: a name already claimed by a handler-derived tool
  // wins, and a built-in never overwrites it — only the order differs (built-ins run last).
  addNavigateTool(manifest, sink);

  // open_form is dispatch-only by design: the approval layer triggers it, the model never calls it.
  if (mode !== "read-only") {
    claimDispatchName(sink, OPEN_FORM_TOOL_NAME, {
      kind: "client",
      op: "open_form",
      formScreens: buildFormScreens(manifest),
    });
  }

  const suggestedAnswer = objectSchema(
    {
      label: { type: "string" },
      preview: {
        type: "string",
        description: "The text you will write if the user picks this option.",
      },
    },
    ["label"],
  );
  addTool(
    sink,
    {
      name: "ask_user",
      description: "Ask the user a clarifying question, optionally offering suggested answers.",
      inputSchema: objectSchema(
        {
          question: { type: "string" },
          options: { type: "array", items: { anyOf: [{ type: "string" }, suggestedAnswer] } },
        },
        ["question"],
      ),
    },
    { kind: "client", op: "ask_user" },
  );
}

/** Registry snapshot + role-filtered manifest → agent tool catalog. Pure, deterministic, no I/O
 *  — every tool here is a name+schema only; `tool-dispatch.ts` is what actually calls a
 *  permission-checked handler when the LLM invokes one of these by name.
 *
 *  `search_<entity>` / `find_<entity>_by_<field>` iterate mounted `:list` handlers directly off
 *  the registry (unchanged from the original design). `get_<entity>` / `list_<entity>` are also
 *  enumerated from the registry rather than `manifest.handlers`, because entity CRUD handlers
 *  carry no `description`/`agent` and are therefore never role-exposed into the manifest (see
 *  `resolveAgentExposure`) — the manifest can't tell us these handlers exist at all. Every other
 *  tool (custom query/write handlers, navigate/open_form/ask_user) is manifest-derived, since
 *  the manifest already carries the role-filtered handler/screen shape needed for those. Roles
 *  and locale both come from the manifest (`manifest.builtForRoles` / `manifest.tenantSettings.locale`)
 *  so the registry-derived and manifest-derived halves share one source and cannot disagree.
 *
 *  `options.denyQns` is the app-side cut, applied to both halves: it is the only way to keep a
 *  handler out of the catalog that the app does not own (a bundled feature's), and the only way
 *  to drop an entity CRUD tool, which no `agent.expose` on the manifest side can reach. It is
 *  NOT read off the manifest on purpose — the manifest is prompt payload, and a list of the
 *  handlers the model may not call has no business travelling to the provider. Pass the same
 *  list to `buildAgentManifest` so the manifest stops describing what the catalog withholds;
 *  a manifest built with `denyQns` that the catalog lacks throws. */
export function buildToolCatalog(
  registry: RegistrySearchView,
  manifest: AgentManifest,
  options: ToolCatalogOptions,
): ToolCatalog {
  const sink: CatalogSink = {
    tools: [],
    dispatchTable: new Map(),
    usedNames: new Set(),
    strictNames: options.strictNames === true,
    includeChangedSince: options.includeChangedSince === true,
    excludePii: options.excludePii === true,
  };
  const roleFilter = { roles: manifest.builtForRoles };
  const entityByName = new Map(manifest.entities.map((entity) => [entity.name, entity]));
  const denyQns = new Set(options.denyQns ?? []);
  assertCatalogMirrorsManifestDenyQns(manifest, denyQns);

  addRegistrySearchTools(registry, roleFilter, denyQns, sink);
  const { detailQnByEntity, listQnByEntity, entityListDetailQns } = collectEntityHandlerQns(
    registry,
    roleFilter,
    denyQns,
  );
  addGetTools(registry, detailQnByEntity, entityByName, sink);
  addListTools(registry, listQnByEntity, entityByName, roleFilter.roles, sink);
  addQueryHandlerTools(manifest, entityListDetailQns, denyQns, sink);
  if (options.mode !== "read-only") {
    addWriteHandlerTools(manifest, detailQnByEntity, denyQns, sink);
  }
  addClientTools(manifest, options.mode, sink);

  return { tools: sink.tools, dispatchTable: sink.dispatchTable };
}
