import { isUuid } from "@cosmicdrift/kumiko-types/identifiers";
import { propertyOf } from "@cosmicdrift/kumiko-types/type-guards";
import { createContext, useContext, useEffect, useState } from "react";
import {
  buildFileUploadFormData,
  type FileRefTarget,
  FileUploadFailedError,
  fileRefIdFromUploadReply,
} from "../file-upload.ts";
import { fileOriginalPath, fileVariantPath } from "../file-urls.ts";
import { isSameOriginFileUrl } from "../headless/format/escape.ts";
import { type FetchLike, LOCALE_HEADER_NAME } from "../live/index.ts";
import { isSameSession, type RenewOutcome } from "./device-session.ts";
import type { DeviceFile } from "./system-controls.ts";

export type NativeFileMeta = {
  readonly fileName: string;
  readonly mimeType: string | undefined;
};

export type NativeFileServer = {
  /** Resolves to the new FileRef id, or the claim handle the server issued. */
  readonly upload: (file: DeviceFile, target: FileRefTarget) => Promise<string>;
  /** Undefined for a stored value that is no FileRef id, so the token never reaches another path. */
  readonly fileUrl: (fileId: string, variant?: string) => string | undefined;
  /** A same-origin file path (a signed file link) on the server; undefined for anything else. */
  readonly serverUrl: (path: string) => string | undefined;
  readonly headers: () => Record<string, string>;
  readonly fileMeta: (fileId: string) => Promise<NativeFileMeta | null>;
};

const FALLBACK_MIME_TYPE = "application/octet-stream";

/** The part of XMLHttpRequest the upload needs; a seam for tests. */
export type UploadXhr = {
  open: (method: string, url: string) => void;
  setRequestHeader: (name: string, value: string) => void;
  withCredentials: boolean;
  readonly status: number;
  readonly responseText: string;
  addEventListener: (type: "load" | "error" | "abort" | "timeout", listener: () => void) => void;
  send: (body: FormData) => void;
};

function postForm(
  xhr: UploadXhr,
  url: string,
  headers: Readonly<Record<string, string>>,
  body: FormData,
): Promise<{ readonly status: number; readonly text: string }> {
  return new Promise((resolve, reject) => {
    xhr.open("POST", url);
    for (const [name, value] of Object.entries(headers)) xhr.setRequestHeader(name, value);
    xhr.withCredentials = false;
    xhr.addEventListener("load", () => resolve({ status: xhr.status, text: xhr.responseText }));
    for (const type of ["error", "abort", "timeout"] as const) {
      xhr.addEventListener(type, () =>
        reject(new FileUploadFailedError(`upload failed (${type})`, false)),
      );
    }
    xhr.send(body);
  });
}

function jsonOrEmpty(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return {};
  }
}

function metaOf(json: unknown): NativeFileMeta | null {
  const files = propertyOf(json, "files");
  if (!Array.isArray(files)) return null;
  const fileName = propertyOf(files[0], "fileName");
  if (typeof fileName !== "string") return null;
  const mimeType = propertyOf(files[0], "mimeType");
  return { fileName, mimeType: typeof mimeType === "string" ? mimeType : undefined };
}

export function createNativeFileServer(options: {
  readonly serverUrl: string;
  readonly fetchWithToken: FetchLike;
  readonly getToken: () => string | undefined;
  readonly getLocale?: () => string | undefined;
  /** Called when the upload is answered with 401; the upload still throws. */
  readonly onSessionEnded?: () => void;
  /** Renews a refused token once and sends the upload again; without a network the upload fails as not sent, so a queue retries it. */
  readonly renewSession?: () => Promise<RenewOutcome>;
  /** Defaults to the global XMLHttpRequest. */
  readonly createXhr?: () => UploadXhr;
}): NativeFileServer {
  const { serverUrl, fetchWithToken, getToken } = options;
  const createXhr = options.createXhr ?? (() => new XMLHttpRequest());
  const metaCache = new Map<string, Promise<NativeFileMeta | null>>();

  async function loadMeta(fileId: string): Promise<NativeFileMeta | null> {
    try {
      const res = await fetchWithToken(
        `${serverUrl}/api/files/meta?ids=${encodeURIComponent(fileId)}`,
      );
      if (res.ok) return metaOf(await res.json());
      // Only a 404 is a final answer; a 5xx or a 401 before the token refresh must be asked again.
      if (res.status !== 404) metaCache.delete(fileId);
      return null;
    } catch {
      metaCache.delete(fileId);
      return null;
    }
  }

  function authorizationHeader(): Record<string, string> {
    const token = getToken();
    return token === undefined ? {} : { Authorization: `Bearer ${token}` };
  }

  return {
    // Not fetch: an Expo runtime replaces the global fetch, and its FormData converter has no `{ uri, name, type }` part.
    upload: async (file, target) => {
      const send = (): Promise<{ readonly status: number; readonly text: string }> => {
        const locale = options.getLocale?.();
        return postForm(
          createXhr(),
          `${serverUrl}/api/files`,
          {
            ...authorizationHeader(),
            ...(locale !== undefined && { [LOCALE_HEADER_NAME]: locale }),
          },
          buildFileUploadFormData({
            file: { uri: file.uri, name: file.name, type: file.mimeType ?? FALLBACK_MIME_TYPE },
            fileName: file.name,
            ...target,
          }),
        );
      };
      const sentWith = getToken();
      // Left over from a session that ended: stays with its owner instead of going out without one.
      if (sentWith === undefined) {
        throw new FileUploadFailedError("upload failed (the session has ended)", false);
      }
      let reply = await send();
      if (reply.status === 401 && options.renewSession !== undefined) {
        // Another request renewed meanwhile: the new token only needs the second attempt.
        const outcome = getToken() !== sentWith ? "renewed" : await options.renewSession();
        if (outcome === "unreachable") {
          throw new FileUploadFailedError("upload failed (session renewal unreachable)", false);
        }
        if (outcome === "renewed" && isSameSession(sentWith, getToken())) reply = await send();
      }
      if (reply.status === 401) options.onSessionEnded?.();
      return fileRefIdFromUploadReply(reply.status, jsonOrEmpty(reply.text));
    },
    fileUrl: (fileId, variant) => {
      if (!isUuid(fileId)) return undefined;
      return `${serverUrl}${variant === undefined ? fileOriginalPath(fileId) : fileVariantPath(fileId, variant)}`;
    },
    serverUrl: (path) => (isSameOriginFileUrl(path) ? `${serverUrl}${path}` : undefined),
    headers: authorizationHeader,
    fileMeta: (fileId) => {
      if (!isUuid(fileId)) return Promise.resolve(null);
      const cached = metaCache.get(fileId);
      if (cached !== undefined) return cached;
      const pending = loadMeta(fileId);
      metaCache.set(fileId, pending);
      return pending;
    },
  };
}

/** Absent outside a connected app; the file inputs then show their value read-only. */
export const NativeFileServerContext = createContext<NativeFileServer | undefined>(undefined);

export function useNativeFileServer(): NativeFileServer | undefined {
  return useContext(NativeFileServerContext);
}

/** Undefined while the lookup runs; null when the server has no meta for the id. */
export function useNativeFileMeta(fileId: string): NativeFileMeta | null | undefined {
  const fileServer = useNativeFileServer();
  const [loaded, setLoaded] = useState<{
    readonly fileId: string;
    readonly meta: NativeFileMeta | null;
  }>();
  useEffect(() => {
    if (fileServer === undefined) return;
    let cancelled = false;
    void fileServer.fileMeta(fileId).then((meta) => {
      if (!cancelled) setLoaded({ fileId, meta });
    });
    return () => {
      cancelled = true;
    };
  }, [fileServer, fileId]);
  if (fileServer === undefined) return null;
  return loaded?.fileId === fileId ? loaded.meta : undefined;
}

/** All metas of the ids at once, so a caller can build one list from them; undefined until every lookup has answered. */
export function useNativeFileMetas(
  fileIds: readonly string[],
): ReadonlyMap<string, NativeFileMeta | null> | undefined {
  const fileServer = useNativeFileServer();
  const key = fileIds.join(",");
  const [loaded, setLoaded] = useState<{
    readonly key: string;
    readonly metas: ReadonlyMap<string, NativeFileMeta | null>;
  }>();
  useEffect(() => {
    if (fileServer === undefined) return;
    let cancelled = false;
    void Promise.all(
      key.split(",").map(async (fileId) => [fileId, await fileServer.fileMeta(fileId)] as const),
    ).then((entries) => {
      if (!cancelled) setLoaded({ key, metas: new Map(entries) });
    });
    return () => {
      cancelled = true;
    };
  }, [fileServer, key]);
  return loaded?.key === key ? loaded.metas : undefined;
}
