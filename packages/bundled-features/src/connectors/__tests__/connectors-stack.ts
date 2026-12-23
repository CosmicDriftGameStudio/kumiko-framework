import { afterAll, beforeEach, expect } from "bun:test";
import { createHash } from "node:crypto";
import { configurePiiSubjectKms, InMemoryKmsAdapter } from "@cosmicdrift/kumiko-framework/crypto";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import type { FeatureDefinition } from "@cosmicdrift/kumiko-framework/engine";
import {
  createFilesFeature,
  createInMemoryFileProvider,
  type InMemoryFileProvider,
} from "@cosmicdrift/kumiko-framework/files";
import { generateId } from "@cosmicdrift/kumiko-framework/utils";
import {
  resetPiiSubjectKmsForTests,
  setupTestStackForSuite,
  userOfNewTenant,
} from "@cosmicdrift/kumiko-testing/helpers";
import { createComplianceProfilesFeature } from "../../compliance-profiles/index.ts";
import { createConfigFeature } from "../../config/feature.ts";
import { createFilesTenantDataFeature } from "../../files-tenant-data/index.ts";
import { createTenantFeature } from "../../tenant/feature.ts";
import { createTenantLifecycleFeature } from "../../tenant-lifecycle/index.ts";
import {
  CONNECTOR_ROUTE_PATHS,
  ConnectorHandlers,
  ConnectorQueries,
  DEFAULT_CONNECTORS_BASE_PATH,
} from "../constants.ts";
import { createConnectorsFeature } from "../feature.ts";
import { type ConnectorRouteOptions, createConnectorRoutes } from "../routes.ts";
import { inboundFolderTable } from "../schema/inbound-folder.ts";
import { inboundItemTable } from "../schema/inbound-item.ts";
import { pairConnectorDevice, uploadConnectorFile } from "../testing.ts";

export const MAX_UPLOAD_BYTES = 4096;
/** Per tenant, so a test fills only the storage of its own. */
export const STORAGE_QUOTA_BYTES = 400;
export const MAX_SEARCH_NAMES = 8;
export const HEARTBEAT_PATH = `${DEFAULT_CONNECTORS_BASE_PATH}${CONNECTOR_ROUTE_PATHS.heartbeat}`;

type ConnectorRow = {
  id: string;
  name: string;
  status: string;
  lastSeenAt: string | null;
  reportedVersion: string | null;
  syncStatus: string;
  syncDetail: { i18nKey: string; i18nParams?: { count: number } } | null;
};
type TreeRow = {
  id: string;
  kind: "device" | "folder" | "file";
  name: string;
  connectorId: string;
  folderId: string | null;
  fileCount: number | null;
  totalBytes: number;
  receivedAt: string | null;
  deleting: boolean;
};
type TreeLevel = {
  usedBytes: number;
  deletingBytes: number;
  breadcrumb: { label: string }[];
  rows: TreeRow[];
};
type TreePosition = {
  connectorId?: string;
  folderId?: string;
  sort?: string;
  sortDirection?: string;
};
/** Exact bytes, or a size: then they follow from the path, because equal content is one item. */
type Content = number | Uint8Array<ArrayBuffer>;

function bytesOf(path: string, content: Content): Uint8Array<ArrayBuffer> {
  if (typeof content !== "number") return content;
  const seed = createHash("sha256").update(path).digest();
  return new Uint8Array(content).map((_, index) => seed[index % seed.length] ?? 0);
}

/** Status and JSON body of a satellite route in one object: `{ status: 401, error: "…" }`. */
export async function answerOf(response: Response): Promise<Record<string, unknown>> {
  const body: Record<string, unknown> = await response.json();
  return { status: response.status, ...body };
}

export const connectorsOf = async (
  stack: ReturnType<typeof setupTestStackForSuite>,
  admin: ReturnType<typeof userOfNewTenant>,
) => (await stack.http.queryOk<{ rows: ConnectorRow[] }>(ConnectorQueries.list, {}, admin)).rows;

// Shared by all suites of a file: the keys are process-wide, a second set would lock out the first.
const subjectKeys = new InMemoryKmsAdapter();

type SuiteOptions = ConnectorRouteOptions & {
  readonly features?: readonly FeatureDefinition[];
  readonly trustedProxyHops?: number;
  readonly fileProvider?: InMemoryFileProvider;
};

/** One stack for the file; every paired device belongs to a tenant of its own by default. */
export function connectorsSuite(options: SuiteOptions = {}) {
  const { features = [], trustedProxyHops = 0, ...rest } = options;
  const { fileProvider = createInMemoryFileProvider(), ...routes } = rest;
  const stack = setupTestStackForSuite(() => {
    resetPiiSubjectKmsForTests();
    configurePiiSubjectKms(subjectKeys);
    return {
      features: [
        createConfigFeature(),
        createTenantFeature(),
        createComplianceProfilesFeature(),
        createTenantLifecycleFeature(),
        createFilesFeature(),
        createFilesTenantDataFeature(),
        createConnectorsFeature({
          maxStoredBytesPerTenant: STORAGE_QUOTA_BYTES,
          // Small, so that a folder of 25 files takes several batches.
          folderDeleteBatchSize: 10,
          maxSearchNames: MAX_SEARCH_NAMES,
        }),
        ...features,
      ],
      // Generous defaults: most tests start many pairings from the one test address.
      extraRoutes: createConnectorRoutes({
        maxUploadBytes: MAX_UPLOAD_BYTES,
        ...routes,
        pairingLimits: {
          startsPerMinute: 1000,
          maxOpenPerIp: 1000,
          maxOpenTotal: 100000,
          ...routes.pairingLimits,
        },
      }),
      files: { storageProvider: fileProvider },
      // The folder deletion job runs on the worker lane; tests drain it with `runConnectorJobs`.
      jobs: { consumerLane: "worker", queueNamePrefix: `connectors-${generateId()}` },
      now: "2026-11-19T10:00:00Z",
      trustedProxyHops,
    };
  });
  // Every test sends from the same address, so the calls of the tests before would count.
  beforeEach(() => stack.redis.flushNamespace());
  afterAll(() => resetPiiSubjectKmsForTests());

  async function pair(name = "Office server", admin = userOfNewTenant()) {
    const { token, connectorId } = await pairConnectorDevice(stack, admin, { name });
    const { tenantId } = admin;

    const upload = (
      path: string,
      content: Content = 10,
      headers: { sha256?: string; mtime?: string } = {},
    ) => uploadConnectorFile(stack, token, { path, bytes: bytesOf(path, content), ...headers });
    const view = (position: TreePosition = { connectorId }) =>
      stack.http.queryOk<TreeLevel>(ConnectorQueries.inboundFolder, position, admin);
    async function folder(folderName: string, parentId?: string): Promise<TreeRow> {
      const { rows } = await view({ connectorId, folderId: parentId });
      const found = rows.filter((row) => row.kind === "folder" && row.name === folderName);
      const [only] = found;
      if (only === undefined || found.length > 1) {
        throw new Error(`${found.length} folders named ${folderName}`);
      }
      return only;
    }

    return {
      admin,
      token,
      connectorId,
      upload,

      /** A new item: 201 and its id. */
      async deliver(...file: Parameters<typeof upload>): Promise<string> {
        const answer = await answerOf(await upload(...file));
        expect(answer).toEqual({ status: 201, id: expect.any(String), duplicate: false });
        return String(answer["id"]);
      },
      /** Content the connector already delivered: 200 and the id of the item that holds it. */
      async redeliver(...file: Parameters<typeof upload>): Promise<string> {
        const answer = await answerOf(await upload(...file));
        expect(answer).toEqual({ status: 200, id: expect.any(String), duplicate: true });
        return String(answer["id"]);
      },
      async beat(sync?: Record<string, unknown>, version = "1.0.0") {
        const response = await stack.app.request(HEARTBEAT_PATH, {
          method: "POST",
          headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
          body: JSON.stringify({ version, sync }),
        });
        return answerOf(response);
      },
      /** The connector as the admin's list shows it. */
      row: async () => (await connectorsOf(stack, admin)).find(({ id }) => id === connectorId),

      view,
      folder,
      async namesIn(folderName?: string): Promise<string[]> {
        const folderId = folderName === undefined ? undefined : (await folder(folderName)).id;
        return (await view({ connectorId, folderId })).rows.map((row) => row.name);
      },
      async deleteFolder(folderName: string): Promise<string> {
        const { id } = await folder(folderName);
        await stack.http.writeOk(ConnectorHandlers.deleteFolder, { id }, admin);
        return id;
      },
      deleteFile: (id: string) => stack.http.writeOk(ConnectorHandlers.deleteFile, { id }, admin),

      storedItems: () => selectMany<{ id: string }>(stack.db, inboundItemTable, { tenantId }),
      storedFolders: () =>
        selectMany<{ parentId: string | null }>(stack.db, inboundFolderTable, { tenantId }),
      storedKeys: async () => (await fileProvider.list("")).filter((key) => key.includes(tenantId)),
    };
  }

  return { stack, fileProvider, pair };
}
