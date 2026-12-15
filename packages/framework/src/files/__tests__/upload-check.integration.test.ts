// uploadCheck: an app that locks a tenant's writes refuses its uploads too. Real stack, real HTTP calls.

import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  buildMultipartBody,
  patchFileInstanceofForBunTest,
} from "@cosmicdrift/kumiko-testing/helpers";
import { setupTestStack, type TestStack } from "@cosmicdrift/kumiko-testing/stack";
import { selectMany } from "../../db/query.ts";
import { UnprocessableError, writeFailure } from "../../errors/index.ts";
import { createTestUser, testTenantId } from "../../seeding/seed-users.ts";
import { createFilesFeature } from "../feature.ts";
import { fileRefsTable } from "../file-ref-table.ts";
import { createLocalProvider } from "../local-provider.ts";

const lockedTenant = testTenantId(1);
const lockedUser = createTestUser({ id: 1, tenantId: lockedTenant, roles: ["User"] });
const openUser = createTestUser({ id: 2, tenantId: testTenantId(2), roles: ["User"] });

let storagePath: string;
let stack: TestStack;
let isLocked = true;

beforeAll(async () => {
  patchFileInstanceofForBunTest();
  storagePath = await mkdtemp(join(tmpdir(), "kumiko-upload-check-"));
  stack = await setupTestStack({
    features: [
      createFilesFeature({
        uploadCheck: async ({ user }) =>
          isLocked && user.tenantId === lockedTenant
            ? writeFailure(
                new UnprocessableError("tenant_locked", { i18nKey: "app:errors.locked" }),
              )
            : null,
      }),
    ],
    files: { storageProvider: createLocalProvider(storagePath) },
  });
});

afterAll(async () => {
  await stack.cleanup();
  await rm(storagePath, { recursive: true, force: true });
});

async function upload(as: typeof lockedUser): Promise<Response> {
  const fd = new FormData();
  fd.append("file", new File([Buffer.from("%PDF-1.4 x")], "doc.pdf", { type: "application/pdf" }));
  const { body, contentType } = await buildMultipartBody(fd);
  return stack.app.request("/api/files", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${await stack.jwt.sign(as)}`,
      "Content-Type": contentType,
    },
    body,
  });
}

test("a locked tenant's upload is refused with the check's own text and leaves no file", async () => {
  isLocked = true;
  const res = await upload(lockedUser);

  expect(res.status).toBe(422);
  expect(await res.json()).toEqual({ error: "unprocessable", i18nKey: "app:errors.locked" });
  expect(await selectMany(stack.db, fileRefsTable, { tenantId: lockedTenant })).toHaveLength(0);
});

test("another tenant uploads, and the locked one again after the lock is gone", async () => {
  isLocked = true;
  expect((await upload(openUser)).status).toBe(201);

  isLocked = false;
  expect((await upload(lockedUser)).status).toBe(201);
});
