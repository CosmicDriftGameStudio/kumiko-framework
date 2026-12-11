// The native entry shares the neutral body; the web primitives stand in for the native ones here,
// the test is about the status states and what happens with the signed URL.

import { describe, expect, mock, test } from "bun:test";
import {
  createStaticLocaleResolver,
  DispatcherProvider,
  kumikoDefaultTranslations,
  type LiveEventSubscriber,
  LiveEventsProvider,
  LocaleProvider,
  PrimitivesProvider,
  TokensProvider,
} from "@cosmicdrift/kumiko-renderer";
import { createMockDispatcher } from "@cosmicdrift/kumiko-renderer/testing";
import { defaultPrimitives, defaultTokens } from "@cosmicdrift/kumiko-renderer/web";
import { fireEvent, render, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { EXPORT_JOB_STATUS, UserDataRightsQueries } from "../../web/constants.ts";
import { defaultTranslations, isOpenableDownloadUrl, NativeExportSection } from "../index.ts";

const stubLiveEvents: LiveEventSubscriber = () => () => {};
const stubTokens = {
  tokens: defaultTokens,
  mode: "light" as const,
  setMode: () => {},
  toggleMode: () => {},
};

function renderSection(input: {
  readonly status: unknown;
  readonly downloadUrl: string | undefined;
  readonly openUrl: (url: string) => Promise<unknown>;
}): ReturnType<typeof render> {
  const dispatcher = createMockDispatcher({
    query: async (type: string) => {
      if (type === UserDataRightsQueries.exportStatus)
        return { isSuccess: true, data: input.status };
      if (type === UserDataRightsQueries.downloadByJob) {
        return {
          isSuccess: true,
          data: input.downloadUrl === undefined ? null : { url: input.downloadUrl },
        };
      }
      return { isSuccess: true, data: null };
    },
    write: async () => ({ isSuccess: true, data: {} }),
    batch: async () => ({ isSuccess: true, results: [] }),
  });
  const wrapper = ({ children }: { readonly children: ReactNode }): ReactNode => (
    <TokensProvider value={stubTokens}>
      <LocaleProvider
        resolver={createStaticLocaleResolver()}
        fallbackBundles={[defaultTranslations, kumikoDefaultTranslations]}
      >
        <PrimitivesProvider value={defaultPrimitives}>
          <LiveEventsProvider value={stubLiveEvents}>
            <DispatcherProvider dispatcher={dispatcher}>{children}</DispatcherProvider>
          </LiveEventsProvider>
        </PrimitivesProvider>
      </LocaleProvider>
    </TokensProvider>
  );
  return render(<NativeExportSection openUrl={input.openUrl} />, { wrapper });
}

const DONE = {
  hasJob: true,
  job: { id: "job-1", status: EXPORT_JOB_STATUS.Done, expiresAt: "2026-07-11T00:00:00Z" },
};

describe("isOpenableDownloadUrl", () => {
  test("allows https and plain http only for a local host", () => {
    expect(isOpenableDownloadUrl("https://files.example.com/x.zip?sig=1")).toBe(true);
    expect(isOpenableDownloadUrl("http://localhost:9000/x.zip")).toBe(true);
    expect(isOpenableDownloadUrl("http://127.0.0.1/x.zip")).toBe(true);
    expect(isOpenableDownloadUrl("http://example.com/x.zip")).toBe(false);
    expect(isOpenableDownloadUrl("http://localhost.evil.com/x.zip")).toBe(false);
    expect(isOpenableDownloadUrl("http://localhost:x@evil.com/x.zip")).toBe(false);
    expect(isOpenableDownloadUrl("javascript:alert(1)")).toBe(false);
    expect(isOpenableDownloadUrl("")).toBe(false);
  });
});

describe("native export section", () => {
  test("a running job shows the pending banner and no request button", async () => {
    const view = renderSection({
      status: { hasJob: true, job: { id: "job-1", status: EXPORT_JOB_STATUS.Running } },
      downloadUrl: undefined,
      openUrl: async () => undefined,
    });
    await waitFor(() => view.getByTestId("privacy-export-pending"));
    expect(view.queryByTestId("privacy-export-request")).toBeNull();
  });

  test("a finished job opens the signed https url through the app's opener", async () => {
    const openUrl = mock(async (_url: string) => undefined);
    const view = renderSection({
      status: DONE,
      downloadUrl: "https://files.example.com/x.zip",
      openUrl,
    });
    const button = await waitFor(() => view.getByTestId("privacy-export-download"));
    fireEvent.click(button);
    await waitFor(() => expect(openUrl).toHaveBeenCalledTimes(1));
    expect(openUrl.mock.calls[0]?.[0]).toBe("https://files.example.com/x.zip");
  });

  test("an http url on a foreign host is not opened and the failure shows", async () => {
    const openUrl = mock(async (_url: string) => undefined);
    const view = renderSection({ status: DONE, downloadUrl: "http://example.com/x.zip", openUrl });
    fireEvent.click(await waitFor(() => view.getByTestId("privacy-export-download")));
    await view.findByRole("alert");
    expect(openUrl).not.toHaveBeenCalled();
  });
});
