import type {
  AgentEffect,
  AgentRisk,
  EntityDefinition,
  FeatureDefinition,
  NavDefinition,
  QueryHandlerDef,
  ScreenDefinition,
  TranslationKeys,
  WorkspaceDefinition,
  WriteHandlerDef,
} from "@cosmicdrift/kumiko-framework/engine";

export type AgentToolMode = "read-only" | "approval" | "edit";

export type ToolCatalogOptions = {
  readonly mode: AgentToolMode;
  /** Handler QNs the mounting app refuses to expose, whatever the handler's own
   *  `agent.expose` says. Applies to every tool shape, including the entity
   *  CRUD tools (`get_`/`list_`/`search_`/`find_*_by_*`) that are enumerated off
   *  the registry rather than off the manifest. Pass the same list to
   *  `buildAgentManifest`, or the manifest will still describe what the catalog
   *  no longer offers. */
  readonly denyQns?: readonly string[];
  /** Throw when two tools would claim the same name instead of hash-suffixing or dropping
   *  the later one. MCP tool names are a contract; a manifest-order dependent suffix is not. */
  readonly strictNames?: boolean;
  /** Give every `list_<entity>` tool a `changedSince` argument (created or changed at or
   *  after the timestamp), so a client can read changes without an event feed. */
  readonly includeChangedSince?: boolean;
  /** Leave `pii` fields out of `find_<entity>_by_<field>`, list filters and searches. Hit/miss
   *  probing and `totalCount` would otherwise leak a value the result never shows; an entity
   *  with a searchable pii field loses `search` entirely, because the server searches all of
   *  its searchable fields at once. */
  readonly excludePii?: boolean;
};

/** Mirrors `ToolDefinition` in `@cosmicdriftgamestudio/kumiko-ai-foundation` (providers/types.ts)
 *  field-for-field so a generated catalog needs no translation layer at the call site. Kept as
 *  a local, dependency-free type — agent-tools has no ai-foundation/enterprise dependency. */
export type ToolDefinition = {
  readonly name: string;
  readonly inputSchema: Readonly<Record<string, unknown>>;
  readonly description: string;
};

/** Narrow, handler-first view of `Registry` — iterate query handlers (real, mounted, callable
 *  QNs) rather than entities, so the catalog never advertises a tool for an entity that has no
 *  `:list` handler mounted. Small enough that tests pass a plain object instead of a full
 *  64-getter Registry. */
export type RegistrySearchView = {
  getAllQueryHandlers(): ReadonlyMap<string, QueryHandlerDef>;
  getHandlerEntity(qualifiedHandler: string): string | undefined;
  getEntity(entityName: string): EntityDefinition | undefined;
  getSearchableFields(entityName: string): readonly string[];
  /** The list search also matches the label of these references and the searchable fields of `hasMany` children. */
  getSearchableReferences(
    entityName: string,
  ): ReadonlyArray<{ readonly targetEntityName: string; readonly labelField: string }>;
  getRelations(
    entityName: string,
  ): Readonly<
    Record<
      string,
      { readonly type: string; readonly target: string; readonly searchable?: boolean }
    >
  >;
};

/** How to actually execute a generated tool — kept out of `ToolDefinition` (which mirrors the
 *  LLM-facing shape exactly) so dispatch never has to re-parse the tool name back into an entity
 *  + field. `buildToolCatalog` produces one of these per tool, keyed by tool name. */
export type ToolDispatchDescriptor =
  | {
      readonly kind: "search";
      readonly entityName: string;
      readonly qn: string;
      readonly risk: AgentRisk;
    }
  | {
      readonly kind: "findBy";
      readonly entityName: string;
      readonly fieldName: string;
      readonly qn: string;
      readonly risk: AgentRisk;
    }
  | {
      readonly kind: "server";
      readonly op: "query";
      readonly qn: string;
      readonly risk: AgentRisk;
      readonly entity?: string;
      /** Set for `list_<entity>`: dispatch builds the entityListSchema payload
       *  itself and validates field names against these allowlists. */
      readonly list?: {
        readonly searchableFields: readonly string[];
        readonly filterableFields: readonly string[];
        /** `changedSince` is accepted as an argument. */
        readonly changedSince?: true;
      };
      /** Set for `get_<entity>`. */
      readonly detail?: true;
    }
  | {
      readonly kind: "server";
      readonly op: "write";
      readonly qn: string;
      readonly risk: AgentRisk;
      /** "proposal": no approval step; "outbound": approval on every call, never a standing approval. */
      readonly effect?: AgentEffect;
      readonly entity?: string;
      /** `<feature>:query:<entity>:detail` QN when one is mounted and readable. Dispatch re-reads through it after a successful write so the result goes through the field-level read filter. */
      readonly detailQn?: string;
    }
  | {
      readonly kind: "client";
      readonly op: "navigate";
      /** entity name → detail screen id, resolved from the manifest's `detailFor`. */
      readonly entityScreens: ReadonlyMap<string, string>;
      /** Every screen id present in the role-filtered manifest — the allowlist
       *  for the `{ screenId, params }` form. */
      readonly screenIds: ReadonlySet<string>;
    }
  | {
      readonly kind: "client";
      readonly op: "open_form";
      /** write-handler QN → actionForm/entityEdit screen id. */
      readonly formScreens: ReadonlyMap<string, string>;
    }
  | { readonly kind: "client"; readonly op: "ask_user" };

export type ToolCatalog = {
  readonly tools: readonly ToolDefinition[];
  readonly dispatchTable: ReadonlyMap<string, ToolDispatchDescriptor>;
};

// --- agent manifest ---

export type AgentManifestOptions = {
  readonly locale: string;
  readonly roles: readonly string[];
  /** Handler QNs the mounting app refuses to expose, whatever the handler's own
   *  `agent.expose` says. Denied handlers are left out of `manifest.handlers`
   *  entirely — the manifest is prompt payload, so a denied handler must not
   *  reach the model as a description either. Pass the same list to
   *  `buildToolCatalog`. */
  readonly denyQns?: readonly string[];
  /** Tenant currency — the registry knows nothing about tenants, so the
   *  caller passes it through into the manifest's tenant-settings block. */
  readonly currency?: string;
};

export type AgentManifestField = {
  readonly name: string;
  readonly type: string;
  /** Label in the requested locale (English, then any other, as fallback); absent when untranslated. */
  readonly label?: string;
  readonly description?: string;
  readonly options?: readonly string[];
  /** Entity a `reference` field points at. */
  readonly references?: string;
  readonly searchable?: true;
  readonly filterable?: true;
  /** Marks the field as personal data. Never carries a value — the manifest
   *  is schema, not rows. */
  readonly pii?: true;
};

export type AgentManifestEntity = {
  readonly name: string;
  readonly label?: string;
  readonly description?: string;
  readonly fields: readonly AgentManifestField[];
};

export type AgentManifestHandler = {
  readonly qn: string;
  readonly kind: "query" | "write";
  readonly description?: string;
  readonly risk: AgentRisk;
  readonly effect?: AgentEffect;
  readonly inputSchema: Readonly<Record<string, unknown>>;
  readonly entity?: string;
  /** Fields this generic create/update handler never writes; sending one fails validation. */
  readonly excludedFields?: readonly string[];
};

export type AgentManifestScreen = {
  readonly id: string;
  readonly type: string;
  readonly title?: string;
  readonly description?: string;
  readonly entity?: string;
  /** Only present on detail screens. */
  readonly params?: readonly string[];
  readonly workspaces?: readonly string[];
  /** Entity this screen is the detail view for. Distinct from `entity`: a custom
   *  screen can render entity A while being the detail view for B. */
  readonly detailFor?: string;
  /** Write-handler QN an `actionForm` screen submits to. */
  readonly handler?: string;
};

export type AgentManifestNav = {
  readonly id: string;
  readonly label?: string;
  readonly screen?: string;
  readonly parent?: string;
  readonly workspaces?: readonly string[];
};

export type AgentManifestWorkspace = {
  readonly id: string;
  readonly label?: string;
  readonly default?: true;
};

export type AgentManifestFeature = {
  readonly name: string;
  readonly description?: string;
  readonly displayLabel?: string;
};

export type AgentManifest = {
  /** Roles this manifest was built for. `buildToolCatalog` derives its role filter from here so
   *  the registry-derived and manifest-derived halves of the catalog cannot disagree. */
  readonly builtForRoles: readonly string[];
  readonly features: readonly AgentManifestFeature[];
  readonly entities: readonly AgentManifestEntity[];
  readonly handlers: readonly AgentManifestHandler[];
  readonly screens: readonly AgentManifestScreen[];
  readonly navs: readonly AgentManifestNav[];
  readonly workspaces: readonly AgentManifestWorkspace[];
  readonly tenantSettings: {
    readonly locale: string;
    readonly currency?: string;
  };
};

/** Narrow view of `Registry` for manifest generation — same rationale as
 *  `RegistrySearchView`: tests build a plain object instead of a full
 *  Registry; a real `createRegistry(...)` result is structurally assignable. */
export type RegistryManifestView = {
  readonly features: ReadonlyMap<string, FeatureDefinition>;
  getAllEntities(): ReadonlyMap<string, EntityDefinition>;
  getAllQueryHandlers(): ReadonlyMap<string, QueryHandlerDef>;
  getAllWriteHandlers(): ReadonlyMap<string, WriteHandlerDef>;
  getHandlerEntity(qualifiedHandler: string): string | undefined;
  getHandlerFeature(qualifiedHandler: string): string | undefined;
  getScreenFeature(qualifiedName: string): string | undefined;
  getNavFeature(qualifiedName: string): string | undefined;
  getWorkspaceFeature(qualifiedName: string): string | undefined;
  getSearchableFields(entityName: string): readonly string[];
  getAllTranslations(): TranslationKeys;
  getAllScreens(): ReadonlyMap<string, ScreenDefinition>;
  getAllNavs(): ReadonlyMap<string, NavDefinition>;
  getAllWorkspaces(): ReadonlyMap<string, WorkspaceDefinition>;
};
