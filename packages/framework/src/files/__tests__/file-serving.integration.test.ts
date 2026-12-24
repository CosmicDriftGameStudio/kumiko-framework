// GET /api/files/:id and its links: headers, ranges, signed links, and the file name when it is
// encrypted. Who may read a file is file-access.integration.test.ts.

import { afterAll, afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createManualClock,
  resetPiiSubjectKmsForTests,
  userOfNewTenant,
} from "@cosmicdrift/kumiko-testing/helpers";
import * as z from "zod";
import { configurePiiSubjectKms, InMemoryKmsAdapter } from "../../crypto/index.ts";
import {
  createEntity,
  createImageField,
  defineFeature,
  type SessionUser,
} from "../../engine/index.ts";
import { createLocalProvider } from "../local-provider.ts";
import {
  fileOf,
  filesStage,
  fromHex,
  jpegBytes,
  NONEXISTENT_ID,
  pngBytes,
  pngFile,
  requiredText,
} from "./files-stage.ts";

const LOGO = { entityType: "album", fieldName: "logo" };
const clock = createManualClock(Temporal.Now.instant());

const serving = defineFeature("serving", (r) => {
  r.crud(
    createEntity({
      name: "album",
      table: "serving_albums",
      fields: { title: requiredText, logo: createImageField() },
    }),
    { write: { access: { roles: ["Admin"] } }, read: { access: { roles: ["Admin"] } } },
  );
  r.queryHandler({
    name: "file-link",
    schema: z.object({ fileRefId: z.string() }),
    access: { roles: ["Admin"] },
    handler: async ({ payload }, ctx) => {
      const links = ctx.services.fileDownloadLinks;
      if (!links) throw new Error("ctx.services.fileDownloadLinks is not wired");
      return links.issue(payload.fileRefId);
    },
  });
});

let signedUrlDisposition: string | undefined;
// No anonymousAccess: the signed link must be reachable without a session on its own.
const files = filesStage({
  features: [serving],
  extraContext: { clock },
  provider: (storage) => ({
    ...storage,
    getSignedUrl: async (key, expiresInSeconds, options) => {
      signedUrlDisposition = options?.contentDisposition;
      return `memory://${key}?expires=${expiresInSeconds}`;
    },
  }),
});

// A provider with streams only: it ignores ranges, cannot sign, and buffered reads fail the test.
const storagePath = await mkdtemp(join(tmpdir(), "kumiko-files-"));
const { readsByteRanges: _undeclared, ...localStorage } = createLocalProvider(storagePath);
const streamOnly = filesStage({
  provider: () => ({
    ...localStorage,
    read: () => Promise.reject(new Error("a download must stream, not buffer")),
    readStream: (key) => localStorage.readStream(key),
  }),
});
afterAll(() => rm(storagePath, { recursive: true, force: true }));

const hundredBytes = Uint8Array.from({ length: 100 }, (_, index) => index);
const clip = () => fileOf("clip.mp3", "audio/mpeg", hundredBytes);

let admin: SessionUser;
beforeEach(() => {
  admin = userOfNewTenant(["Admin"]);
  clock.set(Temporal.Now.instant());
});

async function served(file: File, range?: string): Promise<Response> {
  const headers = range ? { headers: { Range: range } } : undefined;
  return files.request(admin, await files.upload(admin, file), headers);
}
const dispositionOf = (response: Response) => response.headers.get("Content-Disposition") ?? "";

describe("content type and streaming", () => {
  // The browser must never run what a user uploaded.
  test.each([
    ["sneaky.html", "text/html", pngBytes()],
    ["evil.html", "text/html", "<html><body><script>alert(document.domain)</script></body></html>"],
    [
      "logo.svg",
      "image/svg+xml",
      '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
    ],
  ])("%s is served as an octet-stream attachment", async (fileName, mimeType, content) => {
    const response = await served(fileOf(fileName, mimeType, content));
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toBe("application/octet-stream");
    expect(response.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(dispositionOf(response)).toStartWith("attachment");
  });

  test.each([
    ["photo.jpg", "image/jpeg", jpegBytes],
    ["clip.mp3", "audio/mpeg", hundredBytes],
  ])("%s keeps its type, with nosniff", async (fileName, mimeType, content) => {
    const response = await served(fileOf(fileName, mimeType, content));
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toBe(mimeType);
    expect(response.headers.get("X-Content-Type-Options")).toBe("nosniff");
  });

  // Behind every access check, a missing or malformed id must look like any other missing file. A
  // malformed one used to reach the uuid column and poison the pooled connection.
  test("missing and malformed ids: 404, also right after each other", async () => {
    for (const id of [NONEXISTENT_ID, "not-a-uuid", "not-a-uuid"]) {
      expect(await files.statuses(id, admin)).toEqual([404]);
      expect(await files.statuses(`${id}/meta`, admin)).toEqual([404]);
    }
    expect(await files.statuses(`${NONEXISTENT_ID}/download-url`, admin)).toEqual([404]);
    expect((await files.request(admin, NONEXISTENT_ID, { method: "DELETE" })).status).toBe(404);
  });

  test("a large file streams byte-identical from a provider that never buffers", async () => {
    const large = Uint8Array.from({ length: 200_000 }, (_, index) => index % 251);
    large.set(pngBytes(8));
    const id = await streamOnly.upload(admin, pngFile("large.png", large));

    const response = await streamOnly.request(admin, id);

    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toBe("image/png");
    expect(response.headers.get("Content-Length")).toBe("200000");
    expect(await response.bytes()).toEqual(large);
  });
});

describe("Content-Disposition", () => {
  const SAFE_FALLBACK = /^attachment; filename="[A-Za-z0-9._\-()]+";/;

  test("a plain name is served as it is", async () => {
    expect(dispositionOf(await served(pngFile("logo.png")))).toContain("logo.png");
  });

  test("a quote or semicolon in the name injects no parameter", async () => {
    const header = dispositionOf(await served(pngFile("normal.png\"; filename*=utf-8''evil.exe")));
    // attachment, filename and filename*, nothing smuggled in.
    expect(header.split(";")).toHaveLength(3);
    expect(header).toStartWith('attachment; filename="');
    expect(/filename="([^"]*)"/.exec(header)?.[1]).not.toMatch(/[";]/);
    expect(header).toContain("filename*=UTF-8''");
  });

  test("a unicode name is percent-encoded beside an ASCII fallback", async () => {
    const header = dispositionOf(await served(pngFile("測試.png")));
    expect(header).toMatch(SAFE_FALLBACK);
    expect(header).toContain("filename*=UTF-8''");
    expect(header).toContain("%E6");
  });

  test("a name of only special characters still gets a fallback", async () => {
    expect(dispositionOf(await served(pngFile("@@@###$$$.png")))).toMatch(SAFE_FALLBACK);
  });
});

describe("byte ranges", () => {
  test("without a Range header: 200, the whole file, and ranges are advertised", async () => {
    const response = await served(clip());
    expect(response.status).toBe(200);
    expect(response.headers.get("Accept-Ranges")).toBe("bytes");
    expect(response.headers.get("Content-Length")).toBe("100");
    expect(await response.bytes()).toEqual(hundredBytes);
  });

  test.each([
    ["bytes=10-19", 10, 19],
    ["bytes=90-", 90, 99],
    ["bytes=-5", 95, 99],
    ["bytes=95-500", 95, 99],
    ["bytes=0-0", 0, 0],
  ])("%s: 206 with the bytes %i to %i", async (range, start, end) => {
    const response = await served(clip(), range);
    expect(response.status).toBe(206);
    expect(response.headers.get("Content-Range")).toBe(`bytes ${start}-${end}/100`);
    expect(response.headers.get("Content-Length")).toBe(String(end - start + 1));
    expect(response.headers.get("Accept-Ranges")).toBe("bytes");
    expect(await response.bytes()).toEqual(hundredBytes.slice(start, end + 1));
  });

  test.each(["bytes=100-", "bytes=200-300", "bytes=-0"])(
    "%s: 416 names the size",
    async (range) => {
      const response = await served(clip(), range);
      expect(response.status).toBe(416);
      expect(response.headers.get("Content-Range")).toBe("bytes */100");
    },
  );

  test.each(["bytes=0-1,5-6", "bytes=50-10", "bytes=abc"])(
    "%s: several or malformed ranges answer with the whole file",
    async (range) => {
      const response = await served(clip(), range);
      expect(response.status).toBe(200);
      expect(await response.bytes()).toEqual(hundredBytes);
    },
  );

  test("a provider that ignores ranges: the route slices, never serves wrong bytes", async () => {
    const id = await streamOnly.upload(admin, clip());
    const response = await streamOnly.request(admin, id, { headers: { Range: "bytes=10-19" } });
    expect(response.status).toBe(206);
    expect(await response.bytes()).toEqual(hundredBytes.slice(10, 20));
  });

  function mediaBox(type: string, content: Uint8Array): Buffer {
    const size = Buffer.alloc(4);
    size.writeUInt32BE(8 + content.length);
    return Buffer.concat([size, Buffer.from(type, "latin1"), content]);
  }
  const soundHandler = mediaBox("hdlr", Buffer.concat([Buffer.alloc(8), Buffer.from("soun")]));

  // Bun re-derives an upload's type from its file name, so an .m4a is stored as audio/x-m4a.
  // AVPlayer asks for two bytes first and gives up on any other type.
  test.each([
    ["an iPhone recording", fromHex("0000001c667479704d344120000002004d34412069736f6d69736f32")],
    [
      "an Android recording, its track index behind the sound data",
      Buffer.concat([
        fromHex("00000018667479706d7034320000000069736f6d6d703432"),
        mediaBox("mdat", new Uint8Array(100_000)),
        mediaBox("moov", mediaBox("trak", mediaBox("mdia", soundHandler))),
      ]),
    ],
  ])("%s is served as audio/mp4, also for a two-byte probe", async (_name, content) => {
    const memo = () => fileOf("memo.m4a", "audio/mp4", content);
    expect((await served(memo())).headers.get("Content-Type")).toBe("audio/mp4");
    const probe = await served(memo(), "bytes=0-1");
    expect(probe.status).toBe(206);
    expect(probe.headers.get("Content-Type")).toBe("audio/mp4");
  });
});

describe("GET /files/:id/download-url", () => {
  test("answers the provider's signed URL and when it expires", async () => {
    const id = await files.upload(admin, pngFile(), LOGO);
    const earliest = Temporal.Now.instant().add({ minutes: 14 });
    const latest = Temporal.Now.instant().add({ minutes: 16 });

    const response = await files.request(admin, `${id}/download-url`);

    expect(response.status).toBe(200);
    const { url, expiresAt } = await response.json();
    expect(url).toMatch(/^memory:\/\//);
    expect(url).toContain(`${admin.tenantId}/album/`);
    expect(url).toContain("/logo/");
    expect(url).toContain("expires=900");
    expect(Temporal.Instant.compare(expiresAt, earliest)).toBe(1);
    expect(Temporal.Instant.compare(expiresAt, latest)).toBe(-1);
  });

  test("a provider that cannot sign: 501", async () => {
    const id = await streamOnly.upload(admin, pngFile());
    const response = await streamOnly.request(admin, `${id}/download-url`);
    expect(response.status).toBe(501);
    expect((await response.json()).error).toContain("signed_urls_not_supported");
  });
});

describe("a signed download link", () => {
  const open = (path: string) => files.stack.app.request(path);

  async function linkTo(fileRefId: string): Promise<string> {
    const link = await files.stack.http.queryOk<{ path: string }>(
      "serving:query:file-link",
      { fileRefId },
      admin,
    );
    return link.path;
  }

  /** `path` with one part of its token exchanged; the signature stays. */
  function forge(path: string, part: number, value: string): string {
    const [token = "", ...parents] = path.split("/").reverse();
    return [...parents.reverse(), token.split(".").with(part, value).join(".")].join("/");
  }

  test("streams the file without credentials and forbids caching", async () => {
    const response = await open(await linkTo(await files.upload(admin, clip())));
    expect(response.status).toBe(200);
    expect(await response.bytes()).toEqual(hundredBytes);
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
  });

  test("a deeper path under the link prefix keeps the session guard", async () => {
    expect((await open("/api/files/link/variant/thumb")).status).toBe(401);
  });

  test("changed in any way it answers 404", async () => {
    const id = await files.upload(admin, clip());
    const path = await linkTo(id);
    const otherId = await files.upload(admin, clip());
    const forgeries = [
      path.slice(0, -1) + (path.endsWith("A") ? "B" : "A"),
      forge(path, 0, userOfNewTenant().tenantId),
      forge(path, 1, otherId),
    ];

    expect(path).toContain(`${admin.tenantId}.${id}.`);
    for (const forged of forgeries) expect((await open(forged)).status).toBe(404);
    expect((await open(path)).status).toBe(200);
  });

  test("expires after 15 minutes", async () => {
    const path = await linkTo(await files.upload(admin, clip()));
    clock.advance({ seconds: 899 });
    expect((await open(path)).status).toBe(200);
    clock.advance({ seconds: 2 });
    expect((await open(path)).status).toBe(404);
  });

  test("answers 404 once the file is deleted", async () => {
    const id = await files.upload(admin, clip());
    const path = await linkTo(id);
    expect((await open(path)).status).toBe(200);
    expect((await files.request(admin, id, { method: "DELETE" })).status).toBe(200);
    expect((await open(path)).status).toBe(404);
  });
});

describe("an encrypted file name", () => {
  const FILE_NAME = "Krankheitsattest-Mai.png";
  let kms: InMemoryKmsAdapter;

  beforeEach(() => {
    kms = new InMemoryKmsAdapter();
    configurePiiSubjectKms(kms);
  });
  // The subject KMS is process-global, so it must be left clean.
  afterEach(() => resetPiiSubjectKmsForTests());

  test("is decrypted for meta and download, never served as ciphertext", async () => {
    const id = await files.upload(admin, pngFile(FILE_NAME), LOGO);

    expect((await files.fileRow(id))?.fileName).toStartWith("kumiko-pii:");
    const meta = await files.request(admin, `${id}/meta`);
    expect(meta.status).toBe(200);
    expect(await meta.json()).toMatchObject({
      ...LOGO,
      fileName: FILE_NAME,
      mimeType: "image/png",
      size: pngBytes().length,
    });
    const header = dispositionOf(await files.request(admin, id));
    expect(header).toContain(`filename="${FILE_NAME}"`);
    expect(header).not.toContain("kumiko-pii");
  });

  test.each([
    ["the subject key is erased", (id: string) => kms.eraseKey({ kind: "user", userId: id })],
    ["no subject KMS is configured any more", async () => resetPiiSubjectKmsForTests()],
  ])("turns into a neutral one when %s", async (_name, loseKey) => {
    const id = await files.upload(admin, pngFile(FILE_NAME));
    await loseKey(id);

    const response = await files.request(admin, id);

    expect(response.status).toBe(200);
    expect(dispositionOf(response)).toContain('filename="download"');
    expect(dispositionOf(response)).not.toMatch(/__erased__|kumiko-pii|Krankheitsattest/);
  });

  // The storage host sees this name, so neither the plain nor the encrypted one may reach it.
  test("reaches a signed URL only as a neutral name", async () => {
    const id = await files.upload(admin, pngFile(FILE_NAME));
    expect(await files.statuses(`${id}/download-url`, admin)).toEqual([200]);
    expect(signedUrlDisposition).toContain('filename="download.png"');
    expect(signedUrlDisposition).not.toMatch(/Krankheitsattest|kumiko-pii/);
  });
});
