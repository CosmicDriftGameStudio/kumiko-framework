// runRetentionCleanup is public API: an app test drives the retention run with its own `now`
// and the stack's storage provider, then checks that the file bytes, the file_refs row and the
// entity row are gone and the erasure is on the audit trail.

import { expect, test } from "bun:test";
import {
  createDataRetentionFeature,
  runRetentionCleanup,
} from "@cosmicdrift/kumiko-bundled-features/data-retention";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import {
  createFileContext,
  createFilesFeature,
  createInMemoryFileProvider,
  fileRefsTable,
} from "@cosmicdrift/kumiko-framework/files";
import { getTemporal } from "@cosmicdrift/kumiko-framework/time";
import {
  buildMultipartBody,
  patchFileInstanceofForBunTest,
  setupTestStackForSuite,
  storedEvents,
  userOfNewTenant,
} from "@cosmicdrift/kumiko-testing/helpers";
import { retainedDocsFeature } from "../retained-docs";

const admin = userOfNewTenant(["Admin"]);
const provider = createInMemoryFileProvider();

patchFileInstanceofForBunTest();
const stack = setupTestStackForSuite(() => ({
  features: [createFilesFeature(), createDataRetentionFeature(), retainedDocsFeature],
  files: { storageProvider: provider },
}));

async function upload(): Promise<string> {
  const form = new FormData();
  form.append("entityType", "retained-doc");
  form.append("fieldName", "attachment");
  form.append("file", new File(["%PDF-1.4 minimal"], "doc.pdf", { type: "application/pdf" }));
  const { body, contentType } = await buildMultipartBody(form);
  const authorization = `Bearer ${await stack.jwt.sign(admin)}`;
  const response = await stack.app.request("/api/files", {
    method: "POST",
    headers: { authorization, "content-type": contentType },
    body,
  });
  expect(response.status).toBe(201);
  const { id }: { id: string } = await response.json();
  return id;
}

test("after keepFor + 1 day the row, its bytes and its file_refs row are gone; the erasure is audited", async () => {
  const attachment = await upload();
  const { id } = await stack.http.writeOk<{ id: string }>(
    "retained-docs:write:retained-doc:create",
    { title: "contract", attachment },
    admin,
  );
  const storedFile = () =>
    selectMany<{ storageKey: string }>(stack.db, fileRefsTable, { id: attachment });
  const storageKey = String((await storedFile())[0]?.storageKey);
  expect(await provider.exists(storageKey)).toBe(true);

  const now = getTemporal().Now.instant();
  const result = await runRetentionCleanup({
    db: stack.db,
    registry: stack.registry,
    tenantId: admin.tenantId,
    preloadedTenantPreset: null,
    now: now.add({ hours: 31 * 24 }),
    files: createFileContext(() => Promise.resolve(provider)),
  });

  expect(result).toMatchObject({ hardDeleted: 1, skipped: [] });
  expect(await provider.exists(storageKey)).toBe(false);
  expect(await storedFile()).toEqual([]);
  const detail = "retained-docs:query:retained-doc:detail";
  expect(await stack.http.queryOk(detail, { id }, admin)).toBeNull();
  const events = await storedEvents(stack.db, { aggregateId: id });
  expect(events.map(({ type }) => type)).toContain("retained-doc.forgotten");
});
