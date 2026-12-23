// Boot/seed helper for app authors. Writes system templates (tenantId=
// SYSTEM_TENANT_ID, scope=system, status=active) idempotently — same projection
// path as the upsertSystem handler, without the access check.
//
// Use it from runProdApp seeds or TenantCreated hooks that install the welcome,
// incident or feature mail slugs, so the mail renderer can resolve them
// through the template-resolver.
//
// Default ifExists="skip". The actor is `createSystemUser(SYSTEM_TENANT_ID)`,
// deliberately not TestUsers (prod seeds are not test utilities).

import { type DbConnection, fetchOne, type TenantDb } from "@cosmicdrift/kumiko-framework/db";
import {
  createSystemUser,
  type Registry,
  type SessionUser,
  SYSTEM_TENANT_ID,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import {
  deleteRowsWithoutReplayableStream,
  getStreamVersion,
  getUnscopedStreamMaxVersionForSeed,
} from "@cosmicdrift/kumiko-framework/event-store";
import { createTenantDb } from "@cosmicdrift/kumiko-framework/internal/row-level-security";
import type { Dispatcher } from "@cosmicdrift/kumiko-framework/pipeline";
import { runEventStoreSeed, type SeedIfExists } from "@cosmicdrift/kumiko-framework/seeding";
import { isPlainObject, propertyOf } from "@cosmicdrift/kumiko-types/type-guards";
import { executor } from "./handlers/shared.ts";
import { evaluateTemplateWrite } from "./handlers/template-gates.ts";
import { removeOrphanedNotificationTemplates } from "./orphaned-notification-templates.ts";
import { type TemplateResourceRow, templateResourcesTable } from "./table.ts";
import type { TemplateBundle } from "./template-bundle.ts";
import { activeStampChanges, servedStampChanges } from "./template-draft.ts";
import { refuseReservedLayoutSlug } from "./template-edit-policy.ts";
import { templateSlugSchema } from "./template-meta.ts";
import { variablesFromSchema } from "./template-validation.ts";
import { variantOfMatchesSlug } from "./template-variants.ts";
import { type ContentFormat, TEXT_BLOCK_KIND, type UpsertKind } from "./web/constants.ts";
import { TEMPLATE_RESOLVER_FEATURE, TemplateResolverHandlers } from "./web/qualified-names.ts";

/** Drop projection orphans (no events anywhere) so boot seeds can recreate. */
async function resolveExistingForEventStoreSeed(
  db: DbConnection,
  tdb: TenantDb,
  existingRow: { readonly id: string | number; readonly version: number } | null,
  tenantId: TenantId,
): Promise<{ id: string; version: number } | null> {
  if (existingRow == null) return null;
  const id = String(existingRow.id);
  const streamVersion = await getStreamVersion(db, id, tenantId);
  if (streamVersion === 0) {
    // Tenant-scoped 0 can still hide a live stream under another tenant —
    // only delete when unscoped is also empty (true orphan).
    const unscoped = await getUnscopedStreamMaxVersionForSeed(db, id);
    if (unscoped !== 0) {
      throw new Error(
        `seed orphan check: projection ${id} has no events for tenant ${tenantId} but unscoped stream version is ${unscoped} — refusing delete/recreate to avoid wiping a live stream`,
      );
    }
    await deleteRowsWithoutReplayableStream(tdb, { table: templateResourcesTable, ids: [id] });
    return null;
  }
  return { id, version: streamVersion };
}

type TemplateRowKey = {
  readonly tenantId: TenantId;
  readonly slug: string;
  readonly kind: string;
  readonly locale: string;
};

type RowRef = { id: string; version: number };

// Parallel boot pods can both delete an orphan and race on create; the unique key (tenantId, slug, kind, locale)
// names the winner, and the loser goes through the same skip/update contract as a normal re-seed.
async function seedTemplateRowByKey(args: {
  readonly db: DbConnection;
  readonly tdb: TenantDb;
  readonly by: SessionUser;
  readonly key: TemplateRowKey;
  readonly label: string;
  readonly ifExists: SeedIfExists | undefined;
  readonly createFields: Parameters<typeof executor.create>[0];
  /** Null leaves the row untouched. */
  readonly changesOnReseed: (
    row: RowRef,
    current: TemplateResourceRow | null | undefined,
  ) => Record<string, unknown> | null;
}): Promise<{ id: string }> {
  const lookup = async () => {
    const row = await fetchOne<TemplateResourceRow>(args.db, templateResourcesTable, {
      ...args.key,
    });
    const existing = await resolveExistingForEventStoreSeed(
      args.db,
      args.tdb,
      row ? { id: row.id, version: row.version } : null,
      args.key.tenantId,
    );
    return { row, existing };
  };
  const update = async (row: RowRef, current: TemplateResourceRow | null | undefined) => {
    const changes = args.changesOnReseed(row, current);
    if (changes !== null) {
      const result = await executor.update(
        { id: row.id, version: row.version, changes },
        args.by,
        args.tdb,
      );
      if (!result.isSuccess) {
        throw new Error(`${args.label} update failed: ${JSON.stringify(result)}`);
      }
    }
    return { id: String(row.id) };
  };
  const first = await lookup();
  return runEventStoreSeed({
    existing: first.existing,
    ifExists: args.ifExists,
    create: async () => {
      const result = await executor.create(args.createFields, args.by, args.tdb);
      if (result.isSuccess) {
        const createdId = propertyOf(result.data, "id");
        if (createdId === undefined) {
          throw new Error(`${args.label}: executor.create did not return an id`);
        }
        return { id: String(createdId) };
      }
      if (result.error?.code !== "unique_violation") {
        throw new Error(`${args.label} create failed: ${JSON.stringify(result)}`);
      }
      const again = await lookup();
      if (again.existing == null) {
        throw new Error(`${args.label} create unique_violation but row missing`);
      }
      return runEventStoreSeed({
        existing: again.existing,
        ifExists: args.ifExists,
        create: () => Promise.reject(new Error(`${args.label}: unreachable create`)),
        update: (row) => update(row, again.row),
      });
    },
    update: (row) => update(row, first.row),
  });
}

export type SeedSystemTemplateOptions = {
  readonly slug: string;
  readonly kind: UpsertKind;
  readonly locale: string;
  readonly content: string;
  readonly contentFormat: ContentFormat;
  readonly variableSchema?: Record<string, unknown>;
  /** Omitted: links on an existing row stay untouched, so a re-seed on boot keeps images a
   *  system admin uploaded through resource-upload. */
  readonly linkedResources?: Record<string, string>;
  readonly meta?: unknown;
  /** Seeds the template as a variant of this base slug (kind `document-pdf`, slug `<variantOf>:<name>`); the app must also list the base with `variants: true` in tenantEditable for tenants to get their own. */
  readonly variantOf?: string;
  readonly title?: string;
  /** Translatable title for the overview and designer, stored in the title column; the client
   *  shows the translation and falls back to the key. Mutually exclusive with `title`. */
  readonly titleI18nKey?: string;
  readonly parentTemplateId?: string | null;
  readonly by?: SessionUser;
  readonly ifExists?: SeedIfExists;
};

// Namespace prefix plus path, no whitespace: keeps free text from passing as a key that the UI
// would then show raw.
const I18N_KEY_FORMAT = /^[^\s:]+:\S+$/;

function seedTitleColumn(opts: SeedSystemTemplateOptions, label: string): string | null {
  if (opts.title !== undefined && opts.titleI18nKey !== undefined) {
    throw new Error(`${label} rejected: set either title or titleI18nKey, not both`);
  }
  if (opts.titleI18nKey !== undefined && !I18N_KEY_FORMAT.test(opts.titleI18nKey)) {
    throw new Error(
      `${label} rejected: titleI18nKey "${opts.titleI18nKey}" is not a "namespace:key" i18n key`,
    );
  }
  return opts.titleI18nKey ?? opts.title ?? null;
}

function seedRawMeta(opts: SeedSystemTemplateOptions, label: string): unknown {
  const rawMeta =
    opts.variantOf === undefined
      ? opts.meta
      : { ...(isPlainObject(opts.meta) ? opts.meta : {}), variantOf: opts.variantOf };
  if (!variantOfMatchesSlug(opts.slug, rawMeta)) {
    throw new Error(`${label} rejected: invalid_variant_of (slug must be <variantOf>:<name>)`);
  }
  return rawMeta;
}

// The row a system template seed writes; throws for everything the upsert handler would refuse.
function systemRowFields(opts: SeedSystemTemplateOptions) {
  const label = `seedSystemTemplate ${opts.slug}/${opts.kind}/${opts.locale}`;
  const slug = templateSlugSchema.safeParse(opts.slug);
  if (!slug.success) throw new Error(`${label} rejected: ${slug.error.issues[0]?.message}`);
  if (refuseReservedLayoutSlug({ slug: opts.slug, kind: opts.kind }, "slug") !== null) {
    throw new Error(`${label} rejected: reserved_layout_slug`);
  }
  const title = seedTitleColumn(opts, label);
  const rawMeta = seedRawMeta(opts, label);
  const evaluated = evaluateTemplateWrite({
    kind: opts.kind,
    scope: "system",
    contentFormat: opts.contentFormat,
    content: opts.content,
    rawMeta,
    variables: variablesFromSchema(opts.variableSchema ?? {}),
    resourceKeys: Object.keys(opts.linkedResources ?? {}),
  });
  const issues = evaluated.ok ? evaluated.publishIssues : evaluated.issues;
  if (!evaluated.ok || issues.length > 0) {
    const details = issues.map(
      (issue) => `${issue.code} (${issue.params?.["detail"] ?? issue.path})`,
    );
    throw new Error(`${label} rejected: ${details.join("; ")}`);
  }

  return {
    slug: opts.slug,
    kind: opts.kind,
    locale: opts.locale,
    content: evaluated.content,
    contentFormat: opts.contentFormat,
    variableSchema: JSON.stringify(opts.variableSchema ?? {}),
    ...(opts.linkedResources !== undefined && {
      linkedResources: JSON.stringify(opts.linkedResources),
    }),
    meta: evaluated.metaJson,
    title,
    folder: null,
    scope: "system" as const,
    parentTemplateId: opts.parentTemplateId ?? null,
    status: "active" as const,
  };
}

const RESEEDED_FIELDS = [
  "content",
  "contentFormat",
  "title",
  "variableSchema",
  "meta",
  "parentTemplateId",
] as const;

function isSystemRowUnchanged(
  current: TemplateResourceRow,
  fields: ReturnType<typeof systemRowFields>,
): boolean {
  return (
    RESEEDED_FIELDS.every((field) => current[field] === fields[field]) &&
    (fields.linkedResources === undefined || current.linkedResources === fields.linkedResources)
  );
}

export async function seedSystemTemplate(
  db: DbConnection,
  opts: SeedSystemTemplateOptions,
): Promise<{ id: string }> {
  const tenantId = SYSTEM_TENANT_ID;
  const by = opts.by ?? createSystemUser(tenantId);
  const tdb = createTenantDb({
    db,
    tenantId,
    mode: "system",
    reason: "system templates live in the system tenant",
  });
  const rowFields = systemRowFields(opts);

  return seedTemplateRowByKey({
    db,
    tdb,
    by,
    key: { tenantId, slug: opts.slug, kind: opts.kind, locale: opts.locale },
    label: "seedSystemTemplate",
    ifExists: opts.ifExists,
    createFields: {
      ...rowFields,
      ...activeStampChanges(null),
      draft: null,
      linkedResources: rowFields.linkedResources ?? "{}",
      tenantId,
    },
    changesOnReseed: (row, current) => {
      // Skip no-op updates so re-seeding on every pod boot does not bump
      // version/modifiedAt or grow the event store.
      if (current && isSystemRowUnchanged(current, rowFields)) return null;
      // An archived system row is a SystemAdmin decision (reversible with publish-system) that a
      // pod-boot re-seed must not undo; content still follows the code. The seed replaces the
      // content, so an open draft on the old content is dropped with it.
      const { status: _status, ...contentFields } = rowFields;
      return current?.status === "archived"
        ? { ...contentFields, status: "archived" as const, draft: null }
        : { ...rowFields, ...activeStampChanges(row), draft: null };
    },
  });
}

export type SeedSystemTemplateBundleOptions = {
  readonly by?: SessionUser;
  readonly ifExists?: SeedIfExists;
  /** Required for bundles with resources (e.g. a `logo`): the files go through the
   *  import-bundle-system write, which needs the file provider of the system tenant. */
  readonly dispatcher?: Dispatcher;
};

// Seeds one system row per bundle locale. Bundled resources need a file provider and
// the system tenant's file space, so those bundles are written through the
// import-bundle-system handler on the seed dispatcher instead of directly.
export async function seedSystemTemplateBundle(
  db: DbConnection,
  bundle: TemplateBundle,
  opts: SeedSystemTemplateBundleOptions = {},
): Promise<{ ids: Record<string, string> }> {
  if (Object.keys(bundle.resources).length > 0) {
    return seedSystemTemplateBundleWithResources(db, bundle, opts);
  }
  const ids: Record<string, string> = {};
  for (const [locale, entry] of Object.entries(bundle.locales)) {
    const seeded = await seedSystemTemplate(db, {
      slug: bundle.slug,
      kind: bundle.kind,
      locale,
      content: entry.body,
      contentFormat: bundle.contentFormat,
      variableSchema: bundle.variableSchema ?? {},
      meta: entry.meta,
      ...(entry.title !== undefined ? { title: entry.title } : {}),
      ...(opts.by !== undefined ? { by: opts.by } : {}),
      ...(opts.ifExists !== undefined ? { ifExists: opts.ifExists } : {}),
    });
    ids[locale] = seeded.id;
  }
  return { ids };
}

async function seededLocaleIds(
  db: DbConnection,
  bundle: TemplateBundle,
): Promise<Record<string, string>> {
  const ids: Record<string, string> = {};
  for (const locale of Object.keys(bundle.locales)) {
    const row = await fetchOne<TemplateResourceRow>(db, templateResourcesTable, {
      tenantId: SYSTEM_TENANT_ID,
      slug: bundle.slug,
      kind: bundle.kind,
      locale,
    });
    if (row) ids[locale] = String(row.id);
  }
  return ids;
}

async function seedSystemTemplateBundleWithResources(
  db: DbConnection,
  bundle: TemplateBundle,
  opts: SeedSystemTemplateBundleOptions,
): Promise<{ ids: Record<string, string> }> {
  const label = `seedSystemTemplateBundle ${bundle.slug}/${bundle.kind}`;
  const { dispatcher } = opts;
  if (!dispatcher) {
    throw new Error(
      `${label}: bundles with resources need a file provider; pass opts.dispatcher (the dispatcher of the seed deps) so the files are stored through the import-bundle-system write`,
    );
  }
  const skipExisting = (opts.ifExists ?? "skip") === "skip";
  const existingIds = skipExisting ? await seededLocaleIds(db, bundle) : {};
  const missingLocales = Object.entries(bundle.locales).filter(
    ([locale]) => !(locale in existingIds),
  );
  if (skipExisting && missingLocales.length === 0) return { ids: existingIds };
  const result = await dispatcher.write(
    TemplateResolverHandlers.importBundleSystem,
    // import-bundle-system always overwrites, so only the missing locales go in: a
    // hand-edited system row of an already seeded locale must survive the new-locale boot.
    { bundle: { ...bundle, locales: Object.fromEntries(missingLocales) } },
    opts.by ?? createSystemUser(SYSTEM_TENANT_ID, ["SystemAdmin"]),
  );
  if (!result.isSuccess) {
    throw new Error(`${label} failed: ${result.error.code}: ${result.error.message}`);
  }
  return { ids: { ...existingIds, ...importedIds(result.data) } };
}

function importedIds(data: unknown): Record<string, string> {
  const ids = isPlainObject(data) ? data["ids"] : undefined;
  if (!isPlainObject(ids)) throw new Error("seedSystemTemplateBundle: import returned no ids");
  return Object.fromEntries(Object.entries(ids).map(([locale, id]) => [locale, String(id)]));
}

// Templates the app cannot run without; an optional one never forces the resolver or a renderer.
export function hasNotificationTemplates(registry: Registry): boolean {
  return Array.from(registry.getAllNotifications().values()).some(
    (notification) => notification.template !== undefined && notification.optionalTemplate !== true,
  );
}

async function assertMailTemplatesDeliverable(
  registry: Registry,
  hasResolver: boolean,
): Promise<void> {
  if (!hasResolver) {
    throw new Error(
      `Notifications declare a mail template but the "${TEMPLATE_RESOLVER_FEATURE}" feature is not mounted`,
    );
  }
  // Dynamic: renderer-foundation imports this feature's barrel, a static import would cycle.
  const { collectRendererPlugins } = await import("../renderer-foundation/index.ts");
  if (!collectRendererPlugins(registry).some((plugin) => plugin.kinds.includes("mail"))) {
    throw new Error(
      'Notifications declare a mail template but no renderer plugin for kind "mail" is registered (mount renderer-foundation and @cosmicdrift/kumiko-bundled-features/renderer-mail-html)',
    );
  }
}

// Boot seed for notifications that ship their mail text with the code
// (`r.notification({ template, meta, variables })`). The code is authoritative,
// so existing system rows are updated; tenant overrides are untouched.
export async function seedNotificationTemplates(
  db: DbConnection,
  registry: Registry,
): Promise<void> {
  const hasResolver = registry.getFeature(TEMPLATE_RESOLVER_FEATURE) !== undefined;
  if (hasNotificationTemplates(registry)) {
    await assertMailTemplatesDeliverable(registry, hasResolver);
  }
  // skip: only optional templates and nowhere to store them
  if (!hasResolver) return;
  for (const [slug, notification] of registry.getAllNotifications()) {
    for (const [locale, { body }] of Object.entries(notification.template ?? {})) {
      await seedSystemTemplate(db, {
        slug,
        kind: "mail",
        locale,
        content: body,
        contentFormat: "html",
        meta: notification.meta?.[locale],
        variableSchema: notification.variables,
        ifExists: "update",
      });
    }
  }
  await removeOrphanedNotificationTemplates(db, registry);
}

export type SeedTextBlockOptions = {
  readonly tenantId: TenantId;
  readonly slug: string;
  readonly locale: string;
  readonly title: string;
  readonly content?: string | null;
  /** Folder path for the content tree; optional + null = root node. The seed
   *  path skips slug/folder validation (system-trusted), but app builders
   *  should stay kebab-only so set.write can overwrite the row later. */
  readonly folder?: string | null;
  readonly contentFormat?: ContentFormat;
  readonly by?: SessionUser;
  readonly ifExists?: SeedIfExists;
};

// Boot/test seed for kind=text-block. Same projection path as set.write,
// without the access check. Default ifExists="skip".
export async function seedTextBlock(
  db: DbConnection,
  opts: SeedTextBlockOptions,
): Promise<{ id: string }> {
  const by = opts.by ?? createSystemUser(opts.tenantId);
  const tdb = createTenantDb({
    db,
    tenantId: opts.tenantId,
    mode: "system",
    reason: "seeding writes text blocks into an explicitly named tenant",
  });

  const fields = {
    slug: opts.slug,
    kind: TEXT_BLOCK_KIND,
    locale: opts.locale,
    title: opts.title,
    content: opts.content ?? null,
    contentFormat: opts.contentFormat ?? ("markdown" as const),
    folder: opts.folder ?? null,
    variableSchema: "{}",
    linkedResources: "{}",
    scope: opts.tenantId === SYSTEM_TENANT_ID ? ("system" as const) : ("tenant" as const),
    parentTemplateId: null,
    status: "active" as const,
  };

  return seedTemplateRowByKey({
    db,
    tdb,
    by,
    key: { tenantId: opts.tenantId, slug: opts.slug, kind: TEXT_BLOCK_KIND, locale: opts.locale },
    label: "seedTextBlock",
    ifExists: opts.ifExists,
    createFields: { ...fields, ...activeStampChanges(null), draft: null, tenantId: opts.tenantId },
    changesOnReseed: (row, current) => {
      // No folder option keeps the row's folder, so a re-seed cannot drop it from the content tree.
      const folder = opts.folder === undefined ? (current?.folder ?? null) : fields.folder;
      const contentFormat =
        opts.contentFormat === undefined
          ? (current?.contentFormat ?? fields.contentFormat)
          : fields.contentFormat;
      // Skip no-op updates so a legal re-seed on every pod boot does not bump
      // version/modifiedAt (ETag, "last changed", event-store growth).
      const isUnchanged =
        current?.title === fields.title &&
        current?.content === fields.content &&
        current?.contentFormat === contentFormat &&
        current?.folder === folder;
      if (isUnchanged) return null;
      return {
        title: fields.title,
        content: fields.content,
        contentFormat,
        folder,
        // A re-seed must not revive an archived block; only a served one gets a new served version.
        ...(current?.status === "active" && servedStampChanges(row)),
      };
    },
  });
}

export type LegalContentBlock = {
  readonly slug: string;
  readonly locale: string;
  readonly title: string;
  readonly content: string;
};

// Boot seed for legal/marketing copy from a JSON template. `ifExists: "update"`
// is load-bearing: the template is authoritative — otherwise legally required
// additions never reach rows that were seeded once.
export async function seedLegalContentFromJson(
  db: DbConnection,
  blocks: readonly LegalContentBlock[],
  opts: {
    readonly tenantId?: TenantId;
    readonly by?: SessionUser;
    readonly folder?: string;
  } = {},
): Promise<void> {
  const tenantId = opts.tenantId ?? SYSTEM_TENANT_ID;
  const by = opts.by ?? createSystemUser(tenantId);
  for (const block of blocks) {
    await seedTextBlock(db, {
      tenantId,
      slug: block.slug,
      locale: block.locale,
      title: block.title,
      content: block.content,
      ...(opts.folder !== undefined && { folder: opts.folder }),
      ifExists: "update",
      by,
    });
  }
}
