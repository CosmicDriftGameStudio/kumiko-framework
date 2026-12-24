import { expect } from "bun:test";
import { createConfigFeature } from "@cosmicdrift/kumiko-bundled-features/config";
import { createFileFoundationFeature } from "@cosmicdrift/kumiko-bundled-features/file-foundation";
import {
  createFilesFeature,
  createInMemoryFileProvider,
} from "@cosmicdrift/kumiko-framework/files";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import {
  buildMultipartBody,
  patchFileInstanceofForBunTest,
  setupTestStackForSuite,
} from "@cosmicdrift/kumiko-testing/helpers";
import { inspectionChecklistFeature } from "../feature";

const PROTOCOL_CREATE = "inspection-checklist:write:inspection-protocol:create";
const PROTOCOL_UPDATE = "inspection-checklist:write:inspection-protocol:update";
const PROTOCOL_DETAIL = "inspection-checklist:query:inspection-protocol:detail";
export const PLAN_CREATE = "inspection-checklist:write:inspection-plan:create";
export const CREATE_FROM_PLAN = "inspection-checklist:write:inspection-protocol:create-from-plan";

const JPEG_BYTES = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, ...Array(10).fill(0)]);
const PDF_BYTES = new TextEncoder().encode("%PDF-1.4\n%test\n");

const UploadFiles = {
  jpeg: { name: "pump.jpg", type: "image/jpeg", bytes: JPEG_BYTES },
  pdf: { name: "report.pdf", type: "application/pdf", bytes: PDF_BYTES },
} as const;

const tenantId = testTenantId(1);
export const admin = createTestUser({ id: 1, tenantId, roles: ["Admin"] });
export const inspector = createTestUser({ id: 4, tenantId, roles: ["Inspector"] });
export const viewer = createTestUser({ id: 2, tenantId, roles: ["Viewer"] });
export const otherTenantAdmin = createTestUser({
  id: 3,
  tenantId: testTenantId(2),
  roles: ["Admin"],
});

type User = typeof admin;
export type Row = Record<string, unknown>;
type Protocol = { readonly id: string; readonly version: number };
type UploadTarget = {
  readonly entityId?: string;
  readonly fieldName?: string;
  readonly subField?: string;
};

export function measurement(measured: number | undefined, extra: Row = {}): Row {
  return { label: "Pressure", kind: "measurement", min: 180, max: 200, measured, ...extra };
}

/** A check that failed, with everything a failed row needs. */
export const failedCheck = (...photos: string[]): Row => ({
  label: "Guard",
  kind: "check",
  result: "not_ok",
  finding: "Cracked",
  photos,
});

export function useInspectionStack() {
  patchFileInstanceofForBunTest();
  const stack = setupTestStackForSuite(() => ({
    features: [
      createConfigFeature(),
      createFileFoundationFeature(),
      createFilesFeature(),
      inspectionChecklistFeature,
    ],
    files: { storageProvider: createInMemoryFileProvider() },
  }));
  const authorization = async (user: User) => `Bearer ${await stack.jwt.sign(user)}`;

  async function upload(
    asUser: User,
    target: UploadTarget,
    file: (typeof UploadFiles)[keyof typeof UploadFiles] = UploadFiles.jpeg,
  ) {
    const form = new FormData();
    for (const [name, value] of Object.entries({ entityType: "inspection-protocol", ...target })) {
      form.append(name, value);
    }
    form.append("file", new File([file.bytes], file.name, { type: file.type }));
    const { body, contentType } = await buildMultipartBody(form);
    const response = await stack.app.request("/api/files", {
      method: "POST",
      headers: { Authorization: await authorization(asUser), "Content-Type": contentType },
      body,
    });
    const { id = "" }: { id?: string } = await response.json();
    return { status: response.status, id };
  }

  async function pendingPhoto(asUser: User = admin): Promise<string> {
    const { status, id } = await upload(asUser, { fieldName: "checkpoints", subField: "photos" });
    expect(status).toBe(201);
    return id;
  }

  async function pendingDocument(): Promise<string> {
    const target = { fieldName: "checkpoints", subField: "documents" };
    const { status, id } = await upload(admin, target, UploadFiles.pdf);
    expect(status).toBe(201);
    return id;
  }

  async function fileStatus(fileId: string, asUser: User = admin): Promise<number> {
    const headers = { Authorization: await authorization(asUser) };
    return (await stack.app.request(`/api/files/${fileId}`, { headers })).status;
  }

  /** Creates a protocol and answers with what an update needs next to `changes`. */
  async function createProtocol(payload: Row, asUser: User = admin): Promise<Protocol> {
    const { id } = await stack.http.writeOk<Protocol>(PROTOCOL_CREATE, payload, asUser);
    return { id, version: 1 };
  }

  const updateProtocol = (protocol: Protocol, changes: Row, asUser: User = admin) =>
    stack.http.writeOk(PROTOCOL_UPDATE, { ...protocol, changes }, asUser);

  async function checkpointsOf({ id }: { readonly id: string }): Promise<Row[]> {
    const detail = await stack.http.queryOk<{ checkpoints: Row[] }>(PROTOCOL_DETAIL, { id }, admin);
    return detail.checkpoints;
  }

  return {
    stack,
    upload,
    pendingPhoto,
    pendingDocument,
    fileStatus,
    createProtocol,
    updateProtocol,
    checkpointsOf,
    createError: (payload: Row, asUser: User = admin) =>
      stack.http.writeErr(PROTOCOL_CREATE, payload, asUser),
    updateError: (protocol: Protocol, changes: Row, asUser: User = admin) =>
      stack.http.writeErr(PROTOCOL_UPDATE, { ...protocol, changes }, asUser),
  };
}
