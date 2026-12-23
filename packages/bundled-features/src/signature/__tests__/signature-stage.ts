import { afterAll, beforeEach } from "bun:test";
import {
  buildEntityTable,
  createEventStoreExecutor,
  selectMany,
} from "@cosmicdrift/kumiko-framework/db";
import {
  createEntity,
  createTextField,
  defineFeature,
  type FeatureDefinition,
  type SessionUser,
  SYSTEM_TENANT_ID,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import {
  createFilesFeature,
  createInMemoryFileProvider,
  fileRefEntity,
  fileRefsTable,
} from "@cosmicdrift/kumiko-framework/files";
import {
  createTenantDb,
  outcomeOf,
  runJob,
  storedEvents,
  userOfNewTenant,
  withEnvForSuite,
} from "@cosmicdrift/kumiko-testing/helpers";
import type { TestStack, TestStackOptions } from "@cosmicdrift/kumiko-testing/stack";
import { PDFDocument } from "pdf-lib";
import { identityFeatures, userDataRightsFeatures } from "../../__tests__/feature-bundles.ts";
import { createConfigAccessorFactory, createConfigResolver } from "../../config/index.ts";
import { createRendererFoundationFeature } from "../../renderer-foundation/index.ts";
import { createRendererPuppeteerClientFeature } from "../../renderer-puppeteer-client/feature.ts";
import { createTemplateResolverFeature } from "../../template-resolver/index.ts";
import { signatureRequestTable, signatureSignerTable } from "../entity.ts";
import { createSignatureFeature } from "../feature.ts";
import type { SignatureLinkDelivery, SignatureOptions } from "../options.ts";
import {
  type SignatureEvents,
  SignatureHandlers,
  type SignatureJobs,
  SignatureQueries,
} from "../web/constants.ts";
import { makePng, toBase64 } from "./png-fixture.ts";

export const LINK_SECRET = "signature-test-link-secret-0123456789";
export const DRAWN = toBase64(makePng());
export const provider = createInMemoryFileProvider();
/** The last link delivered per signer. */
export const deliveries = new Map<string, SignatureLinkDelivery>();

const text = { required: true, maxLength: 100, personal: false, reason: "test_fixture" } as const;

// Members see the leases of their team, everyone else sees all of the tenant.
const leaseEntity = createEntity({
  name: "lease",
  table: "signature_test_leases",
  softDelete: true,
  fields: { teamId: createTextField(text) },
  access: {
    read: {
      TenantAdmin: "all",
      CustomRole: "all",
      TenantMember: {
        kind: "where",
        where: (user, ctx) => ({
          sqlText: `${ctx.tableName}.team_id = $${ctx.paramStart}`,
          params: [user.claims?.["team"] ?? null],
        }),
      },
    },
  },
});
export const leaseFeature = defineFeature("signature-test-lease", (r) => {
  r.entity(leaseEntity);
});
const leaseExecutor = createEventStoreExecutor(buildEntityTable(leaseEntity), leaseEntity, {
  entityName: "lease",
});
const fileExecutor = createEventStoreExecutor(fileRefsTable, fileRefEntity, {
  entityName: "fileRef",
});

// The jobs of the feature run for every active tenant: here only for the one a test asks for.
let jobTenant: TenantId = SYSTEM_TENANT_ID;

export function signatureApp(
  options: Partial<SignatureOptions> = {},
  furtherFeatures: readonly FeatureDefinition[] = [],
): TestStackOptions {
  const configResolver = createConfigResolver();
  return {
    features: [
      ...identityFeatures(),
      ...userDataRightsFeatures(),
      createFilesFeature(),
      createTemplateResolverFeature(),
      createRendererFoundationFeature(),
      createRendererPuppeteerClientFeature(),
      leaseFeature,
      ...furtherFeatures,
      createSignatureFeature({
        hostEntities: ["lease"],
        retention: { keepFor: "10y", unfinishedKeepFor: "0h" },
        linkSecret: LINK_SECRET,
        signaturePageUrl: "https://app.example/sign",
        deliverLink: async (_ctx, delivery) => {
          deliveries.set(delivery.signerId, delivery);
        },
        ...options,
      }),
    ],
    files: { storageProvider: provider },
    extraContext: ({ registry }) => ({
      configResolver,
      configAccessorFactory: createConfigAccessorFactory(registry, configResolver),
    }),
    jobs: {
      // The sweep runs every five minutes; a scheduled run would race the one a test starts.
      scheduleCronJobs: false,
      consumerLane: "worker",
      getActiveTenantIds: async () => [jobTenant],
    },
    anonymousAccess: { defaultTenantId: SYSTEM_TENANT_ID },
    trustedProxyHops: 1,
  };
}

/** A PDF with one empty page per entry of `pages`. */
export async function pdfOf(...pages: readonly [number, number][]): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  for (const size of pages) pdf.addPage(size);
  return pdf.save();
}

const A4: [number, number] = [595, 842];

/** The print service: a real local server that keeps the HTML and answers with a one-page PDF. */
export function printServiceForSuite() {
  const token = "signature-test-service-token";
  type Printer = { printed: string[]; refusal?: number; whilePrinting?: () => Promise<unknown> };
  const printer: Printer = { printed: [] };
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(request) {
      const isPrintCall =
        new URL(request.url).pathname === "/render" &&
        request.headers.get("Authorization") === `Bearer ${token}`;
      if (!isPrintCall) return new Response("unauthorized", { status: 401 });
      if (printer.refusal) return Response.json({ error: "refused" }, { status: printer.refusal });
      const { html }: { html: string } = await request.json();
      printer.printed.push(html);
      await printer.whilePrinting?.();
      const headers = { "Content-Type": "application/pdf" };
      return new Response((await pdfOf(A4)).slice(), { headers });
    },
  });
  withEnvForSuite({
    PUPPETEER_SERVICE_URL: `http://127.0.0.1:${server.port}`,
    PUPPETEER_AUTH_TOKEN: token,
    PUPPETEER_CLIENT_MAX_RETRIES: "0",
  });
  beforeEach(() => {
    Object.assign(printer, { printed: [], refusal: undefined, whilePrinting: undefined });
  });
  afterAll(() => server.stop(true));
  return printer;
}

let callers = 0;

/** A call without a session, from an address of its own unless one is given. */
export function anonymously(stack: TestStack, type: string, payload: object, address?: string) {
  callers += 1;
  const from = { "x-forwarded-for": address ?? `198.51.${callers >> 8}.${callers % 256}` };
  return stack.http.raw("POST", "/api/write", { type, payload }, from);
}

type StoredFile = {
  readonly id: string;
  readonly storageKey: string;
  readonly mimeType: string;
  readonly entityType: string | null;
  readonly entityId: string | null;
};
type StoredRequest = {
  readonly status: string;
  readonly documentFileId: string;
  readonly documentSha256: string;
  readonly completedFileId: string;
};
type StoredSigner = {
  readonly imageFileId: string;
  readonly linkAnchor: string;
  readonly linkSentAt: Temporal.Instant | null;
  readonly viewCount: number;
};
export type Page = {
  readonly rows: readonly { readonly id: string }[];
  readonly nextCursor: string | null;
  readonly total?: number;
};

/** What a user does with signature requests in their tenant, a new one unless a user is given. */
export function signaturesOf(stack: TestStack, user: SessionUser = userOfNewTenant()) {
  const { tenantId } = user;
  const tenantDb = () =>
    createTenantDb({
      db: stack.db,
      tenantId,
      mode: "system",
      reason: "test stores the lease and the document a signature request refers to",
    });
  async function one<T>(rows: Promise<readonly T[]>): Promise<T> {
    const [row] = await rows;
    if (row === undefined) throw new Error("row missing");
    return row;
  }
  const outcome = async (handler: string, payload: object) =>
    outcomeOf(await stack.http.write(handler, payload, user));

  async function lease(teamId = "team-a"): Promise<string> {
    const created = await leaseExecutor.create({ teamId }, user, tenantDb());
    if (!created.isSuccess) throw new Error(created.error.message);
    return String(created.data.id);
  }
  /** A file the user has uploaded. */
  async function upload(content?: Uint8Array, mimeType = "application/pdf"): Promise<string> {
    const bytes = content ?? (await pdfOf(A4));
    const storageKey = `${tenantId}/signature/${crypto.randomUUID()}`;
    await provider.write(storageKey, bytes, mimeType);
    const file = { storageKey, fileName: "contract.pdf", mimeType, size: bytes.length };
    const created = await fileExecutor.create(file, user, tenantDb());
    if (!created.isSuccess) throw new Error(created.error.message);
    return String(created.data.id);
  }
  const requestPayload = async (options: object = {}, names: readonly string[] = ["Ada"]) => ({
    documentFileId: await upload(),
    title: "Rental agreement",
    subjectType: "protocol",
    subjectId: "handover",
    hostType: "lease",
    hostId: "hostId" in options ? options.hostId : await lease(),
    signers: names.map((name, index) => ({ name, email: `signer${index}@example.test` })),
    ...options,
  });

  return {
    user,
    outcome,
    lease,
    upload,
    requestPayload,
    /** A request to sign, with the id of a signer per name. */
    request: async <const Names extends readonly string[]>(names: Names, options?: object) =>
      stack.http.writeOk<{ requestId: string; signerIds: { [Index in keyof Names]: string } }>(
        SignatureHandlers.request,
        await requestPayload(options, names),
        user,
      ),
    signInPerson: (signerId: string, imagePngBase64 = DRAWN) =>
      outcome(SignatureHandlers.signInPerson, { signerId, imagePngBase64 }),
    /** The token of a new link, taken from what is delivered to the signer. */
    async link(signerId: string): Promise<string> {
      await stack.http.writeOk(SignatureHandlers.issueLink, { signerId }, user);
      const [, token] = deliveries.get(signerId)?.url.split("#") ?? [];
      if (token === undefined) throw new Error("no link was delivered");
      return token;
    },
    list: (query: object = {}) =>
      stack.http.queryOk<Page>(SignatureQueries.list, { limit: 200, ...query }, user),
    signersOf: (requestId: string) =>
      stack.http.queryOk<Page>(
        SignatureQueries.signerList,
        { filters: [{ field: "requestId", op: "eq", value: requestId }] },
        user,
      ),
    async run(job: (typeof SignatureJobs)[keyof typeof SignatureJobs]): Promise<void> {
      jobTenant = tenantId;
      await runJob(stack, job);
    },
    storedRequest: (id: string) =>
      one(selectMany<StoredRequest>(stack.db, signatureRequestTable, { id, tenantId })),
    storedSigner: (id: string) =>
      one(selectMany<StoredSigner>(stack.db, signatureSignerTable, { id, tenantId })),
    /** The files of the tenant that are not deleted. */
    files: (where: Partial<StoredFile> = {}) =>
      selectMany<StoredFile>(stack.db, fileRefsTable, { ...where, tenantId, isDeleted: false }),
    deleteFile: (id: string) => fileExecutor.delete({ id }, user, tenantDb()),
    deleteLease: (id: string) => leaseExecutor.delete({ id }, user, tenantDb()),
    moveLease: (id: string, teamId: string) =>
      leaseExecutor.update({ id, changes: { teamId } }, user, tenantDb(), {
        skipOptimisticLock: true,
      }),
    /** The payloads of the stored events of a type. */
    events: async (type: (typeof SignatureEvents)[keyof typeof SignatureEvents]) =>
      (await storedEvents(stack.db, { tenantId, type })).map(({ payload }) => payload),
  };
}

/** What the holder of a link does, each call from another address. */
export function linkHolder(stack: TestStack) {
  const { openByLink, signByLink, declineByLink } = SignatureHandlers;
  return {
    open: async (token: string) => outcomeOf(await anonymously(stack, openByLink, { token })),
    sign: async (token: string, imagePngBase64 = DRAWN) =>
      outcomeOf(await anonymously(stack, signByLink, { token, imagePngBase64 })),
    decline: async (token: string, reason?: string) =>
      outcomeOf(await anonymously(stack, declineByLink, { token, reason })),
  };
}
