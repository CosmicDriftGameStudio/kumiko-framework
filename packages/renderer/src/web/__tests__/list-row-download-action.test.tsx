// A download rowAction on a projectionList fetches the row's file with one click, like a one-row bulk download.

import { describe, expect, test } from "bun:test";
import type { ProjectionListScreenDefinition } from "@cosmicdrift/kumiko-framework/ui-types";
import type { QueryResult } from "../../headless/index.ts";
import type { FeatureSchema } from "../../index.ts";
import {
  AppFeaturesProvider,
  createStaticLocaleResolver,
  DispatcherProvider,
  KumikoScreen,
  kumikoDefaultTranslations,
  LocaleProvider,
  TextFileSaverProvider,
} from "../../index.ts";
import { ToastProvider } from "../primitives/toast.tsx";
import { createMockDispatcher, fireEvent, render, screen, waitFor } from "./test-utils.tsx";

const mediaList: ProjectionListScreenDefinition = {
  id: "media",
  type: "projectionList",
  query: "demo:query:media:list",
  columns: [{ field: "title" }],
  rowActions: [
    {
      kind: "download",
      id: "fetch",
      label: "Download",
      query: "demo:query:media:download",
      display: "button",
    },
  ],
};

const ok = (data: unknown): QueryResult => ({ isSuccess: true, data });

function renderMediaList(answer: unknown) {
  const queries: Array<{ type: string; payload: unknown }> = [];
  const downloads: Array<[string, string]> = [];
  const dispatcher = createMockDispatcher({
    query: async (type: string, payload: unknown) => {
      queries.push({ type, payload });
      if (type === "demo:query:media:list") {
        return ok({ rows: [{ id: "m1", title: "Interview" }] });
      }
      return ok(answer);
    },
  });
  const schema: FeatureSchema = { featureName: "demo", entities: {}, screens: [mediaList] };
  render(
    <LocaleProvider
      resolver={createStaticLocaleResolver({ locale: "en-US" })}
      fallbackBundles={[kumikoDefaultTranslations]}
    >
      <AppFeaturesProvider features={[schema]}>
        <DispatcherProvider dispatcher={dispatcher}>
          <TextFileSaverProvider
            saver={() => {}}
            urlDownloader={(fileName, url) => downloads.push([fileName, url])}
          >
            <ToastProvider>
              <KumikoScreen schema={schema} qn="demo:screen:media" />
            </ToastProvider>
          </TextFileSaverProvider>
        </DispatcherProvider>
      </AppFeaturesProvider>
    </LocaleProvider>,
  );
  return { queries, downloads };
}

describe("projectionList download row action", () => {
  test("a click sends the row id as ids and hands the file to the downloader", async () => {
    const { queries, downloads } = renderMediaList({
      fileName: "interview.mp4",
      url: "https://files.example/interview.mp4",
    });
    fireEvent.click(await screen.findByRole("button", { name: "Download" }));
    await waitFor(() =>
      expect(downloads).toEqual([["interview.mp4", "https://files.example/interview.mp4"]]),
    );
    expect(queries.find((q) => q.type === "demo:query:media:download")?.payload).toEqual({
      ids: ["m1"],
    });
  });

  test("an answer without a usable url shows an error toast and downloads nothing", async () => {
    const { downloads } = renderMediaList({
      fileName: "interview.mp4",
      url: "javascript:alert(1)",
    });
    fireEvent.click(await screen.findByRole("button", { name: "Download" }));
    await screen.findByText("The download failed. Please try again.");
    expect(downloads).toEqual([]);
  });
});
