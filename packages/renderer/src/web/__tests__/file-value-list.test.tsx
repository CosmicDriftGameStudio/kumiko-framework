import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import type {
  EntityDefinition,
  EntityEditScreenDefinition,
  ProjectionDetailScreenDefinition,
} from "@cosmicdrift/kumiko-framework/ui-types";
import { act, fireEvent, waitFor } from "@testing-library/react";
import { DispatcherProvider, type FeatureSchema, KumikoScreen } from "../../index.ts";
import { FileValueList } from "../primitives/file-value-list.tsx";
import { createMockDispatcher, render } from "./test-utils.tsx";

const PDF_ID = "11111111-2222-4333-8444-555555555555";
const PNG_ID = "66666666-7777-4888-8999-000000000000";
const NEWER_PDF_ID = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
const SECOND_PNG_ID = "12121212-3434-4565-8787-909090909090";
const realFetch = globalThis.fetch;

const METAS: Record<string, { fileName: string; mimeType: string }> = {
  [PDF_ID]: { fileName: "Rechnung-Oktober.pdf", mimeType: "application/pdf" },
  [PNG_ID]: { fileName: "Beleg-Foto.png", mimeType: "image/png" },
  [NEWER_PDF_ID]: { fileName: "Expose-November.pdf", mimeType: "application/pdf" },
  [SECOND_PNG_ID]: { fileName: "Zweites-Foto.png", mimeType: "image/png" },
};

beforeEach(() => {
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (!url.startsWith("/api/files/meta?ids=")) return new Response("not found", { status: 404 });
    const files = Object.entries(METAS)
      .filter(([id]) => url.includes(id))
      .map(([id, meta]) => ({ id, ...meta, size: 1 }));
    return new Response(JSON.stringify({ files }), { status: 200 });
  }) as unknown as typeof fetch;
});
afterEach(() => {
  globalThis.fetch = realFetch;
});

describe("FileValueList", () => {
  test("lists name and download link per file, and a preview toggle only for the PDF", async () => {
    const { findByText, getByTestId, queryByTestId } = render(
      <FileValueList fileIds={[PDF_ID, PNG_ID]} testId="files" />,
    );
    await findByText("Beleg-Foto.png");
    await findByText("Rechnung-Oktober.pdf");
    expect(getByTestId(`files-${PDF_ID}-download`).getAttribute("href")).toBe(
      `/api/files/${PDF_ID}`,
    );
    expect(getByTestId(`files-${PNG_ID}-download`).getAttribute("href")).toBe(
      `/api/files/${PNG_ID}`,
    );
    getByTestId(`files-${PDF_ID}-preview-toggle`);
    expect(queryByTestId(`files-${PNG_ID}-preview-toggle`)).toBeNull();
  });

  test("the toggle mounts and hides the PDF preview container", async () => {
    const { findByTestId, getByTestId, queryByTestId } = render(
      <FileValueList fileIds={[PDF_ID]} testId="files" />,
    );
    const toggle = await findByTestId(`files-${PDF_ID}-preview-toggle`);
    expect(queryByTestId(`file-preview-${PDF_ID}`)).toBeNull();
    await act(async () => {
      fireEvent.click(toggle);
    });
    getByTestId(`file-preview-${PDF_ID}`);
    await act(async () => {
      fireEvent.click(toggle);
    });
    await waitFor(() => expect(queryByTestId(`file-preview-${PDF_ID}`)).toBeNull());
  });

  test("previewOpenByDefault opens only the newest file's preview, the last uploaded id", async () => {
    const { findByTestId, getByTestId, queryByTestId } = render(
      <FileValueList fileIds={[PDF_ID, NEWER_PDF_ID]} previewOpenByDefault testId="files" />,
    );
    await findByTestId(`file-preview-${NEWER_PDF_ID}`);
    getByTestId(`files-${PDF_ID}-preview-toggle`);
    expect(queryByTestId(`file-preview-${PDF_ID}`)).toBeNull();
  });

  test("without previewOpenByDefault the preview starts closed", async () => {
    const { findByTestId, queryByTestId } = render(
      <FileValueList fileIds={[PDF_ID]} testId="files" />,
    );
    await findByTestId(`files-${PDF_ID}-preview-toggle`);
    expect(queryByTestId(`file-preview-${PDF_ID}`)).toBeNull();
  });

  test("a non-uuid id is plain text and triggers no request", () => {
    let requests = 0;
    globalThis.fetch = (async () => {
      requests += 1;
      return new Response("{}");
    }) as unknown as typeof fetch;
    const { getByText, container } = render(<FileValueList fileIds={["../x"]} />);
    getByText("../x");
    expect(container.querySelector("a")).toBeNull();
    expect(requests).toBe(0);
  });
});

describe("FileValueList as picture gallery", () => {
  test("each photo is a button that opens the lightbox on that photo, with download in it", async () => {
    const { findByText, getByRole, getByAltText, queryByAltText } = render(
      <FileValueList fileIds={[PNG_ID, SECOND_PNG_ID]} asImages testId="pics" />,
    );
    await findByText("Beleg-Foto.png");
    await findByText("Zweites-Foto.png");
    await act(async () => {
      fireEvent.click(getByRole("button", { name: "View: Zweites-Foto.png" }));
    });
    expect(getByAltText("Zweites-Foto.png").getAttribute("src")).toBe(
      `/api/files/${SECOND_PNG_ID}`,
    );
    expect(queryByAltText("Beleg-Foto.png")).toBeNull();
    // The page behind the open lightbox is hidden from the tree, so this is the link inside it.
    expect(getByRole("link", { name: "Download" }).getAttribute("href")).toBe(
      `/api/files/${SECOND_PNG_ID}`,
    );
  });

  test("the lightbox pages through all photos of the field", async () => {
    const { findByText, getByRole, getByLabelText, getByAltText } = render(
      <FileValueList fileIds={[PNG_ID, SECOND_PNG_ID]} asImages testId="pics" />,
    );
    await findByText("Zweites-Foto.png");
    await act(async () => {
      fireEvent.click(getByRole("button", { name: "View: Beleg-Foto.png" }));
    });
    getByAltText("Beleg-Foto.png");
    await act(async () => {
      fireEvent.click(getByLabelText(/next/i));
    });
    getByAltText("Zweites-Foto.png");
  });

  test("the photo stands above its name and a download link", async () => {
    const { findByText, getByTestId, getByRole } = render(
      <FileValueList fileIds={[PNG_ID]} asImages testId="pics" />,
    );
    await findByText("Beleg-Foto.png");
    getByTestId(`pics-${PNG_ID}-image`);
    const link = getByRole("link", { name: "Download" });
    expect(link.getAttribute("download")).toBe("Beleg-Foto.png");
    expect(link.getAttribute("href")).toBe(`/api/files/${PNG_ID}`);
  });

  test("a non-uuid id stays plain text without a button", () => {
    const { getByText, container } = render(<FileValueList fileIds={["../x"]} asImages />);
    getByText("../x");
    expect(container.querySelector("button")).toBeNull();
  });

  test("without asImages the list has no picture buttons", async () => {
    const { findByText, container } = render(<FileValueList fileIds={[PNG_ID]} />);
    await findByText("Beleg-Foto.png");
    expect(container.querySelector("button")).toBeNull();
  });
});

describe("renderer format file on read-only fields", () => {
  test("a projectionDetail layout field shows the file list instead of the raw ids", async () => {
    const screenDef = {
      id: "expose-detail",
      type: "projectionDetail",
      query: "demo:query:expose",
      singleton: true,
      layout: {
        sections: [
          { title: "Unterlagen", fields: [{ field: "exposeFiles", renderer: { format: "file" } }] },
        ],
      },
    } as ProjectionDetailScreenDefinition;
    const schema: FeatureSchema = {
      featureName: "demo",
      entities: {},
      screens: [screenDef as FeatureSchema["screens"][number]],
    };
    const dispatcher = createMockDispatcher({
      query: (async () => ({
        isSuccess: true,
        data: { id: "e1", exposeFiles: [PDF_ID, PNG_ID] },
      })) as never,
    });
    const { findByText, getByTestId, queryByText } = render(
      <DispatcherProvider dispatcher={dispatcher}>
        <KumikoScreen schema={schema} qn="demo:screen:expose-detail" />
      </DispatcherProvider>,
    );
    await findByText("Rechnung-Oktober.pdf");
    getByTestId(`field-value-exposeFiles-${PDF_ID}-download`);
    expect(queryByText(PDF_ID)).toBeNull();
  });

  test("format image shows the picture above the name instead of the raw id", async () => {
    const screenDef = {
      id: "expose-detail",
      type: "projectionDetail",
      query: "demo:query:expose",
      singleton: true,
      layout: {
        sections: [{ title: "Fotos", fields: [{ field: "photo", renderer: { format: "image" } }] }],
      },
    } as ProjectionDetailScreenDefinition;
    const schema: FeatureSchema = {
      featureName: "demo",
      entities: {},
      screens: [screenDef as FeatureSchema["screens"][number]],
    };
    const dispatcher = createMockDispatcher({
      query: (async () => ({ isSuccess: true, data: { id: "e1", photo: PNG_ID } })) as never,
    });
    const { findByTestId, queryByText } = render(
      <DispatcherProvider dispatcher={dispatcher}>
        <KumikoScreen schema={schema} qn="demo:screen:expose-detail" />
      </DispatcherProvider>,
    );
    const picture = await findByTestId(`field-value-photo-${PNG_ID}-image`);
    expect(picture.outerHTML).toContain(PNG_ID);
    expect(queryByText(PNG_ID)).toBeNull();
  });

  test("a file field with actions gets its download as an outlined button, one without keeps the link", async () => {
    const screenDef = {
      id: "expose-detail",
      type: "projectionDetail",
      query: "demo:query:expose",
      singleton: true,
      layout: {
        sections: [
          {
            title: "Unterlagen",
            fields: [
              {
                field: "exposeFiles",
                renderer: { format: "file" },
                actions: [
                  { kind: "navigate", id: "go", label: "actions.go", screen: "expose-detail" },
                ],
              },
              { field: "otherFiles", renderer: { format: "file" } },
            ],
          },
        ],
      },
    } as ProjectionDetailScreenDefinition;
    const schema: FeatureSchema = {
      featureName: "demo",
      entities: {},
      screens: [screenDef as FeatureSchema["screens"][number]],
    };
    const dispatcher = createMockDispatcher({
      query: (async () => ({
        isSuccess: true,
        data: { id: "e1", exposeFiles: [PDF_ID], otherFiles: [PNG_ID] },
      })) as never,
    });
    const { findByText, getByTestId } = render(
      <DispatcherProvider dispatcher={dispatcher}>
        <KumikoScreen schema={schema} qn="demo:screen:expose-detail" />
      </DispatcherProvider>,
    );
    await findByText("Rechnung-Oktober.pdf");
    await findByText("Beleg-Foto.png");
    expect(getByTestId(`field-value-exposeFiles-${PDF_ID}-download`).className).toContain("border");
    expect(getByTestId(`field-value-otherFiles-${PNG_ID}-download`).className).toContain(
      "underline",
    );
  });

  test("a file field with actions and a file sits in a primary box, one without a file shows a dash", async () => {
    const screenDef = {
      id: "expose-detail",
      type: "projectionDetail",
      query: "demo:query:expose",
      singleton: true,
      layout: {
        sections: [
          {
            title: "Unterlagen",
            fields: [
              {
                field: "exposeFiles",
                renderer: { format: "file" },
                actions: [
                  { kind: "navigate", id: "go", label: "actions.go", screen: "expose-detail" },
                ],
              },
              {
                field: "emptyFiles",
                renderer: { format: "file" },
                actions: [
                  {
                    kind: "navigate",
                    id: "go-empty",
                    label: "actions.go",
                    screen: "expose-detail",
                  },
                ],
              },
            ],
          },
        ],
      },
    } as ProjectionDetailScreenDefinition;
    const schema: FeatureSchema = {
      featureName: "demo",
      entities: {},
      screens: [screenDef as FeatureSchema["screens"][number]],
    };
    const dispatcher = createMockDispatcher({
      query: (async () => ({
        isSuccess: true,
        data: { id: "e1", exposeFiles: [PDF_ID], emptyFiles: [] },
      })) as never,
    });
    const { findByText, getByTestId } = render(
      <DispatcherProvider dispatcher={dispatcher}>
        <KumikoScreen schema={schema} qn="demo:screen:expose-detail" />
      </DispatcherProvider>,
    );
    const fileName = await findByText("Rechnung-Oktober.pdf");
    const box = fileName.closest(".rounded-lg");
    expect(box?.className).toContain("border-primary/40");
    expect(box?.className).toContain("bg-primary/5");
    expect(fileName.className).toContain("font-semibold");
    expect(getByTestId("field-emptyFiles").querySelector(".rounded-lg")).toBeNull();
    expect(getByTestId("field-value-emptyFiles").textContent).toBe("—");
  });

  test("a readOnly entityEdit field behaves the same", async () => {
    const entity = {
      fields: { docs: { type: "text", required: false } },
    } as unknown as EntityDefinition;
    const screenDef: EntityEditScreenDefinition = {
      id: "thing-edit",
      type: "entityEdit",
      entity: "thing",
      layout: {
        sections: [{ fields: [{ field: "docs", readOnly: true, renderer: { format: "file" } }] }],
      },
    };
    const schema: FeatureSchema = {
      featureName: "demo",
      entities: { thing: entity },
      screens: [screenDef],
    };
    const dispatcher = createMockDispatcher({
      query: (async () => ({ isSuccess: true, data: { id: "t1", docs: PNG_ID } })) as never,
    });
    const { findByText, getByTestId, queryByText } = render(
      <DispatcherProvider dispatcher={dispatcher}>
        <KumikoScreen schema={schema} qn="demo:screen:thing-edit" entityId="t1" />
      </DispatcherProvider>,
    );
    await findByText("Beleg-Foto.png");
    getByTestId(`field-value-docs-${PNG_ID}-download`);
    expect(queryByText(PNG_ID)).toBeNull();
  });
});
