import { describe, expect, test } from "bun:test";
import { render, waitFor } from "@testing-library/react";
import type { ComponentType, ReactNode } from "react";
import {
  DroppedToolbarActionContext,
  type DroppedToolbarActionKind,
} from "../../app/dropped-toolbar-actions.ts";
import { NavProvider } from "../../app/nav.tsx";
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
    { kind: "exportCsv", id: "csv", label: "CSV", query: "orders:query:notifications:csv" },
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

function renderSection(dropped: DroppedToolbarActionKind[]) {
  return render(
    <LocaleProvider
      resolver={createStaticLocaleResolver({ locale: "en-US" })}
      fallbackBundles={[kumikoDefaultTranslations]}
    >
      <DispatcherProvider dispatcher={createMockDispatcher({})}>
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
            <DroppedToolbarActionContext value={(kind) => dropped.push(kind)}>
              <RelatedListSection
                section={section}
                parentId="order-1"
                record={{ id: "order-1" }}
                featureName="orders"
              />
            </DroppedToolbarActionContext>
          </NavProvider>
        </PrimitivesProvider>
      </DispatcherProvider>
    </LocaleProvider>,
  );
}

describe("RelatedListSection dropped toolbar actions", () => {
  test("reports only the download, since a relatedList never offers exportCsv", async () => {
    const dropped: DroppedToolbarActionKind[] = [];
    renderSection(dropped);
    await waitFor(() => expect(dropped).toEqual(["download"]));
  });
});
