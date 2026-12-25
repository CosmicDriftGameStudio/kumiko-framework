// kumiko-lint-ignore-file test-length existing suite, predates the test-length budget
import { describe, expect, test } from "bun:test";
import {
  createStaticLocaleResolver,
  DispatcherProvider,
  type FeatureSchema,
  KumikoScreen,
  kumikoDefaultTranslations,
  LocaleProvider,
  type NavApi,
  NavProvider,
  PrimitivesProvider,
  UserRolesProvider,
} from "@cosmicdrift/kumiko-renderer";
import type {
  Dispatcher,
  DispatcherStatus,
  QueryResult,
  WriteResult,
} from "@cosmicdrift/kumiko-renderer/headless";
import { createStore } from "@cosmicdrift/kumiko-renderer/headless";
import { defaultPrimitives } from "@cosmicdrift/kumiko-renderer/web";
import { fireEvent, render, waitFor } from "@testing-library/react";
import { type ReactNode, useState } from "react";
import { PROMPT_ADMIN_EDIT_SCREEN_ID } from "../../constants.ts";
import { promptStoreFeature } from "../../feature.ts";
import { defaultTranslations } from "../i18n.ts";

const QN = "prompt-store:screen:prompt-admin-edit";
const detail = {
  promptKey: "k",
  content: "c",
  note: null,
  revision: 1,
  revisionSummary: "v1",
  model: null,
  effort: null,
  maxTokens: null,
};
const dispatcher = {
  write: (async (): Promise<WriteResult> => ({ isSuccess: true, data: {} })) as Dispatcher["write"],
  query: (async (): Promise<QueryResult> => ({
    isSuccess: true,
    data: detail,
  })) as Dispatcher["query"],
  batch: (async () => ({ isSuccess: true, results: [] })) as Dispatcher["batch"],
  statusStore: createStore<DispatcherStatus>("online"),
  async *stream() {},
  pendingWrites: () => [],
  pendingFiles: () => [],
} as unknown as Dispatcher;

function Harness({ children }: { readonly children: ReactNode }): ReactNode {
  const [params, setParams] = useState<Record<string, string>>({});
  const nav: NavApi = {
    route: { screenId: QN, entityId: "k" },
    navigate: () => {},
    replace: () => {},
    hrefFor: () => "",
    searchParams: params,
    setSearchParams: (next) => setParams({ ...params, ...next } as Record<string, string>),
  };
  return (
    <LocaleProvider
      resolver={createStaticLocaleResolver()}
      fallbackBundles={[kumikoDefaultTranslations, defaultTranslations]}
    >
      <UserRolesProvider roles={["TenantAdmin"]}>
        <PrimitivesProvider value={defaultPrimitives}>
          <DispatcherProvider dispatcher={dispatcher}>
            <NavProvider value={nav}>{children}</NavProvider>
          </DispatcherProvider>
        </PrimitivesProvider>
      </UserRolesProvider>
    </LocaleProvider>
  );
}

describe("prompt-admin edit tabs", () => {
  test("only the selected tab is active after switching", async () => {
    const screen = promptStoreFeature.screens[PROMPT_ADMIN_EDIT_SCREEN_ID];
    if (screen === undefined) throw new Error("edit screen missing");
    const schema: FeatureSchema = { featureName: "prompt-store", entities: {}, screens: [screen] };
    const { findAllByRole } = render(<KumikoScreen schema={schema} qn={QN} entityId="k" />, {
      wrapper: Harness,
    });
    const tabs = await findAllByRole("tab");
    const model = tabs[1];
    if (model === undefined) throw new Error("no model tab");
    fireEvent.mouseDown(model);
    fireEvent.click(model);
    fireEvent.focus(model);
    await waitFor(() => expect(model.getAttribute("data-state")).toBe("active"));
    const snapshot = (await findAllByRole("tab")).map((t) => [
      t.textContent,
      t.getAttribute("data-state"),
      t.getAttribute("aria-selected"),
    ]);
    expect(snapshot.filter((s) => s[1] === "active").length).toBe(1);
  });
});
