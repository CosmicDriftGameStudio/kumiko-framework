// The HTML shell of the static fallback: PWA tags, page-head injection and the headers it needs.

import {
  type ClientIpResolver,
  computeStrongEtag,
  computeWeakEtag,
} from "@cosmicdrift/kumiko-framework/api";
import { rankPreferredLocales } from "@cosmicdrift/kumiko-framework/i18n";
import { createFallbackLogger } from "@cosmicdrift/kumiko-framework/logging";
import { resolveAndInjectPageHead } from "@cosmicdrift/kumiko-renderer/headless/apex";
import type { PwaShell } from "./pwa.ts";
import { buildRequestBoundSystemQuery } from "./request-bound-system-query.ts";
import type { PageHeadResolver } from "./run-prod-app.ts";
import type { PageHeadOptions, StaticFile } from "./run-prod-app-static-files.ts";

// The resolved page head depends on host and preferred locale; ?lang= is part of the URL and
// already keys the cache.
export const PAGE_HEAD_VARY = "Host, Accept-Language";

// `mtimeMs` is absent once page head was injected: the bytes then depend on
// DB-resolved metadata, so a shell-file mtime must not drive If-Modified-Since
// 304s (crawlers sending only that header would keep stale link previews).
export type HtmlPayload = {
  bytes: ArrayBuffer;
  mime: string;
  etag: string;
  mtimeMs?: number;
  /** Resolved page-head robots value, sent as `X-Robots-Tag` so crawlers that skip the HTML still obey it. */
  robots?: string;
};

const log = createFallbackLogger("static-files");

// A header value outside printable ASCII makes `new Response` throw, which would turn a 200 shell into a 500.
const PRINTABLE_ASCII_RE = /^[\x20-\x7e]+$/;

export function robotsHeaderFor(robots: string | undefined): Record<string, string> {
  if (typeof robots !== "string") return {};
  if (PRINTABLE_ASCII_RE.test(robots)) return { "x-robots-tag": robots };
  log.warn("page head robots value is not printable ASCII, X-Robots-Tag omitted");
  return {};
}

export function toHtmlPayload(file: StaticFile, pwa: PwaShell | undefined): HtmlPayload {
  if (pwa) {
    // No mtime: the injected tags come from the boot options, not from the file.
    const encoded = new TextEncoder().encode(
      pwa.injectHeadTags(new TextDecoder().decode(file.bytes)),
    );
    return { bytes: encoded.buffer, mime: file.mime, etag: computeStrongEtag(encoded) };
  }
  return {
    bytes: new Uint8Array(file.bytes).buffer,
    mime: file.mime,
    etag: computeWeakEtag(file.mtimeMs, file.bytes.byteLength),
    mtimeMs: file.mtimeMs,
  };
}

// Injects resolved head metadata into an already-read HTML payload, right before it's
// served. A strong etag over the final bytes keeps two requests with different head
// metadata from colliding. Nothing changed (no meta, no `</head>`) → same payload.
//
// Resolve+timeout+inject runs through headless's resolveAndInjectPageHead, the same
// call site runDevApp uses; only the request-bound systemQuery wiring is prod-specific.
export async function applyPageHead(input: {
  readonly req: Request;
  readonly html: HtmlPayload;
  readonly pageHead: PageHeadOptions;
  readonly resolver: ClientIpResolver;
  readonly socketAddress: string | undefined;
}): Promise<HtmlPayload> {
  const { req, html, pageHead, resolver, socketAddress } = input;
  const url = new URL(req.url);
  const host = req.headers.get("host") ?? url.host;
  const systemQuery = buildRequestBoundSystemQuery({
    req,
    dispatcher: pageHead.dispatcher,
    resolver,
    socketAddress,
  });
  const text = new TextDecoder().decode(html.bytes);
  // The injector only returns HTML; the header needs the resolved meta, so read it off the resolver.
  let robots: string | undefined;
  const resolvePageHead: PageHeadResolver = async (resolverInput) => {
    const meta = await pageHead.resolvePageHead(resolverInput);
    robots = meta?.robots;
    return meta;
  };
  const injected = await resolveAndInjectPageHead(text, resolvePageHead, {
    path: url.pathname,
    host,
    preferredLocales: rankPreferredLocales({
      queryLang: url.searchParams.get("lang"),
      acceptLanguage: req.headers.get("accept-language"),
    }),
    systemQuery,
    requestSignal: req.signal,
  });
  const withRobots = robots === undefined ? {} : { robots };
  if (injected === text) return robots === undefined ? html : { ...html, ...withRobots };
  const encoded = new TextEncoder().encode(injected);
  return {
    bytes: encoded.buffer,
    mime: html.mime,
    etag: computeStrongEtag(encoded),
    ...withRobots,
  };
}
