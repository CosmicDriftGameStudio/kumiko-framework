// Shared stage of the document ingest tests: one real stack with files, tenant lifecycle and the
// ingest foundation. Every test works in a tenant of its own.

import { expect } from "bun:test";
import {
  configuredPiiSubjectKms,
  decryptPiiValueForSubject,
  isPiiCiphertext,
  type SubjectId,
} from "@cosmicdrift/kumiko-framework/crypto";
import {
  createEventStoreExecutor,
  createTenantDb,
  selectMany,
} from "@cosmicdrift/kumiko-framework/db";
import { createSystemUser, type SessionUser } from "@cosmicdrift/kumiko-framework/engine";
import {
  createFilesFeature,
  createInMemoryFileProvider,
  fileRefEntity,
  fileRefsTable,
} from "@cosmicdrift/kumiko-framework/files";
import { setupTestStackForSuite, storedEvents } from "@cosmicdrift/kumiko-testing/helpers";
import type { TestStackOptions } from "@cosmicdrift/kumiko-testing/stack";
import { tenantLifecycleFeatures } from "../../__tests__/feature-bundles.ts";
import { documentExtractsTable } from "../entity.ts";
import { DOCUMENT_INGEST_REQUESTED_EVENT_QN, DOCUMENT_INGEST_SKIPPED_EVENT_QN } from "../events.ts";
import { documentExtractExecutor } from "../executor.ts";
import { createDocumentIngestFoundationFeature } from "../feature.ts";
import { writeIngestPages } from "../pages.ts";

const fileOf = (name: string, type: string, content: string | Uint8Array) =>
  new File([typeof content === "string" ? content : Buffer.from(content)], name, { type });

export const pdfFile = (name = "invoice.pdf", content: string | Uint8Array = "%PDF-1.4 minimal") =>
  fileOf(name, "application/pdf", content);
export const textFile = (name = "notes.txt") => fileOf(name, "text/plain", "no supported type");
export const pngFile = (name = "scan.png") => {
  const content = new Uint8Array(72);
  content.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  return fileOf(name, "image/png", content);
};

export const PAGES = [
  { pageNumber: 1, text: "Rechnung Nr. 4711, Mieterin: Erika Mustermann" },
  { pageNumber: 2, text: "IBAN DE02120300000000202051" },
];
export const META = { provider: "test", ms: 1, needsOcr: false, pagesParsed: 2, totalPages: 2 };

export type UploadedFile = { readonly id: string; readonly storageKey: string };

const fileRefExecutor = createEventStoreExecutor(fileRefsTable, fileRefEntity, {
  entityName: "fileRef",
});

function subjectKeys() {
  const keys = configuredPiiSubjectKms();
  if (!keys) throw new Error("this needs subjectKeysForEachTest()");
  return keys;
}

export const eraseKey = (subject: SubjectId) =>
  subjectKeys().eraseKey(subject, { requestId: "t", eraseReason: "test" });

/** The value behind stored ciphertext; a value stored as plaintext fails the test. */
export async function decrypted(stored: unknown, field: string): Promise<string> {
  expect(isPiiCiphertext(stored)).toBe(true);
  return decryptPiiValueForSubject(subjectKeys(), String(stored), { requestId: "t" }, field);
}

export function ingestStage({ features = [], ...options }: Partial<TestStackOptions> = {}) {
  const stack = setupTestStackForSuite(() => ({
    ...options,
    features: [
      createFilesFeature(),
      ...tenantLifecycleFeatures(),
      createDocumentIngestFoundationFeature(),
      ...features,
    ],
    files: { storageProvider: createInMemoryFileProvider() },
  }));

  const dbOf = ({ tenantId }: SessionUser) => createTenantDb({ db: stack.db, tenantId });
  const systemOf = ({ tenantId }: SessionUser) => createSystemUser(tenantId);

  async function deleteFile(user: SessionUser, id: string): Promise<void> {
    const response = await stack.app.request(`/api/files/${id}`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${await stack.jwt.sign(user)}` },
    });
    expect(response.status).toBe(200);
  }

  async function forgetFile(user: SessionUser, id: string): Promise<void> {
    const forgotten = await fileRefExecutor.forget({ id }, systemOf(user), dbOf(user));
    expect(forgotten).toMatchObject({ isSuccess: true });
  }

  return {
    stack,
    dbOf,
    systemOf,

    /** One pass of the event consumers. */
    runConsumers: () => stack.eventDispatcher?.runOnce(),

    async upload(
      user: SessionUser,
      file = pdfFile(),
      fields: Record<string, string> = {},
    ): Promise<UploadedFile> {
      const body = new FormData();
      for (const [name, value] of Object.entries(fields)) body.append(name, value);
      body.append("file", file);
      const response = await stack.app.request("/api/files", {
        method: "POST",
        headers: { Authorization: `Bearer ${await stack.jwt.sign(user)}` },
        body,
      });
      expect(response.status).toBe(201);
      return response.json();
    },

    /** The two ways a file goes away. */
    remove: { deleted: deleteFile, forgotten: forgetFile },
    restore: (user: SessionUser, id: string) =>
      fileRefExecutor.restore({ id }, systemOf(user), dbOf(user)),

    /** Payloads of the ingest events in the user's tenant, oldest first. */
    async ingestEvents({ tenantId }: SessionUser) {
      const payloadsOf = async (type: string) =>
        (await storedEvents(stack.db, { tenantId, type })).map(({ payload }) => payload);
      return {
        requested: await payloadsOf(DOCUMENT_INGEST_REQUESTED_EVENT_QN),
        skipped: await payloadsOf(DOCUMENT_INGEST_SKIPPED_EVENT_QN),
      };
    },

    /** Writes an extract past every check, as a provider that skips the helper would. */
    async createExtract(user: SessionUser, fileRefId: string): Promise<string> {
      const values = { fileRefId, storageKey: `s3://bucket/${fileRefId}`, meta: META };
      const created = await documentExtractExecutor.create(
        { ...values, pages: writeIngestPages(PAGES) },
        systemOf(user),
        dbOf(user),
      );
      if (!created.isSuccess) throw new Error(`extract refused: ${created.error.message}`);
      return String(created.data.id);
    },

    extractsOf: (fileRefId: string) =>
      selectMany<{ id: string; version: number; pages: string }>(stack.db, documentExtractsTable, {
        fileRefId,
      }),

    /** The pages as the created event of the extract keeps them: ciphertext. */
    async pagesInCreatedEvent(extractId: string): Promise<unknown> {
      const type = "document-extract.created";
      const [created] = await storedEvents(stack.db, { aggregateId: extractId, type });
      return created?.payload["pages"];
    },
  };
}
