import type { Dispatcher, DispatcherError } from "@cosmicdrift/kumiko-renderer/headless";
import { createElement, type ReactNode } from "react";
import { ExportSectionBody } from "../web/export-section-body.tsx";

export { EXPORT_SECTION_EXTENSION_NAME } from "../web/constants.ts";
export { defaultTranslations } from "../web/default-translations.ts";

// Nothing may stand between the host and its port or path: "localhost:x@other.host" is another server.
const LOCAL_HTTP_URL = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?(\/|$)/;

/** Signed download URLs are https; plain http only for a local dev server. */
export function isOpenableDownloadUrl(url: string): boolean {
  return url.startsWith("https://") || LOCAL_HTTP_URL.test(url);
}

function rejection(code: string, message: string): DispatcherError {
  return { code, httpStatus: 502, i18nKey: "userDataRights.privacyCenter.errors.generic", message };
}

/** The export section of the privacy screen; the app passes its URL opener (React Native `Linking.openURL`), as this package has no native dependency. */
export function NativeExportSection({
  openUrl,
}: {
  readonly openUrl: (url: string) => Promise<unknown>;
}): ReactNode {
  const startDownload = async (
    dispatcher: Dispatcher,
    type: string,
    payload: unknown,
  ): Promise<DispatcherError | null> => {
    const res = await dispatcher.query<{ url?: string }>(type, payload);
    if (!res.isSuccess) return res.error;
    const url = res.data?.url;
    if (url === undefined || !isOpenableDownloadUrl(url)) {
      return rejection("download_url_rejected", "download query returned no openable url");
    }
    try {
      await openUrl(url);
    } catch {
      return rejection("download_open_failed", "the download url could not be opened");
    }
    return null;
  };
  return createElement(ExportSectionBody, { startDownload });
}
