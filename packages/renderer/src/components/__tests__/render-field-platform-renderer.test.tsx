// A field renderer may name a React cell for the web and a `native` format for the phone. The phone
// registers no React cells, so it takes the format; the web keeps its registered cell.

import { afterEach, describe, expect, test } from "bun:test";
import { cleanup, render, screen } from "@testing-library/react";
import type { ComponentType, ReactNode } from "react";
import { ColumnRenderersProvider } from "../../app/column-renderers.tsx";
import type { EditFieldViewModel } from "../../headless/index.ts";
import { createStaticLocaleResolver, LocaleProvider } from "../../i18n.tsx";
import {
  type CorePrimitives,
  type FileValueListProps,
  PrimitivesProvider,
  type TextProps,
} from "../../primitives.tsx";
import { createStubPrimitives } from "../../testing.ts";
import { FieldRendererOutput } from "../render-field-read-only.tsx";

afterEach(cleanup);

const textOf: ComponentType<TextProps> = ({ children, testId }) => (
  <span data-testid={testId}>{children}</span>
);
const fileListOf: ComponentType<FileValueListProps> = ({ fileIds }) => (
  <div data-testid="file-line">{fileIds.join(",")}</div>
);
const primitives: CorePrimitives = createStubPrimitives({
  Text: textOf,
  FileValueList: fileListOf,
});

const field: EditFieldViewModel = {
  field: "fileRefId",
  label: "Original",
  type: "text",
  value: "file-1",
  visible: true,
  readOnly: true,
  required: false,
};
const renderer = {
  react: { __component: "source-file-link" },
  native: { format: "file" },
} as const;

function output(withCell: boolean, declared: unknown = renderer): ReactNode {
  const view = (
    <LocaleProvider resolver={createStaticLocaleResolver({ locale: "en-US" })}>
      <PrimitivesProvider value={primitives}>
        <FieldRendererOutput
          field={field}
          renderer={declared as typeof renderer}
          appLocale="en-US"
        />
      </PrimitivesProvider>
    </LocaleProvider>
  );
  return withCell ? (
    <ColumnRenderersProvider
      value={{ "source-file-link": () => <span data-testid="source-cell">cell</span> }}
    >
      {view}
    </ColumnRenderersProvider>
  ) : (
    view
  );
}

describe("a field renderer with a React cell and a native format", () => {
  test("without the cell registered it draws the file line, no raw id", () => {
    render(output(false));
    expect(screen.getByTestId("file-line").textContent).toBe("file-1");
    expect(screen.queryByTestId("field-value-fileRefId")).toBeNull();
  });

  test("with the cell registered the cell stays in charge", () => {
    render(output(true));
    screen.getByTestId("source-cell");
    expect(screen.queryByTestId("file-line")).toBeNull();
  });

  test("a renderer that names only the React cell keeps the plain value", () => {
    render(output(false, { react: { __component: "source-file-link" } }));
    expect(screen.getByTestId("field-value-fileRefId").textContent).toBe("file-1");
    expect(screen.queryByTestId("file-line")).toBeNull();
  });
});
