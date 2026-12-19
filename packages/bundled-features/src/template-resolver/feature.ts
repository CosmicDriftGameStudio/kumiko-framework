import {
  bootRuleError,
  type ContentCollectionDefinition,
  createSystemConfig,
  createTenantConfig,
  defineFeature,
  EXT_USER_DATA,
  type TreeAction,
} from "@cosmicdrift/kumiko-framework/engine";
import { TEMPLATE_RESOLVER_BOOT_RULES } from "./boot-rules.ts";
import { makeApplyLayoutWrite } from "./handlers/apply-layout.write.ts";
import { makeBodyPreviewQuery } from "./handlers/body-preview.query.ts";
import { makeBySlugQuery } from "./handlers/by-slug.query.ts";
import { byTenantQuery } from "./handlers/by-tenant.query.ts";
import { makeCollectionItemQuery } from "./handlers/collection-item.query.ts";
import { makeCollectionListQuery } from "./handlers/collection-list.query.ts";
import { makeCollectionSetWrite } from "./handlers/collection-set.write.ts";
import { makeCopyLocaleWrite } from "./handlers/copy-locale.write.ts";
import { makeCreateLayoutWrite } from "./handlers/create-layout.write.ts";
import { makeCreateVariantWrite } from "./handlers/create-variant.write.ts";
import { diffToSystemQuery } from "./handlers/diff-to-system.query.ts";
import {
  makeDiscardDraftSystemWrite,
  makeDiscardDraftWrite,
} from "./handlers/discard-draft.write.ts";
import { documentBlocksQuery } from "./handlers/document-blocks.query.ts";
import { exportBundleQuery } from "./handlers/export-bundle.query.ts";
import { makeFindByIdQuery } from "./handlers/find-by-id.query.ts";
import { makeImportBundleWrite } from "./handlers/import-bundle.write.ts";
import { importBundleSystemWrite } from "./handlers/import-bundle-system.write.ts";
import { layoutSourceQuery } from "./handlers/layout-source.query.ts";
import { makeListQuery } from "./handlers/list.query.ts";
import { makeOverviewQuery } from "./handlers/overview.query.ts";
import { makePatchDraftWrite } from "./handlers/patch-draft.write.ts";
import { previewQuery } from "./handlers/preview.query.ts";
import { makePublishTemplatesWrite } from "./handlers/publish-templates.write.ts";
import { makeResetToSystemWrite } from "./handlers/reset-to-system.write.ts";
import { makeResourceLinkPdfWrite } from "./handlers/resource-link-pdf.write.ts";
import { makeResourceRemoveWrite } from "./handlers/resource-remove.write.ts";
import { makeResourceUploadWrite } from "./handlers/resource-upload.write.ts";
import { makeSendTestWrite } from "./handlers/send-test.write.ts";
import { makeSendTestStatusQuery } from "./handlers/send-test-status.query.ts";
import { makeSetWrite } from "./handlers/set.write.ts";
import { tenantOverrideCountsQuery } from "./handlers/tenant-override-counts.query.ts";
import { tenantOverridesQuery } from "./handlers/tenant-overrides.query.ts";
import {
  makeArchiveSystemWrite,
  makeArchiveWrite,
  makePublishSystemWrite,
  makePublishWrite,
} from "./handlers/toggle-status.write.ts";
import { upsertSystemWrite } from "./handlers/upsert-system.write.ts";
import { makeUpsertTenantWrite } from "./handlers/upsert-tenant.write.ts";
import { makeUsageQuery } from "./handlers/usage.query.ts";
import { validateQuery } from "./handlers/validate.query.ts";
import { variantsQuery } from "./handlers/variants.query.ts";
import { TEMPLATE_RESOLVER_I18N } from "./i18n.ts";
import { templateResourceEntity } from "./table.ts";
import type { TemplateDeliveryPolicy } from "./template-delivery-policy.ts";
import type { TenantEditableTemplate } from "./template-edit-policy.ts";
import { VARIANT_KIND } from "./template-variants.ts";
import { userContentEntryEntity } from "./user-content-table.ts";
import { userContentDeleteHook, userContentExportHook } from "./user-data-hooks.ts";
import { DEFAULT_COLLECTION_ACCESS, isCollectionRefusedKind } from "./web/constants.ts";

// template-resolver — structured template storage with tenant-override
// hierarchy, locale fallback and resource linking via file-foundation.
// Plan doc: kumiko-platform/docs/plans/features/template-resolver.md
//
// Consumption paths:
//   - Render time: ctx.templateResolver.resolveTemplate(...) (see api.ts)
//   - Admin UI: write/query handlers (upsertSystem, upsertTenant, publish, archive, publishSystem, archiveSystem, resetToSystem, findById, list, usage, tenantOverrides, diffToSystem)
//   - Cross-feature: requireTemplateResolver(ctx, callerName)
export type TemplateResolverOptions = {
  /** Content collections this app mounts. Declared here rather than inside the
   *  feature because `access` needs the host's role vocabulary — a bundled
   *  feature cannot know that an app calls its support staff "Agent". Same
   *  reasoning as the `access` option on tags/folders/ledger.
   *
   *  Each collection gets its own list/item/set handlers named
   *  `<id>-list` / `<id>-item` / `<id>-set`, each carrying that collection's
   *  access rule, so the dispatcher enforces the separation instead of a
   *  branch in a shared handler. */
  readonly collections?: readonly ContentCollectionDefinition[];
  /** Templates a TenantAdmin may edit for the own tenant (override, draft, publish, archive,
   *  reset, copy-locale, import, resources). Without an entry only a SystemAdmin edits.
   *  A tenant-edited mail goes out under the platform's name, so the app opts in per
   *  template instead of the framework guessing which ones a tenant may reword.
   *  `access` is required: the host decides its role vocabulary here, like for
   *  `collections`. SystemAdmin always passes. */
  readonly tenantEditable?: readonly TenantEditableTemplate[];
  /** Text-block slugs the app re-seeds from code on every boot. Every text-block write path on the
   *  system tenant refuses them (even for a SystemAdmin), because an edit would be overwritten silently. */
  readonly codeManagedTextBlocks?: readonly string[];
};

function assertCollectionKindsAllowed(collections: readonly ContentCollectionDefinition[]): void {
  for (const collection of collections) {
    if (isCollectionRefusedKind(collection.kind)) {
      throw bootRuleError(TEMPLATE_RESOLVER_BOOT_RULES.collectionRefusedKind, {
        message: `template-resolver: collection "${collection.id}" uses kind "${collection.kind}", which collections may not write`,
      });
    }
  }
}

function assertTenantEditableValid(entries: readonly TenantEditableTemplate[]): void {
  const seen = new Set<string>();
  for (const entry of entries) {
    const key = `${entry.kind}/${entry.slug}`;
    if (seen.has(key)) {
      throw bootRuleError(TEMPLATE_RESOLVER_BOOT_RULES.tenantEditableDuplicate, {
        message: `template-resolver: tenantEditable lists "${key}" twice`,
      });
    }
    seen.add(key);
    if (entry.slug.trim() === "") {
      throw bootRuleError(TEMPLATE_RESOLVER_BOOT_RULES.tenantEditableInvalidEntry, {
        message: `template-resolver: tenantEditable entry of kind "${entry.kind}" has an empty slug`,
      });
    }
    if (entry.variants === true && entry.kind !== VARIANT_KIND) {
      throw bootRuleError(TEMPLATE_RESOLVER_BOOT_RULES.tenantEditableVariantsNeedPdf, {
        message: `template-resolver: tenantEditable entry "${key}" sets variants, which only document-pdf templates support`,
      });
    }
    if (entry.access.roles.length === 0) {
      throw bootRuleError(TEMPLATE_RESOLVER_BOOT_RULES.tenantEditableInvalidEntry, {
        message: `template-resolver: tenantEditable entry "${entry.kind}/${entry.slug}" has no roles in access`,
      });
    }
  }
}

function newEntryAction(collectionId: string): TreeAction {
  return {
    icon: "plus",
    label: "template-resolver.editor.newEntry",
    target: { featureId: "template-resolver", action: "create", args: { collectionId } },
  };
}

export function createTemplateResolverFeature(opts: TemplateResolverOptions = {}) {
  const collections = opts.collections ?? [];
  assertCollectionKindsAllowed(collections);
  const tenantEditable = opts.tenantEditable ?? [];
  assertTenantEditableValid(tenantEditable);
  const policy = { tenantEditable, codeManagedTextBlocks: opts.codeManagedTextBlocks ?? [] };
  const deliveryPolicy: TemplateDeliveryPolicy = {
    tenantEditable: tenantEditable.map(({ kind, slug, variants }) => ({
      kind,
      slug,
      ...(variants === true && { variants }),
    })),
    collectionKinds: collections
      .filter((c) => c.ownership !== "user" && c.access !== undefined)
      .map((c) => c.kind),
  };
  const hasUserOwned = collections.some((c) => c.ownership === "user");
  return defineFeature("template-resolver", (r) => {
    r.describe(
      [
        "Every piece of editable text lives here, in one entity: mail bodies, notification texts, PDF document templates, AI prompts and plain text blocks. What a record is used for is the `kind` (`notification`, `mail`, `mail-layout`, `document-pdf`, `pdf-layout`, `ai-prompt`, `text-block`, `snippet`, `image-snapshot`).",
        "Reading is one call — `ctx.templateResolver.resolveTemplate({ tenantId, slug, kind, locale })`. It tries the requested locale, then its language without the region (`en` for `en-US`), then the fallback locale, each for the tenant first and then for the system. A tenant overrides a system default by simply having its own record; no application code changes. Writing programmatically goes through the `upsertSystem`, `upsertTenant`, `publish` and `archive` write handlers; a SystemAdmin retires or restores a system default with `publishSystem` and `archiveSystem`, and a tenant drops its override with `resetToSystem`. Saving a draft over an active template keeps the active version served and stores the edit beside it (column `draft`); `publish` makes it the served version, `discardDraft` / `discardDraftSystem` throws it away.",
        'Editing templates is for SystemAdmin only. A TenantAdmin edits only the templates the app unlocks at the mount site, `createTemplateResolverFeature({ tenantEditable: [{ kind: "mail", slug: "status-update", access: { roles: ["TenantAdmin"] } }] })`, and every write handler enforces that on the server (override, draft, publish, archive, reset, copy-locale, import, resources, `set`). Each entry carries the `access` roles allowed to edit it, because a bundled feature cannot know the host\'s roles. The same list decides delivery: a tenant override is served (mail, PDF, layouts, text blocks) only while its template is listed in tenantEditable; otherwise the system version is served. A locked override stays stored, a SystemAdmin sees it in the overview marked as not delivered, and listing the template makes it effective again. Tenant rows of a collection mounted with `access` are always served. A collection mounted without `access` is SystemAdmin only.',
        "Text an editor should be able to change belongs in a collection, declared at mount: `createTemplateResolverFeature({ collections: [{ id, kind, access: { roles }, nav }] })`. It appears in the navigation, and `access` is part of the mount because a bundled feature cannot know the host's roles. Each collection gets its own `<id>-list` / `<id>-item` / `<id>-set` handlers, so the dispatcher enforces the separation.",
        "How a collection is edited follows from `contentFormat`: `plain` gives a text area that stores text, `document` a WYSIWYG document editor that stores sanitized HTML (bold, italic, headings, lists, links, variable chips). Both offer the collection's `variableSchema` as insertable chips and a preview rendered with sample data — an editor sees what `{{firstName}}` becomes without sending a mail. An app can register its own editor for a format; the last `clientFeature` that registers a format wins (a conflict logs a warning).",
        'A collection is tenant-wide by default. With `ownership: "user"` every user keeps their own entries — mail signatures being the obvious case. Those rows live in the separate `user-content-entry` entity and count as user data, so mounting one registers the user-data hooks for that entity and needs a migration on the app side.',
        "`validate` dry-runs the write pipeline for a draft (sanitizer, layout rules, placeholders) and reports what the template uses and misses. `export-bundle` / `import-bundle` (and `import-bundle-system`) move one template with all locales and resource files between tenants or environments; `copy-locale` starts a translation from an existing locale. Layouts are structured: a mail or PDF layout is `data-header` / `data-content` / `data-signature` / `data-footer` regions, and mjml layout source is system-only.",
        "`preview` renders a draft (or the stored template) with sample values taken from the `example` of each declared variable, through the same gates and the same mail renderer as a real send, and returns subject, html, `displayHtml` (the html with cid images as data URIs for an editor), text, attachments (inline images and files) and `checks` (images resolved, plain text present, size under 10 MiB, required placeholders used); nothing is saved or sent. `send-test` mails that rendering to the calling user's own address only, subject prefixed with `[TEST]`, at most 10 per user and hour; it needs `delivery`, `channel-email` and `renderer-mail-html` to be mounted. `send-test-status` tells an editor beforehand whether that send can work for the caller (`canSend`, else `reason` `no_channel` or `no_address`), never returning the address.",
        'Images used by a template (`<img data-resource="logo">`) are uploaded with `resourceUpload`, which re-encodes them, stores a file and links it under the key; `resourceRemove` unlinks it. `linkedResources` is written only through these two handlers. With `purpose: "attachment"` and a `fileName`, `resourceUpload` stores a PDF, PNG or JPEG as a file attachment of a mail template (original bytes, at most 10) that the mail renderer attaches after the inline images. `resourceLinkPdf` instead links a `document-pdf` template under a key: every mail sent from the template then carries that PDF, rendered at send time with the mail\'s own variables and locale, under a file name pattern such as `invoice-{{number}}.pdf`; files and linked PDFs share the limit of 10.',
        "Replaces the former `text-content` feature; its blocks now live here as kind `text-block`.",
      ].join("\n\n"),
    );
    r.uiHints({
      displayLabel: "Template Resolver",
      category: "notifications",
      recommended: false,
    });
    r.config({
      keys: {
        resourceMaxBytes: createSystemConfig("number", { default: 2_097_152, bounds: { min: 1 } }),
        // Empty means the built-in default layout.
        defaultPdfLayoutSlug: createTenantConfig("text", {
          default: "",
          pattern: {
            regex:
              "^(?:[a-z0-9]{1,40}(?:-[a-z0-9]{1,40}){0,5}(?::[a-z0-9]{1,40}(?:-[a-z0-9]{1,40}){0,5}){0,3})?$",
          },
        }),
      },
    });
    r.translations({ keys: TEMPLATE_RESOLVER_I18N });
    r.entity(templateResourceEntity);
    // Only when the app actually mounts a user-owned collection: `content` is `userOwned`, which makes it
    // subject data, so the entity carries its own EXT_USER_DATA hooks. Registering it unconditionally
    // would impose subject data on every app.
    if (hasUserOwned) {
      r.entity(userContentEntryEntity);
      r.applyExtension({
        name: EXT_USER_DATA,
        entity: "user-content-entry",
        export: userContentExportHook,
        delete: userContentDeleteHook,
      });
    }

    const handlers = {
      upsertSystem: r.writeHandler(upsertSystemWrite),
      upsertTenant: r.writeHandler(makeUpsertTenantWrite(policy)),
      publish: r.writeHandler(makePublishWrite(policy)),
      archive: r.writeHandler(makeArchiveWrite(policy)),
      publishSystem: r.writeHandler(makePublishSystemWrite(policy)),
      archiveSystem: r.writeHandler(makeArchiveSystemWrite(policy)),
      discardDraft: r.writeHandler(makeDiscardDraftWrite(policy)),
      discardDraftSystem: r.writeHandler(makeDiscardDraftSystemWrite(policy)),
      resetToSystem: r.writeHandler(makeResetToSystemWrite(policy)),
      set: r.writeHandler(makeSetWrite(policy)),
      importBundle: r.writeHandler(makeImportBundleWrite(policy)),
      importBundleSystem: r.writeHandler(importBundleSystemWrite),
      copyLocale: r.writeHandler(makeCopyLocaleWrite(policy)),
      resourceUpload: r.writeHandler(makeResourceUploadWrite(policy)),
      resourceRemove: r.writeHandler(makeResourceRemoveWrite(policy)),
      resourceLinkPdf: r.writeHandler(makeResourceLinkPdfWrite(policy)),
      sendTest: r.writeHandler(makeSendTestWrite(policy)),
      patchDraft: r.writeHandler(makePatchDraftWrite(policy)),
      applyLayout: r.writeHandler(makeApplyLayoutWrite(policy)),
      createLayout: r.writeHandler(makeCreateLayoutWrite(policy)),
      publishTemplates: r.writeHandler(makePublishTemplatesWrite(policy)),
      createVariant: r.writeHandler(makeCreateVariantWrite(policy)),
    };

    const queries = {
      findById: r.queryHandler(makeFindByIdQuery(policy)),
      list: r.queryHandler(makeListQuery(policy)),
      bySlug: r.queryHandler(makeBySlugQuery(policy)),
      byTenant: r.queryHandler(byTenantQuery),
      usage: r.queryHandler(makeUsageQuery(policy)),
      overview: r.queryHandler(makeOverviewQuery(policy)),
      layoutSource: r.queryHandler(layoutSourceQuery),
      tenantOverrides: r.queryHandler(tenantOverridesQuery),
      tenantOverrideCounts: r.queryHandler(tenantOverrideCountsQuery),
      diffToSystem: r.queryHandler(diffToSystemQuery),
      validate: r.queryHandler(validateQuery),
      preview: r.queryHandler(previewQuery),
      bodyPreview: r.queryHandler(makeBodyPreviewQuery(policy)),
      documentBlocks: r.queryHandler(documentBlocksQuery),
      exportBundle: r.queryHandler(exportBundleQuery),
      sendTestStatus: r.queryHandler(makeSendTestStatusQuery(policy)),
      variants: r.queryHandler(variantsQuery),
    };

    for (const collection of collections) {
      r.contentCollection({
        ...collection,
        access: collection.access ?? DEFAULT_COLLECTION_ACCESS,
        nav: {
          ...collection.nav,
          createAction: collection.nav.createAction ?? newEntryAction(collection.id),
        },
      });
      r.queryHandler(makeCollectionListQuery(collection));
      r.queryHandler(makeCollectionItemQuery(collection, policy));
      r.writeHandler(makeCollectionSetWrite(collection, policy));
    }

    // Visual-tree actions for the text-block content tree. The handle is
    // propagated through the setup export so other features can build
    // compile-time-typed cross-feature edit targets.
    // r.treeActions keeps literal types (const generic); the args only declare string-typed slots.
    const emptyString: string = "";
    const treeHandle = r.treeActions({
      edit: { args: { slug: emptyString, locale: emptyString } },
      list: {},
      create: { args: { folder: emptyString } },
    });

    return { handlers, queries, treeHandle, deliveryPolicy };
  });
}
