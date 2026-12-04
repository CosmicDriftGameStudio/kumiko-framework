import { describe, expect, test } from "bun:test";
import { fireEvent, render, screen as rtlScreen, waitFor } from "@testing-library/react";
import type { ComponentType, ReactNode } from "react";
import { NavProvider } from "../../app/nav.tsx";
import { TextFileSaverProvider } from "../../app/text-file-saver-context.tsx";
import { DispatcherProvider } from "../../context/dispatcher-context.tsx";
import type { EditRelatedListSectionViewModel } from "../../headless/index.ts";
import { createStaticLocaleResolver, LocaleProvider } from "../../i18n.tsx";
import { kumikoDefaultTranslations } from "../../i18n-defaults.ts";
import { type DataTableProps, PrimitivesProvider } from "../../primitives.tsx";
import { createMockDispatcher, createStubPrimitives } from "../../testing.ts";
import { RelatedListSection } from "../related-list-section.tsx";

const noop = () => {};

const section: EditRelatedListSectionViewModel = {
  kind: "relatedList",
  title: "History",
  query: "orders:query:notifications:list",
  columns: [{ field: "name" }],
  pageSize: 20,
  toolbarActions: [
    { kind: "download", id: "zip", label: "All as ZIP", query: "orders:query:notifications:zip" },
  ],
};

const passChildren = ({ children }: { readonly children?: ReactNode }): ReactNode => children;

const toolbarEndOnly: ComponentType<DataTableProps> = (props) => <>{props.toolbarEnd}</>;

const clickableButton = ({
  children,
  testId,
  onClick,
}: {
  readonly children?: ReactNode;
  readonly testId?: string;
  readonly onClick?: () => void;
}) => (
  <button type="button" data-testid={testId} onClick={() => onClick?.()}>
    {children}
  </button>
);

function renderSection(
  dispatcher: ReturnType<typeof createMockDispatcher>,
  urlDownloader?: (fileName: string, url: string) => void,
) {
  const tree = (
    <LocaleProvider
      resolver={createStaticLocaleResolver({ locale: "en-US" })}
      fallbackBundles={[kumikoDefaultTranslations]}
    >
      <DispatcherProvider dispatcher={dispatcher}>
        <PrimitivesProvider
          value={createStubPrimitives({
            DataTable: toolbarEndOnly,
            Button: clickableButton,
            Field: passChildren,
            Card: passChildren,
            Grid: passChildren,
            Section: passChildren,
            GridCell: passChildren,
          })}
        >
          <NavProvider
            value={{
              route: undefined,
              navigate: noop,
              replace: noop,
              hrefFor: () => "#",
              searchParams: {},
              setSearchParams: noop,
            }}
          >
            <RelatedListSection
              section={section}
              parentId="order-1"
              record={{ id: "order-1" }}
              featureName="orders"
            />
          </NavProvider>
        </PrimitivesProvider>
      </DispatcherProvider>
    </LocaleProvider>
  );
  return render(
    urlDownloader === undefined ? (
      tree
    ) : (
      <TextFileSaverProvider saver={noop} urlDownloader={urlDownloader}>
        {tree}
      </TextFileSaverProvider>
    ),
  );
}

describe("RelatedListSection — download toolbar action", () => {
  test("queries with the parent pin and without paging, then hands the url to the platform downloader", async () => {
    const queries: Array<{ type: string; payload: unknown }> = [];
    const downloads: Array<{ fileName: string; url: string }> = [];
    const dispatcher = createMockDispatcher({
      query: async (type, payload) => {
        queries.push({ type, payload });
        return type === "orders:query:notifications:zip"
          ? { isSuccess: true, data: { fileName: "all.zip", url: "https://files.example/all.zip" } }
          : { isSuccess: true, data: { rows: [{ id: "r1", name: "Alice" }], nextCursor: null } };
      },
    });
    renderSection(dispatcher, (fileName, url) => downloads.push({ fileName, url }));

    fireEvent.click(await rtlScreen.findByTestId("render-list-toolbar-action-zip"));
    await waitFor(() =>
      expect(queries.find((q) => q.type === "orders:query:notifications:zip")?.payload).toEqual({
        id: "order-1",
      }),
    );
    await waitFor(() =>
      expect(downloads).toEqual([{ fileName: "all.zip", url: "https://files.example/all.zip" }]),
    );
  });

  test("stays hidden on a host without a url downloader", async () => {
    const queries: string[] = [];
    const dispatcher = createMockDispatcher({
      query: async (type) => {
        queries.push(type);
        return { isSuccess: true, data: { rows: [], nextCursor: null } };
      },
    });
    renderSection(dispatcher);

    await waitFor(() => expect(queries).toEqual(["orders:query:notifications:list"]));
    expect(rtlScreen.queryByTestId("render-list-toolbar-action-zip")).toBeNull();
  });
});
