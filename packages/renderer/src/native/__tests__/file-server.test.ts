import { describe, expect, test } from "bun:test";
import { FileUploadFailedError } from "../../file-upload.ts";
import type { FetchLike } from "../../live/index.ts";
import { createNativeFileServer, type UploadXhr } from "../file-server.ts";
import { createBearerFetch } from "../server-access.ts";

const F1 = "00000000-0000-4000-8000-000000000001";

class FakeXhr implements UploadXhr {
  readonly headers = new Map<string, string>();
  readonly listeners = new Map<string, () => void>();
  method = "";
  url = "";
  withCredentials = true;
  status = 0;
  responseText = "";
  body: FormData | undefined;

  open(method: string, url: string): void {
    this.method = method;
    this.url = url;
  }

  setRequestHeader(name: string, value: string): void {
    this.headers.set(name, value);
  }

  addEventListener(type: string, listener: () => void): void {
    this.listeners.set(type, listener);
  }

  send(body: FormData): void {
    this.body = body;
  }

  answer(status: number, body: string): void {
    this.status = status;
    this.responseText = body;
    this.listeners.get("load")?.();
  }

  fail(type: "error" | "abort" | "timeout"): void {
    this.listeners.get(type)?.();
  }
}

type Setup = {
  readonly metaCalls: string[];
  readonly xhr: FakeXhr;
  readonly server: ReturnType<typeof createNativeFileServer>;
  readonly sessionEnded: () => number;
};

function setup(
  options: {
    readonly token?: string | null;
    readonly locale?: string;
    readonly meta?: unknown;
  } = {},
): Setup {
  const token = options.token === undefined ? "tok" : options.token;
  const metaCalls: string[] = [];
  const xhr = new FakeXhr();
  let sessionEndedCount = 0;
  const base: FetchLike = async (input) => {
    metaCalls.push(String(input));
    return Response.json(options.meta ?? { files: [] });
  };
  const server = createNativeFileServer({
    serverUrl: "https://srv.test",
    fetchWithToken: createBearerFetch(() => token ?? undefined, base),
    getToken: () => token ?? undefined,
    getLocale: () => options.locale,
    createXhr: () => xhr,
    onSessionEnded: () => {
      sessionEndedCount += 1;
    },
  });
  return { metaCalls, xhr, server, sessionEnded: () => sessionEndedCount };
}

const FILE = { uri: "file:///a.pdf", name: "a.pdf", mimeType: "application/pdf" };

describe("native file server upload", () => {
  test("posts the form through XHR with bearer token and locale, and without cookies", async () => {
    const { xhr, server } = setup({ locale: "de" });
    const upload = server.upload(FILE, {
      entityType: "order",
      entityId: "o1",
      fieldName: "photo",
      actionForm: undefined,
    });
    xhr.answer(201, JSON.stringify({ id: "ref-1" }));
    expect(await upload).toBe("ref-1");
    expect(xhr.method).toBe("POST");
    expect(xhr.url).toBe("https://srv.test/api/files");
    expect(xhr.withCredentials).toBe(false);
    expect(xhr.headers.get("Authorization")).toBe("Bearer tok");
    expect(xhr.headers.get("X-Locale")).toBe("de");
    const body = xhr.body;
    if (!(body instanceof FormData)) throw new Error("expected a FormData body");
    expect(body.has("file")).toBe(true);
    expect(body.get("fileName")).toBe(FILE.name);
    expect(body.get("entityType")).toBe("order");
    expect(body.get("entityId")).toBe("o1");
    expect(body.get("fieldName")).toBe("photo");
    expect(body.has("actionForm")).toBe(false);
  });

  test("sends no Authorization without a token", async () => {
    const { xhr, server } = setup({ token: null });
    const upload = server.upload(FILE, {});
    xhr.answer(201, JSON.stringify({ id: "ref-1" }));
    await upload;
    expect(xhr.headers.has("Authorization")).toBe(false);
  });

  test("an anonymous upload returns the claim handle the save must submit", async () => {
    const { xhr, server } = setup();
    const upload = server.upload(FILE, {});
    xhr.answer(201, JSON.stringify({ id: "ref-1", handle: "claim-9" }));
    expect(await upload).toBe("claim-9");
  });

  test("a refusal becomes a FileUploadFailedError carrying the server's code and text", async () => {
    const { xhr, server } = setup();
    const upload = server.upload(FILE, {}).catch((cause: unknown) => cause);
    xhr.answer(413, JSON.stringify({ error: "file_too_large: 12 MB", code: "file_too_large" }));
    const failure = await upload;
    expect(failure).toBeInstanceOf(FileUploadFailedError);
    expect(failure).toMatchObject({
      message: "file_too_large: 12 MB",
      fromServer: true,
      httpStatus: 413,
      code: "file_too_large",
    });
  });

  test("a 401 ends the session once and the upload still fails", async () => {
    const { xhr, server, sessionEnded } = setup();
    const upload = server.upload(FILE, {}).catch((cause: unknown) => cause);
    xhr.answer(401, JSON.stringify({ error: "invalid_token", code: "invalid_token" }));
    expect(await upload).toBeInstanceOf(FileUploadFailedError);
    expect(sessionEnded()).toBe(1);
  });

  test("another refusal does not end the session", async () => {
    const { xhr, server, sessionEnded } = setup();
    const upload = server.upload(FILE, {}).catch((cause: unknown) => cause);
    xhr.answer(413, JSON.stringify({ error: "file_too_large: 1", code: "file_too_large" }));
    await upload;
    expect(sessionEnded()).toBe(0);
  });

  test("an answer without a reason is a generic failure", async () => {
    const { xhr, server } = setup();
    const upload = server.upload(FILE, {}).catch((cause: unknown) => cause);
    xhr.answer(500, "boom");
    expect(await upload).toMatchObject({ message: "upload failed (500)", fromServer: false });
  });

  test.each(["error", "abort", "timeout"] as const)(
    "a transport %s is a FileUploadFailedError",
    async (type) => {
      const { xhr, server } = setup();
      const upload = server.upload(FILE, {}).catch((cause: unknown) => cause);
      xhr.fail(type);
      const failure = await upload;
      expect(failure).toBeInstanceOf(FileUploadFailedError);
      expect(failure).toMatchObject({ fromServer: false });
    },
  );
});

describe("native file server reads", () => {
  test("urls sit behind the server url, and headers carry the token", () => {
    const { server } = setup();
    expect(server.fileUrl(F1)).toBe(`https://srv.test/api/files/${F1}`);
    expect(server.fileUrl(F1, "thumb")).toBe(`https://srv.test/api/files/${F1}/variant/thumb`);
    expect(server.headers()).toEqual({ Authorization: "Bearer tok" });
  });

  test("only a same-origin path resolves against the server url", () => {
    const { server } = setup();
    expect(server.serverUrl("/api/files/link/abc")).toBe("https://srv.test/api/files/link/abc");
    expect(server.serverUrl("/api/admin/x")).toBeUndefined();
    expect(server.serverUrl("/\\evil.test/x")).toBeUndefined();
    expect(server.serverUrl("//evil.test/x")).toBeUndefined();
    expect(server.serverUrl("https://evil.test/x")).toBeUndefined();
  });

  test("a stored value that is no FileRef id gets no url and no meta request", async () => {
    const { metaCalls, server } = setup();
    expect(server.fileUrl("../users/me")).toBeUndefined();
    expect(server.fileUrl("a?b", "thumb")).toBeUndefined();
    expect(await server.fileMeta("../users/me")).toBeNull();
    expect(metaCalls).toEqual([]);
  });

  test("without a token no header is sent", () => {
    const { server } = setup({ token: null });
    expect(server.headers()).toEqual({});
  });

  test("the file name comes from the meta endpoint and is asked for once per id", async () => {
    const { metaCalls, server } = setup({
      meta: { files: [{ id: F1, fileName: "plan.pdf", mimeType: "application/pdf" }] },
    });
    expect(await server.fileMeta(F1)).toEqual({
      fileName: "plan.pdf",
      mimeType: "application/pdf",
    });
    await server.fileMeta(F1);
    expect(metaCalls).toEqual([`https://srv.test/api/files/meta?ids=${F1}`]);
  });

  test("an id the server does not know has no meta", async () => {
    const { server } = setup();
    expect(await server.fileMeta("00000000-0000-4000-8000-0000000000ff")).toBeNull();
  });

  describe("a failed meta lookup", () => {
    function serverAnswering(statuses: readonly number[]): {
      readonly calls: () => number;
      readonly server: ReturnType<typeof createNativeFileServer>;
    } {
      let calls = 0;
      const base: FetchLike = async () => {
        const status = statuses[Math.min(calls, statuses.length - 1)] ?? 200;
        calls += 1;
        return status === 200
          ? Response.json({
              files: [{ id: F1, fileName: "plan.pdf", mimeType: "application/pdf" }],
            })
          : new Response(null, { status });
      };
      return {
        calls: () => calls,
        server: createNativeFileServer({
          serverUrl: "https://srv.test",
          fetchWithToken: base,
          getToken: () => "tok",
        }),
      };
    }

    test("a 5xx is asked again on the next lookup", async () => {
      const { calls, server } = serverAnswering([500, 200]);
      expect(await server.fileMeta(F1)).toBeNull();
      expect(await server.fileMeta(F1)).toEqual({
        fileName: "plan.pdf",
        mimeType: "application/pdf",
      });
      expect(calls()).toBe(2);
    });

    test("a 401 before the token refresh is asked again", async () => {
      const { calls, server } = serverAnswering([401, 200]);
      expect(await server.fileMeta(F1)).toBeNull();
      expect((await server.fileMeta(F1))?.fileName).toBe("plan.pdf");
      expect(calls()).toBe(2);
    });

    test("a 404 stays the final answer for the id", async () => {
      const { calls, server } = serverAnswering([404, 200]);
      expect(await server.fileMeta(F1)).toBeNull();
      expect(await server.fileMeta(F1)).toBeNull();
      expect(calls()).toBe(1);
    });
  });
});
