// The receipts upload form: files arrive pending under the form, the handler moves each one onto
// a receipt record. Real HTTP upload route plus the real rental feature.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { setupAppTestStack } from "@cosmicdrift/kumiko-dev-server/testing";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import {
  createFilesFeature,
  createInMemoryFileProvider,
  fileRefsTable,
} from "@cosmicdrift/kumiko-framework/files";
import { createTestUser } from "@cosmicdrift/kumiko-framework/seeding";
import {
  buildMultipartBody,
  outcomeOf,
  patchFileInstanceofForBunTest,
} from "@cosmicdrift/kumiko-testing/helpers";
import type { TestStack } from "@cosmicdrift/kumiko-testing/stack";
import { rentalFeature } from "../features/rental/feature";

const UPLOAD_SCREEN = "rental:screen:upload-standard-layout";
const RECEIPTS_UPLOAD = "rental:write:receipts-upload";

let stack: TestStack;
const owner = createTestUser({ id: 1, roles: ["Admin"] });
const other = createTestUser({ id: 2, roles: ["Admin"] });

beforeAll(async () => {
  patchFileInstanceofForBunTest();
  stack = await setupAppTestStack([createFilesFeature(), rentalFeature], {
    files: { storageProvider: createInMemoryFileProvider() },
  });
});
afterAll(() => stack.cleanup());

test("exposé: a caller without the TenantAdmin role is rejected before anything renders", async () => {
  const refused = await stack.http.write(
    "rental:write:generate-property-expose",
    { propertyAddress: "Lindenstraße 14", propertySummary: "Altbau", photos: [] },
    createTestUser({ id: 2, roles: ["User"] }),
  );
  expect(await outcomeOf(refused)).toBe("403 access_denied");
});

describe("rental:write:receipts-upload", () => {
  const PENDING = { entityType: UPLOAD_SCREEN, fieldName: "belege", entityId: null };

  async function uploadToForm(user: typeof owner, fileName: string): Promise<string> {
    const form = new FormData();
    form.append("actionForm", UPLOAD_SCREEN);
    form.append("fieldName", "belege");
    form.append("file", new File(["%PDF-1.4 minimal"], fileName, { type: "application/pdf" }));
    const { body, contentType } = await buildMultipartBody(form);
    const authorization = `Bearer ${await stack.jwt.sign(user)}`;
    const headers = { authorization, "content-type": contentType };
    const response = await stack.app.request("/api/files", { method: "POST", headers, body });
    expect(response.status).toBe(201);
    const { id }: { id: string } = await response.json();
    return id;
  }

  const storedFile = async (id: string) => (await selectMany(stack.db, fileRefsTable, { id }))[0];
  const submitError = async (...belege: string[]) =>
    (await stack.http.writeErr(RECEIPTS_UPLOAD, { belege }, owner)).code;

  test("a form upload is pending under the screen, then bound to a receipt by the handler, once", async () => {
    const id = await uploadToForm(owner, "Rechnung-Oktober.pdf");
    expect(await storedFile(id)).toMatchObject(PENDING);

    const result = await stack.http.writeOk(RECEIPTS_UPLOAD, { belege: [id] }, owner);
    expect(result).toEqual({ count: 1, belege: [{ label: "Rechnung-Oktober.pdf" }] });
    const bound = await storedFile(id);
    expect(bound).toMatchObject({ entityType: "receipt", fieldName: "datei" });
    expect(bound?.["entityId"]).toBeString();

    expect(await submitError(id)).toBe("unprocessable");
  });

  test("another user's upload is refused and nothing of the batch is written", async () => {
    const mine = await uploadToForm(owner, "mein-beleg.pdf");
    const foreign = await uploadToForm(other, "fremd.pdf");
    expect(await submitError(mine, foreign)).toBe("unprocessable");
    expect(await storedFile(mine)).toMatchObject(PENDING);
    expect(await storedFile(foreign)).toMatchObject(PENDING);
  });

  test("an id that was never uploaded is refused", async () => {
    expect(await submitError(crypto.randomUUID())).toBe("unprocessable");
  });
});
