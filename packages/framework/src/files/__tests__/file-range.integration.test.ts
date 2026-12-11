import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { TestUsers } from "@cosmicdrift/kumiko-framework/seeding";
import { setupTestStack, type TestStack } from "@cosmicdrift/kumiko-testing/stack";
import { createInMemoryFileProvider } from "../in-memory-provider.ts";

let stack: TestStack;
let token: string;

const SIZE = 100;
const bytes = Uint8Array.from({ length: SIZE }, (_, i) => i);

beforeAll(async () => {
  stack = await setupTestStack({
    features: [],
    files: { storageProvider: createInMemoryFileProvider() },
  });
  token = await stack.jwt.sign(TestUsers.admin);
});

afterAll(async () => {
  await stack.cleanup();
});

async function upload(fileName: string, mimeType: string, content: Uint8Array): Promise<string> {
  const formData = new FormData();
  formData.append("file", new File([Buffer.from(content)], fileName, { type: mimeType }));
  const res = await stack.app.request("/api/files", {
    method: "POST",
    headers: { Authorization: `Bearer ${token}` },
    body: formData,
  });
  expect(res.status).toBe(201);
  return ((await res.json()) as { id: string }).id;
}

async function download(id: string, range?: string): Promise<Response> {
  return stack.app.request(`/api/files/${id}`, {
    headers: { Authorization: `Bearer ${token}`, ...(range ? { Range: range } : {}) },
  });
}

describe("GET /api/files/:id byte ranges", () => {
  let id: string;
  beforeAll(async () => {
    id = await upload("clip.mp3", "audio/mpeg", bytes);
  });

  test("without Range: 200, full body, Accept-Ranges advertised", async () => {
    const res = await download(id);
    expect(res.status).toBe(200);
    expect(res.headers.get("Accept-Ranges")).toBe("bytes");
    expect(res.headers.get("Content-Length")).toBe(String(SIZE));
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(bytes);
  });

  test.each([
    ["bytes=10-19", 10, 19],
    ["bytes=90-", 90, 99],
    ["bytes=-5", 95, 99],
    ["bytes=95-500", 95, 99],
    ["bytes=0-0", 0, 0],
  ])("%s: 206 with matching Content-Range, length and bytes", async (range, start, end) => {
    const res = await download(id, range);
    expect(res.status).toBe(206);
    expect(res.headers.get("Content-Range")).toBe(`bytes ${start}-${end}/${SIZE}`);
    expect(res.headers.get("Content-Length")).toBe(String(end - start + 1));
    expect(res.headers.get("Accept-Ranges")).toBe("bytes");
    const body = new Uint8Array(await res.arrayBuffer());
    expect(body).toEqual(bytes.slice(start, end + 1));
  });

  test.each(["bytes=100-", "bytes=200-300", "bytes=-0"])(
    "%s: 416 with Content-Range bytes */size",
    async (range) => {
      const res = await download(id, range);
      expect(res.status).toBe(416);
      expect(res.headers.get("Content-Range")).toBe(`bytes */${SIZE}`);
    },
  );

  test.each(["bytes=0-1,5-6", "bytes=50-10", "bytes=abc"])(
    "%s: multiple or malformed ranges answer with the full body",
    async (range) => {
      const res = await download(id, range);
      expect(res.status).toBe(200);
      expect(new Uint8Array(await res.arrayBuffer())).toEqual(bytes);
    },
  );

  // Bun re-derives an upload's type from its file name, so an .m4a is stored as audio/x-m4a.
  test("a voice recording is served as audio/mp4, also for AVPlayer's two-byte probe", async () => {
    const m4a = Uint8Array.from(
      Buffer.from("0000001c667479704d344120000002004d34412069736f6d69736f32", "hex"),
    );
    const voiceId = await upload("memo.m4a", "audio/mp4", m4a);
    expect((await download(voiceId)).headers.get("Content-Type")).toBe("audio/mp4");
    const probe = await download(voiceId, "bytes=0-1");
    expect(probe.status).toBe(206);
    expect(probe.headers.get("Content-Type")).toBe("audio/mp4");
  });

  test("an Android recording, its track index behind the sound data, uploads and is served as audio/mp4", async () => {
    const box = (type: string, body: Uint8Array): Buffer => {
      const size = Buffer.alloc(4);
      size.writeUInt32BE(8 + body.length);
      return Buffer.concat([size, Buffer.from(type, "latin1"), body]);
    };
    const handler = box("hdlr", Buffer.concat([Buffer.alloc(8), Buffer.from("soun")]));
    const recording = Buffer.concat([
      Buffer.from("00000018667479706d7034320000000069736f6d6d703432", "hex"),
      box("mdat", new Uint8Array(100_000)),
      box("moov", box("trak", box("mdia", handler))),
    ]);
    const voiceId = await upload("memo.m4a", "audio/mp4", recording);
    const probe = await download(voiceId, "bytes=0-1");
    expect(probe.status).toBe(206);
    expect(probe.headers.get("Content-Type")).toBe("audio/mp4");
  });

  test("a range does not bypass the access check", async () => {
    const res = await stack.app.request(`/api/files/${id}`, { headers: { Range: "bytes=0-1" } });
    expect(res.status).toBe(401);
  });
});

describe("GET /api/files/:id content type", () => {
  test("audio/* declared type is served, with nosniff", async () => {
    const id = await upload("clip.mp3", "audio/mpeg", bytes);
    const res = await download(id);
    expect(res.headers.get("Content-Type")).toBe("audio/mpeg");
    expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");
  });

  test("image/svg+xml stays application/octet-stream", async () => {
    const svg = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>');
    const id = await upload("pic.svg", "image/svg+xml", svg);
    const res = await download(id);
    expect(res.headers.get("Content-Type")).toBe("application/octet-stream");
    expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");
  });
});

describe("GET /api/files/:id byte ranges with a provider that ignores ranges", () => {
  let legacyStack: TestStack;
  let legacyToken: string;

  beforeAll(async () => {
    const { readsByteRanges: _declared, ...inMemory } = createInMemoryFileProvider();
    legacyStack = await setupTestStack({
      features: [],
      files: { storageProvider: { ...inMemory, readStream: (key) => inMemory.readStream(key) } },
    });
    legacyToken = await legacyStack.jwt.sign(TestUsers.admin);
  });

  afterAll(async () => {
    await legacyStack.cleanup();
  });

  test("206 still carries the requested bytes", async () => {
    const formData = new FormData();
    formData.append("file", new File([Buffer.from(bytes)], "clip.mp3", { type: "audio/mpeg" }));
    const created = await legacyStack.app.request("/api/files", {
      method: "POST",
      headers: { Authorization: `Bearer ${legacyToken}` },
      body: formData,
    });
    const { id } = (await created.json()) as { id: string };
    const res = await legacyStack.app.request(`/api/files/${id}`, {
      headers: { Authorization: `Bearer ${legacyToken}`, Range: "bytes=10-19" },
    });
    expect(res.status).toBe(206);
    expect(Array.from(new Uint8Array(await res.arrayBuffer()))).toEqual(
      Array.from(bytes.subarray(10, 20)),
    );
  });
});
