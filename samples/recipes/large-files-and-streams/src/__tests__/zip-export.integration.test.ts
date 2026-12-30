import { expect, test } from "bun:test";
import {
  createFilesFeature,
  createInMemoryFileProvider,
} from "@cosmicdrift/kumiko-framework/files";
import { createTestUser } from "@cosmicdrift/kumiko-framework/seeding";
import { setupTestStackForSuite } from "@cosmicdrift/kumiko-testing/helpers";
import { documentExportFeature } from "../feature";

const user = createTestUser({ id: 1, roles: ["User"] });
const stack = setupTestStackForSuite(() => ({
  features: [createFilesFeature(), documentExportFeature],
  files: { storageProvider: createInMemoryFileProvider() },
}));

test("the stored ZIP holds every document and can be downloaded", async () => {
  const { id } = await stack.http.writeOk<{ id: string }>(
    "document-export:write:zip",
    {
      documents: [
        { name: "first.txt", text: "alpha content" },
        { name: "second.txt", text: "beta content" },
      ],
    },
    user,
  );

  const response = await stack.app.request(`/api/files/${id}`, {
    headers: { Authorization: `Bearer ${await stack.jwt.sign(user)}` },
  });
  expect(response.status).toBe(200);
  // The archive is not compressed, so names and contents are readable in the bytes.
  const zip = new TextDecoder().decode(await response.arrayBuffer());
  expect(zip.startsWith("PK")).toBe(true);
  for (const part of ["first.txt", "alpha content", "second.txt", "beta content"]) {
    expect(zip).toContain(part);
  }
});
