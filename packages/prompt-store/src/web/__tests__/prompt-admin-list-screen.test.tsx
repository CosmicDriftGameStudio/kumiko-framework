// kumiko-lint-ignore-file test-length existing suite, predates the test-length budget
// prompt-admin list — declarative projectionList screen (no more custom JSX).
// Mounts the REAL screen definition from promptStoreFeature through
// KumikoScreen against a stub dispatcher, proving the wiring end to end
// instead of re-asserting the screen's static shape.

import { describe, expect, test } from "bun:test";
import {
  ColumnRenderersProvider,
  createStaticLocaleResolver,
  DispatcherProvider,
  type FeatureSchema,
  KumikoScreen,
  kumikoDefaultTranslations,
  LocaleProvider,
  type NavApi,
  NavProvider,
  type NavTarget,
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
import type { ReactNode } from "react";
import {
  PROMPT_ADMIN_AUTHOR_CELL_COMPONENT,
  PROMPT_ADMIN_EDIT_SCREEN_ID,
  PROMPT_ADMIN_SCREEN_ID,
} from "../../constants.ts";
import { promptStoreFeature } from "../../feature.ts";
import { defaultTranslations } from "../i18n.ts";
import { PromptAuthorCell } from "../prompt-author-cell.tsx";

function keysResponse(authorLabel: string | null) {
  return {
    rows: [
      { promptKey: "demo-app:whatsapp:uk:en", revision: 2, note: "tighten tone", authorLabel },
    ],
    nextCursor: null,
  };
}

function makeDispatcher(authorLabel: string | null): Dispatcher {
  const statusStore = createStore<DispatcherStatus>("online");
  return {
    write: (async (): Promise<WriteResult> => ({
      isSuccess: true,
      data: {},
    })) as Dispatcher["write"],
    query: (async (type: string): Promise<QueryResult> => {
      if (type === "prompt-store:query:keys") {
        return { isSuccess: true, data: keysResponse(authorLabel) };
      }
      throw new Error(`unexpected query type in test: ${type}`);
    }) as Dispatcher["query"],
    batch: (async () => ({ isSuccess: true, results: [] })) as Dispatcher["batch"],
    statusStore,
    async *stream() {},
    pendingWrites: () => [],
    pendingFiles: () => [],
  } as unknown as Dispatcher;
}

const stubResolver = createStaticLocaleResolver();
const SCREEN_QN = "prompt-store:screen:prompt-admin";

function renderListScreen(authorLabel: string | null, navigateSpy: (target: NavTarget) => void) {
  const screen = promptStoreFeature.screens[PROMPT_ADMIN_SCREEN_ID];
  if (screen === undefined) throw new Error("prompt-admin screen not registered");
  const schema: FeatureSchema = {
    featureName: "prompt-store",
    entities: {},
    screens: [screen],
  };
  const nav: NavApi = {
    route: { screenId: SCREEN_QN },
    navigate: navigateSpy,
    replace: () => {},
    hrefFor: () => "",
    searchParams: {},
    setSearchParams: () => {},
  };
  const wrapper = ({ children }: { readonly children: ReactNode }): ReactNode => (
    <LocaleProvider
      resolver={stubResolver}
      fallbackBundles={[kumikoDefaultTranslations, defaultTranslations]}
    >
      <UserRolesProvider roles={["TenantAdmin"]}>
        <PrimitivesProvider value={defaultPrimitives}>
          <ColumnRenderersProvider
            value={{ [PROMPT_ADMIN_AUTHOR_CELL_COMPONENT]: PromptAuthorCell }}
          >
            <DispatcherProvider dispatcher={makeDispatcher(authorLabel)}>
              <NavProvider value={nav}>{children}</NavProvider>
            </DispatcherProvider>
          </ColumnRenderersProvider>
        </PrimitivesProvider>
      </UserRolesProvider>
    </LocaleProvider>
  );
  return render(<KumikoScreen schema={schema} qn={SCREEN_QN} />, { wrapper });
}

describe("prompt-admin list screen (declarative projectionList)", () => {
  test("lists a key once and shows the server-resolved author name, not a raw id", async () => {
    const { findByText, queryByText } = renderListScreen("Ada", () => {});

    await findByText("demo-app:whatsapp:uk:en");
    await findByText("Ada");
    expect(queryByText("user-1")).toBeNull();
  });

  // authorLabel: null is what keysQuery returns for a deleted/unmatched
  // author (see resolveAuthorLabels in feature.ts) — the cell must render
  // the unknown fallback, never the raw id, and must not query for it (the
  // dispatcher's query() stub throws on anything but prompt-store:query:keys,
  // so a stray tenant:query:members call here would fail the test).
  test("a null author label does not fall back to a raw id or trigger a lookup query", async () => {
    const { findByText, queryByText } = renderListScreen(null, () => {});

    await findByText("Unknown");
    expect(queryByText("deleted-user-42")).toBeNull();
  });

  test("opening a key navigates to the edit screen with the key as entityId", async () => {
    const targets: NavTarget[] = [];
    const { findByText } = renderListScreen("Ada", (target) => targets.push(target));

    // The row-click action renders the first cell as the link; the kebab holds the rest.
    fireEvent.click(await findByText("demo-app:whatsapp:uk:en"));

    await waitFor(() => {
      expect(targets.length).toBeGreaterThan(0);
    });
    expect(targets[0]).toEqual({
      screenId: PROMPT_ADMIN_EDIT_SCREEN_ID,
      entityId: "demo-app:whatsapp:uk:en",
    });
  });
});
