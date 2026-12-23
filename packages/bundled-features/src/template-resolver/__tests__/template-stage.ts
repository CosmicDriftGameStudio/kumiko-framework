import { createEventStoreExecutor, selectMany } from "@cosmicdrift/kumiko-framework/db";
import {
  createSystemUser,
  defineFeature,
  type FeatureDefinition,
  type FeatureRegistrar,
  type SessionUser,
  SYSTEM_TENANT_ID,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import {
  createFilesFeature,
  fileRefEntity,
  fileRefsTable,
} from "@cosmicdrift/kumiko-framework/files";
import { createTenantDb } from "@cosmicdrift/kumiko-framework/internal/row-level-security";
import { createTestUser, TestUsers } from "@cosmicdrift/kumiko-framework/seeding";
import {
  buildMultipartBody,
  patchFileInstanceofForBunTest,
  seedRowViaEventStore,
  setupTestStackForSuite,
  userOfNewTenant,
} from "@cosmicdrift/kumiko-testing/helpers";
import type { TestStackOptions } from "@cosmicdrift/kumiko-testing/stack";
import { isPlainObject } from "@cosmicdrift/kumiko-types/type-guards";
import * as z from "zod";
import { identityFeatures } from "../../__tests__/feature-bundles.ts";
import { createConfigAccessorFactory } from "../../config/feature.ts";
import { createConfigResolver } from "../../config/resolver.ts";
import { createRendererFoundationFeature } from "../../renderer-foundation/feature.ts";
import { createRendererMailHtmlFeature } from "../../renderer-mail-html/index.ts";
import {
  createTemplateResolverApi,
  type ResolveLayoutRequest,
  type ResolveRequest,
} from "../api.ts";
import { createTemplateResolverFeature, type TemplateResolverOptions } from "../feature.ts";
import { type TemplateResourceRow, templateResourcesTable } from "../table.ts";
import { TEMPLATE_KINDS } from "../web/constants.ts";
import { TemplateResolverHandlers, TemplateResolverQueries } from "../web/qualified-names.ts";
import { tenantEditableTemplates } from "./tenant-editable-fixture.ts";

type Row = Record<string, unknown>;
type OperationName =
  keyof typeof TemplateResolverHandlers | keyof typeof TemplateResolverQueries | (string & {});

const OPERATIONS: Readonly<Record<string, string>> = {
  ...TemplateResolverHandlers,
  ...TemplateResolverQueries,
};

export type SavedTemplate = {
  id: string;
  slug: string;
  status: string;
  version: number;
  isNew: boolean;
  scope: string;
  tenantId: string;
  content: string | null;
  meta: string | null;
  active: { version: number; since: string } | null;
};

type Block = { id: string; type: string; text?: string; each?: string; resource?: string };

export type DocumentBlocks = {
  base: { scope: string; version: number };
  status: string;
  blocks: Block[];
  meta: Row;
  variablesDeclaredByFeature: boolean;
  allowedBlocks: string[];
  resourceKeys: string[];
};

export type DocumentTarget = { slug: string; kind: string; region?: string; locale?: string };

export const PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

export const PDF_FILE = Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n");
const PNG = { name: "banner.png", type: "image/png" };

export type TemplateSuiteOptions = TemplateResolverOptions & {
  /** Slugs every TenantAdmin may edit besides the ones `freshSlug` hands out; "none" mounts the
   *  feature without any edit policy. */
  readonly openSlugs?: readonly string[] | "none";
  readonly features?: readonly FeatureDefinition[];
  /** Mounts config, user and tenant with a config resolver and accessor. */
  readonly identity?: boolean;
  /** Mounts the files feature with this storage. */
  readonly files?: TestStackOptions["files"];
  readonly extraContext?: TestStackOptions["extraContext"];
};

const template = (kind: string, content: string, slug: string, overrides: Row) => ({
  slug,
  kind,
  locale: "de",
  content,
  contentFormat: "html",
  variableSchema: {},
  linkedResources: {},
  ...overrides,
});
export const mail = (slug: string, overrides: Row = {}) =>
  template("mail", "<p>Hallo</p>", slug, { meta: { subject: "Hallo" }, ...overrides });
export const pdf = (slug: string, overrides: Row = {}) =>
  template("document-pdf", "<p>Rechnung</p>", slug, overrides);
export const textBlock = (slug: string, overrides: Row = {}) =>
  template("text-block", "Impressum", slug, { contentFormat: "markdown", ...overrides });
export const layout = (kind: "mail-layout" | "pdf-layout", slug: string, overrides: Row = {}) =>
  template(kind, "<div data-content></div>", slug, overrides);

/** Changes of a mail whose body and subject say the same text. */
export const says = (text: string, more: Row = {}) => ({
  content: `<p>${text}</p>`,
  meta: { subject: text },
  ...more,
});

/** A bundle with the same text in one locale. */
export const bundle = (slug: string, text: string, kind = "mail", locale = "de") => {
  const body = `<p>${text}</p>`;
  const translation = kind === "mail" ? { body, meta: { subject: text } } : { body };
  return { slug, kind, contentFormat: "html", locales: { [locale]: translation } };
};

type NotificationOptions = Omit<Parameters<FeatureRegistrar["notification"]>[0], "name">;

/** A feature whose notifications hang on its `create` handler and reach nobody. */
export function mailerFeature(name: string, notifications: Record<string, NotificationOptions>) {
  return defineFeature(name, (r) => {
    r.writeHandler({
      name: "create",
      schema: z.object({}),
      access: { roles: ["TenantAdmin"] },
      handler: async () => ({ isSuccess: true as const, data: {} }),
    });
    for (const [notification, options] of Object.entries(notifications)) {
      r.notification({
        name: notification,
        trigger: { on: "create" },
        recipient: () => null,
        data: () => ({}),
        ...options,
      });
    }
  });
}

export const LOCKED = "403 access_denied template_not_tenant_editable";
export const NOT_FOUND = "404 not_found template_resource_not_found";

/** What renders mails; a notification with a mail template does not boot without it. */
export const mailRenderer = () => [
  createRendererFoundationFeature(),
  createRendererMailHtmlFeature(),
];

/** Status, code, reason and `path:code` per field, so a table can hold the whole refusal. */
function refusalText(error: { httpStatus: number; code: string; details?: unknown }): string {
  const details = isPlainObject(error.details) ? error.details : {};
  const fields = Array.isArray(details["fields"]) ? details["fields"] : [];
  return [
    error.httpStatus,
    error.code,
    ...(typeof details["reason"] === "string" ? [details["reason"]] : []),
    ...fields.map((field) => `${field.path}:${field.code}`),
  ].join(" ");
}

export function templateSuite(options: TemplateSuiteOptions = {}) {
  const { openSlugs = [], features = [], identity, files, extraContext, ...resolver } = options;
  if (files) patchFileInstanceofForBunTest();
  const pool = Array.from({ length: 80 }, (_, index) => `template-${index + 1}`);
  const policy =
    openSlugs === "none"
      ? {}
      : { tenantEditable: tenantEditableTemplates(TEMPLATE_KINDS, [...pool, ...openSlugs]) };
  const stack = setupTestStackForSuite(() => ({
    features: [
      ...(files ? [createFilesFeature()] : []),
      ...(identity ? identityFeatures() : []),
      createTemplateResolverFeature({ ...policy, ...resolver }),
      ...features,
    ],
    ...(files && { files }),
    extraContext: (deps) => {
      const configResolver = createConfigResolver();
      const configAccessorFactory = createConfigAccessorFactory(deps.registry, configResolver);
      return {
        ...(identity && { configResolver, configAccessorFactory }),
        ...(typeof extraContext === "function" ? extraContext(deps) : extraContext),
      };
    },
  }));

  const as = (user: SessionUser = userOfNewTenant()) => {
    const operation = (name: OperationName, payload: object) => {
      const type = OPERATIONS[name] ?? name;
      return { type, payload, isQuery: type.includes(":query:") };
    };
    const call = <T = SavedTemplate>(name: OperationName, input: object = {}): Promise<T> => {
      const { type, payload, isQuery } = operation(name, input);
      return isQuery
        ? stack.http.queryOk<T>(type, payload, user)
        : stack.http.writeOk<T>(type, payload, user);
    };
    const error = (name: OperationName, input: object = {}) => {
      const { type, payload, isQuery } = operation(name, input);
      return isQuery
        ? stack.http.queryErr(type, payload, user)
        : stack.http.writeErr(type, payload, user);
    };
    const refusal = async (name: OperationName, input: object = {}) =>
      refusalText(await error(name, input));
    const blocks = (target: DocumentTarget) =>
      call<DocumentBlocks>("documentBlocks", { locale: "de", ...target });
    const patch = async (target: DocumentTarget, ops: readonly object[]) => {
      const { base } = await blocks(target);
      return { locale: "de", ...target, base, ops };
    };
    /** Uploads a file to the files feature and returns its id. */
    const upload = async (bytes: Uint8Array, file = PNG, fields: Record<string, string> = {}) => {
      const form = new FormData();
      for (const [name, value] of Object.entries(fields)) form.append(name, value);
      form.append("file", new File([Buffer.from(bytes)], file.name, { type: file.type }));
      const { body, contentType } = await buildMultipartBody(form);
      const authorization = `Bearer ${await stack.jwt.sign(user)}`;
      const response = await stack.app.request("/api/files", {
        method: "POST",
        headers: { Authorization: authorization, "Content-Type": contentType },
        body,
      });
      const uploaded: { id: string } = await response.json();
      if (response.status !== 201) throw new Error(`upload answered ${response.status}`);
      return uploaded.id;
    };
    return {
      user,
      call,
      error,
      refusal,
      blocks,
      /** Patches the version `blocks` reports right now. */
      patch: async (target: DocumentTarget, ops: readonly object[]) =>
        call("patchDraft", await patch(target, ops)),
      patchRefusal: async (target: DocumentTarget, ops: readonly object[]) =>
        refusal("patchDraft", await patch(target, ops)),
      upload,
      uploadImage: () => upload(Buffer.from(PNG_BASE64, "base64")),
      uploadPdf: () => upload(PDF_FILE, { name: "offer.pdf", type: "application/pdf" }),
      /** The images, files and PDF links of a template by their key. */
      linked: async <T = Row>(id: string): Promise<T> => {
        const found = await call<{ linkedResources: string | null } | null>("findById", { id });
        return JSON.parse(found?.linkedResources ?? "{}");
      },
      save: (payload: object) => call("upsertTenant", payload),
      saveSystem: (payload: object) => call("upsertSystem", payload),
      find: (id: string) => call<SavedTemplate | null>("findById", { id }),
      /** What a render of this user's tenant gets. */
      served: (slug: string, request: Partial<ResolveRequest> = {}) =>
        resolverApi().resolveTemplate({
          tenantId: user.tenantId,
          slug,
          kind: "mail",
          locale: "de",
          ...request,
        }),
      servedLayout: (slug: string, request: Partial<ResolveLayoutRequest> = {}) =>
        resolverApi().resolveLayout({
          tenantId: user.tenantId,
          slug,
          kind: "mail-layout",
          locale: "de",
          ...request,
        }),
    };
  };
  /** The stored row with this id, or the only one these columns match. */
  const storedRow = async (where: string | Row) => {
    const columns = typeof where === "string" ? { id: where } : where;
    const rows = await selectMany<TemplateResourceRow>(stack.db, templateResourcesTable, columns);
    const [row] = rows;
    if (row === undefined || rows.length > 1) {
      throw new Error(`${rows.length} template rows match ${JSON.stringify(columns)}`);
    }
    return { ...row, id: String(row.id) };
  };
  /** A stored file: its tenant, its storage key and its bytes. */
  const storedFile = async (id: string) => {
    type FileRow = { storageKey: string; tenantId: TenantId };
    const [row] = await selectMany<FileRow>(stack.db, fileRefsTable, { id });
    if (row === undefined || !files) throw new Error(`no stored file ${id}`);
    return { ...row, bytes: await files.storageProvider.read(row.storageKey) };
  };
  /** Erases the record of a stored file, so that links to it lead nowhere. */
  const forgetFile = async (id: string) => {
    const { tenantId } = await storedFile(id);
    const db = createTenantDb({
      db: stack.db,
      tenantId,
      mode: "system",
      reason: "test erases a linked file",
    });
    const executor = createEventStoreExecutor(fileRefsTable, fileRefEntity, {
      entityName: "fileRef",
    });
    const forgotten = await executor.forget({ id }, createSystemUser(tenantId), db);
    if (!forgotten.isSuccess) throw new Error(`forgetting ${id} failed`);
  };
  const resolverApi = () => createTemplateResolverApi(stack.db, stack.registry);

  return {
    stack,
    as,
    system: as(TestUsers.systemAdmin),
    /** A SystemAdmin whose session is in the system tenant. */
    inSystemTenant: as(createTestUser({ roles: ["SystemAdmin"], tenantId: SYSTEM_TENANT_ID })),
    resolverApi,
    storedRow,
    storedFile,
    forgetFile,
    /** Stores a row past the write handlers, active and in the scope its tenant implies. */
    seedRow: ({ tenantId, variableSchema, linkedResources, meta, ...row }: Row) =>
      seedRowViaEventStore(stack.db, templateResourcesTable, {
        status: "active",
        ...row,
        tenantId,
        scope: tenantId === SYSTEM_TENANT_ID ? "system" : "tenant",
        variableSchema: JSON.stringify(variableSchema ?? {}),
        linkedResources: JSON.stringify(linkedResources ?? {}),
        meta: meta ? JSON.stringify(meta) : null,
      }),
    /** A slug no other case uses, open to every TenantAdmin in every kind. */
    freshSlug: () => {
      const slug = pool.shift();
      if (slug === undefined) throw new Error("templateSuite: the pool of open slugs is empty");
      return slug;
    },
  };
}
