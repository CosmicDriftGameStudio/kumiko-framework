// Shared stage of the file tests: one real stack with the files feature, and the calls and sample
// files every suite needs.

import { expect } from "bun:test";
import {
  buildMultipartBody,
  patchFileInstanceofForBunTest,
  setupTestStackForSuite,
  userOfNewTenant,
  waitFor,
} from "@cosmicdrift/kumiko-testing/helpers";
import type { TestStackOptions } from "@cosmicdrift/kumiko-testing/stack";
import { executeRawQuery } from "../../db/queries/raw-sql.ts";
import { selectMany } from "../../db/query.ts";
import {
  createTextField,
  type FeatureDefinition,
  type SessionUser,
  type TenantId,
} from "../../engine/index.ts";
import { createFilesFeature, type FilesFeatureOptions } from "../feature.ts";
import {
  createInMemoryFileProvider,
  type FileRef,
  fileRefsTable,
  type InMemoryFileProvider,
} from "../index.ts";
import type { FileStorageProvider } from "../types.ts";
import { fileUploadLedgerTable } from "../upload-ledger.ts";

const testFixture = { personal: false, reason: "test_fixture" } as const;
export const plainText = createTextField(testFixture);
export const requiredText = createTextField({ ...testFixture, required: true });

export const NONEXISTENT_ID = "00000000-0000-4000-8000-999999999999";
export const DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
export const PDF_TEXT = "%PDF-1.4 minimal";

export const textBytes = (value: string) => new TextEncoder().encode(value);
export const fromHex = (hex: string) => Uint8Array.from(Buffer.from(hex, "hex"));

/** `signature` followed by zeros up to `size` bytes. */
export function paddedBytes(signature: ArrayLike<number>, size: number): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(size);
  bytes.set(signature);
  return bytes;
}
export const pngBytes = (size = 28) => paddedBytes(PNG_SIGNATURE, size);
export const paddedPdf = (size: number) => paddedBytes(textBytes(PDF_TEXT), size);
export const jpegBytes = paddedBytes([0xff, 0xd8, 0xff, 0xe0], 24);
export const oleBytes = paddedBytes([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1], 28);

export const fileOf = (name: string, type: string, content: Uint8Array | string) =>
  new File([typeof content === "string" ? content : Buffer.from(content)], name, { type });
export const pngFile = (name = "photo.png", content = pngBytes()) =>
  fileOf(name, "image/png", content);
export const pdfFile = (name = "doc.pdf", content: Uint8Array | string = PDF_TEXT) =>
  fileOf(name, "application/pdf", content);

/** What `stored` answers for a tenant whose uploads were all refused. */
export const NOTHING_STORED = { rowIds: [], keys: [], ledgerKeys: [] };

/** A `provider` whose storage refuses to delete the keys in `undeletable`. */
export function storageWithOutages() {
  const undeletable = new Set<string>();
  const provider = (storage: InMemoryFileProvider): FileStorageProvider => ({
    ...storage,
    delete: async (key) => {
      if (undeletable.has(key)) throw new Error("simulated storage outage");
      await storage.delete(key);
    },
  });
  return { undeletable, provider };
}

/** The `jobs` option for jobs that run per tenant: they visit every tenant opened with `userOf`. */
export function tenantsWithJobs() {
  const tenantIds: TenantId[] = [];
  return {
    jobs: {
      consumerLane: "worker" as const,
      scheduleCronJobs: false,
      getActiveTenantIds: async () => [...tenantIds],
    },
    userOf(roles: readonly string[] = ["Admin"]): SessionUser {
      const user = userOfNewTenant(roles);
      tenantIds.push(user.tenantId);
      return user;
    },
  };
}

type StoredFileRef = FileRef & { readonly isDeleted: boolean; readonly claimHash: string | null };

type RequestOptions = Pick<RequestInit, "method" | "body"> & { headers?: Record<string, string> };

type FilesStageOptions = Omit<TestStackOptions, "features" | "files"> & {
  readonly features?: readonly FeatureDefinition[];
  /** Options of the files feature: guards, size limits, upload check. */
  readonly routes?: FilesFeatureOptions;
  /** The storage the stack writes to, built on or instead of the in-memory one. */
  readonly provider?: (storage: InMemoryFileProvider) => FileStorageProvider;
};

export function filesStage({
  features = [],
  routes,
  provider = (inMemory) => inMemory,
  ...options
}: FilesStageOptions = {}) {
  patchFileInstanceofForBunTest();
  const storage = createInMemoryFileProvider();
  const stack = setupTestStackForSuite(() => ({
    ...options,
    features: [createFilesFeature(routes), ...features],
    files: { storageProvider: provider(storage) },
  }));

  /** `path` below /api/files; without a user the call carries no session. */
  async function request(
    user: SessionUser | undefined,
    path: string,
    { headers, ...init }: RequestOptions = {},
  ): Promise<Response> {
    const session = user && { Authorization: `Bearer ${await stack.jwt.sign(user)}` };
    return stack.app.request(`/api/files${path && `/${path}`}`, {
      ...init,
      headers: { ...headers, ...session },
    });
  }

  async function post(
    user: SessionUser | undefined,
    file: File | undefined,
    fields: Record<string, string> = {},
    headers: Record<string, string> = {},
  ): Promise<Response> {
    const formData = new FormData();
    for (const [name, value] of Object.entries(fields)) formData.append(name, value);
    if (file) formData.append("file", file);
    const { body, contentType } = await buildMultipartBody(formData);
    return request(user, "", {
      method: "POST",
      headers: { ...headers, "Content-Type": contentType },
      body,
    });
  }

  return {
    stack,
    storage,
    request,
    post,

    /** The answer to an upload that must succeed. */
    async uploaded(user: SessionUser, file: File, fields?: Record<string, string>) {
      const response = await post(user, file, fields);
      expect(response.status).toBe(201);
      const body: FileRef = await response.json();
      return body;
    },

    /** The id of an upload that must succeed; without `fields` it belongs to no field. */
    async upload(user: SessionUser, file: File, fields?: Record<string, string>): Promise<string> {
      return (await this.uploaded(user, file, fields)).id;
    },

    /** An upload without a session that must succeed: `handle` carries the claim on the file. */
    async uploadedAnonymously(
      file: File,
      fields: Record<string, string>,
      headers?: Record<string, string>,
    ) {
      const response = await post(undefined, file, fields, headers);
      expect(response.status).toBe(201);
      const body: { id: string; handle: string } = await response.json();
      return body;
    },

    /** The status each user gets for `path`. */
    async statuses(path: string, ...users: SessionUser[]): Promise<number[]> {
      const statuses: number[] = [];
      for (const user of users) statuses.push((await request(user, path)).status);
      return statuses;
    },

    async fileRow(id: string): Promise<StoredFileRef | undefined> {
      return (await selectMany<StoredFileRef>(stack.db, fileRefsTable, { id }))[0];
    },

    /** Everything uploads left behind in the user's tenant. */
    async stored({ tenantId }: SessionUser) {
      const rows = await selectMany<FileRef>(stack.db, fileRefsTable, { tenantId });
      const ledger = await selectMany<{ storageKey: string }>(stack.db, fileUploadLedgerTable, {
        tenantId,
      });
      return {
        rowIds: rows.map(({ id }) => id),
        keys: storage.keys().filter((key) => key.includes(tenantId)),
        ledgerKeys: ledger.map(({ storageKey }) => storageKey),
      };
    },

    /** Resolves once a transaction waits for a row that another open transaction holds. */
    async rowLockWait(): Promise<void> {
      const waiting = () =>
        executeRawQuery(
          stack.db,
          `SELECT pid FROM pg_stat_activity
            WHERE datname = current_database() AND wait_event_type = 'Lock'
              AND wait_event = 'transactionid'`,
        );
      await waitFor(async () => (await waiting()).length > 0, {
        delays: Array<number>(40).fill(50),
      });
    },

    /** The generic handlers of an entity over HTTP. An update expects version 1 unless told. */
    records(feature: string, entity: string) {
      const write = `${feature}:write:${entity}`;
      const updateOf = (id: string, changes: Record<string, unknown>, version = 1) => ({
        id,
        version,
        changes,
      });
      return {
        async create(user: SessionUser, values: Record<string, unknown>): Promise<string> {
          return (await stack.http.writeOk<{ id: string }>(`${write}:create`, values, user)).id;
        },
        createErr: (user: SessionUser, values: Record<string, unknown>) =>
          stack.http.writeErr(`${write}:create`, values, user),
        update: (user: SessionUser, ...change: Parameters<typeof updateOf>) =>
          stack.http.writeOk(`${write}:update`, updateOf(...change), user),
        updateErr: (user: SessionUser, ...change: Parameters<typeof updateOf>) =>
          stack.http.writeErr(`${write}:update`, updateOf(...change), user),
        detail: (user: SessionUser, id: string) =>
          stack.http.queryOk<Record<string, unknown>>(
            `${feature}:query:${entity}:detail`,
            { id },
            user,
          ),
      };
    },
  };
}
