// Against the MinIO container of docker-compose. If it is down the tests fail fast, same as
// postgres. The provider contract covers overwriting, missing keys, exists, list and streams.

import { afterAll, beforeAll, expect, test } from "bun:test";
import { requiredEnvFor } from "@cosmicdrift/kumiko-framework/env";
import { TestUsers } from "@cosmicdrift/kumiko-framework/seeding";
import { generateId } from "@cosmicdrift/kumiko-framework/utils";
import {
  describeFileProviderContract,
  setupTestStackForSuite,
} from "@cosmicdrift/kumiko-testing/helpers";
import { createS3ProviderFromEnv } from "../env-helper.ts";
import { createS3Provider } from "../s3-provider.ts";

const requireEnv = requiredEnvFor("S3 integration test", process.env);

// forcePathStyle is deliberately NOT set: it has to follow from the endpoint, because MinIO
// rejects virtual-host-style URLs (bucket.host/key) and every round trip here would fail.
const minio = () =>
  createS3Provider({
    endpoint: requireEnv("MINIO_ENDPOINT"),
    region: requireEnv("MINIO_REGION"),
    accessKeyId: requireEnv("MINIO_ACCESS_KEY"),
    secretAccessKey: requireEnv("MINIO_SECRET_KEY"),
    bucket: requireEnv("MINIO_BUCKET"),
  });
const minioFromEnv = () => createS3ProviderFromEnv("MINIO_");

// Registered before the stack, so a MinIO that is down does not look like a provider bug.
beforeAll(async () => {
  const endpoint = requireEnv("MINIO_ENDPOINT");
  try {
    const health = await fetch(`${endpoint.replace(/\/$/, "")}/minio/health/live`, {
      signal: AbortSignal.timeout(2000),
    });
    if (!health.ok) throw new Error(`HTTP ${health.status}`);
  } catch (cause) {
    throw new Error(
      `MinIO not reachable at ${endpoint} — run: docker compose up -d minio minio-init ` +
        `(kumiko-framework compose, default port 19000). Cause: ${String(cause)}`,
    );
  }
});

const stack = setupTestStackForSuite(() => ({
  features: [],
  files: { storageProvider: minioFromEnv() },
}));

const createdKeys: string[] = [];
afterAll(() => Promise.all(createdKeys.map((key) => minio().delete(key))));
function uniqueKey(fileName: string): string {
  const key = `test-run-${generateId()}/${fileName}`;
  createdKeys.push(key);
  return key;
}

describeFileProviderContract("S3Provider (Minio)", minio);
describeFileProviderContract("createS3ProviderFromEnv (Minio)", minioFromEnv);

test("a round trip preserves bytes that are not valid UTF-8", async () => {
  const key = uniqueKey("round-trip.bin");
  const payload = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x01, 0x02, 0x03, 0xff]);
  await minio().write(key, payload, "application/octet-stream");
  expect(await minio().read(key)).toEqual(payload);
});

test("a signed URL of the endpoint itself expires, names the file and fetches the bytes", async () => {
  const key = uniqueKey("signed-download.txt");
  const contentDisposition = 'attachment; filename="original.txt"';
  await minio().write(key, new TextEncoder().encode("signed-url-payload"), "text/plain");

  const signed = await minio().getSignedUrl?.(key, 60, { contentDisposition });
  const url = new URL(signed ?? "");
  expect(url.origin).toBe(new URL(requireEnv("MINIO_ENDPOINT")).origin);
  expect(url.pathname).toBe(`/${requireEnv("MINIO_BUCKET")}/${key}`);
  expect(url.searchParams.get("X-Amz-Expires")).toBe("60");
  expect(url.searchParams.get("response-content-disposition")).toBe(contentDisposition);

  const response = await fetch(url);
  expect(response.status).toBe(200);
  expect(await response.text()).toBe("signed-url-payload");
});

// The chunks do not align with the 5 MiB parts, so a part ends inside the second one, and each has
// its own content, so a reordered, dropped or doubled part changes the bytes. MinIO does not
// enforce the minimum part size: `EntityTooSmall` needs a manual smoke test against AWS or R2.
test("a multipart writeStream preserves the exact order of bytes", async () => {
  const MiB = 1024 * 1024;
  const chunks = [3 * MiB, 3 * MiB, 2 * MiB].map((size, chunk) =>
    Uint8Array.from({ length: size }, (_, index) => (chunk * 31 + index) % 251),
  );
  const key = uniqueKey("stream-multipart.bin");
  await minio().writeStream(
    key,
    (async function* () {
      yield* chunks;
    })(),
  );
  const stored = await minio().read(key);
  expect(stored.byteLength).toBe(8 * MiB);
  expect(Buffer.concat(chunks).equals(stored)).toBe(true);
});

test("createS3ProviderFromEnv throws for a missing env var right away, not at the first I/O", () => {
  expect(() => createS3ProviderFromEnv("NON_EXISTENT_PREFIX_")).toThrow(/required env var/);
});

test("an upload without entityId is accepted with 201 and the stored bytes are readable", async () => {
  const headers = { Authorization: `Bearer ${await stack.jwt.sign(TestUsers.admin)}` };
  const invoice = "<?xml version='1.0'?><Invoice/>";
  const body = new FormData();
  body.append("file", new File([invoice], "invoice.xml", { type: "application/xml" }));

  const upload = await stack.app.request("/api/files", { method: "POST", headers, body });
  expect(upload.status).toBe(201);
  const { id, storageKey }: { id: string; storageKey: string } = await upload.json();
  createdKeys.push(storageKey);
  expect(storageKey).not.toContain("//");

  const download = await stack.app.request(`/api/files/${id}`, { headers });
  expect(download.status).toBe(200);
  expect(await download.text()).toBe(invoice);
  expect(new TextDecoder().decode(await minio().read(storageKey))).toBe(invoice);
});
