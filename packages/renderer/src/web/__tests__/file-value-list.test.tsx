import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import type {
  EntityDefinition,
  EntityEditScreenDefinition,
  ProjectionDetailScreenDefinition,
  ScreenDefinition,
} from "@cosmicdrift/kumiko-framework/ui-types";
import { act, fireEvent, waitFor } from "@testing-library/react";
import type { ComponentProps } from "react";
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

function renderList(fileIds: string[], props: Partial<ComponentProps<typeof FileValueList>> = {}) {
  return render(<FileValueList fileIds={fileIds} testId="files" {...props} />);
}

const clickInAct = (element: HTMLElement) =>
  act(async () => {
    fireEvent.click(element);
  });

describe("FileValueList", () => {
  test("lists name and download link per file, and a preview toggle only for the PDF", async () => {
    const { findByText, getByTestId, queryByTestId } = renderList([PDF_ID, PNG_ID]);
    await findByText("Beleg-Foto.png");
    await findByText("Rechnung-Oktober.pdf");
    for (const id of [PDF_ID, PNG_ID]) {
      expect(getByTestId(`files-${id}-download`).getAttribute("href")).toBe(`/api/files/${id}`);
    }
    getByTestId(`files-${PDF_ID}-preview-toggle`);
    expect(queryByTestId(`files-${PNG_ID}-preview-toggle`)).toBeNull();
  });

  test("the toggle mounts and hides the PDF preview container", async () => {
    const { findByTestId, getByTestId, queryByTestId } = renderList([PDF_ID]);
    const toggle = await findByTestId(`files-${PDF_ID}-preview-toggle`);
    expect(queryByTestId(`file-preview-${PDF_ID}`)).toBeNull();
    await clickInAct(toggle);
    getByTestId(`file-preview-${PDF_ID}`);
    await clickInAct(toggle);
    await waitFor(() => expect(queryByTestId(`file-preview-${PDF_ID}`)).toBeNull());
  });

  test("previewOpenByDefault opens only the newest file's preview, the last uploaded id", async () => {
    const { findByTestId, getByTestId, queryByTestId } = renderList([PDF_ID, NEWER_PDF_ID], {
      previewOpenByDefault: true,
    });
    await findByTestId(`file-preview-${NEWER_PDF_ID}`);
    getByTestId(`files-${PDF_ID}-preview-toggle`);
    expect(queryByTestId(`file-preview-${PDF_ID}`)).toBeNull();
  });

  test("without previewOpenByDefault the preview starts closed", async () => {
    const { findByTestId, queryByTestId } = renderList([PDF_ID]);
    await findByTestId(`files-${PDF_ID}-preview-toggle`);
    expect(queryByTestId(`file-preview-${PDF_ID}`)).toBeNull();
  });

  test("a non-uuid id is plain text and triggers no request", () => {
    let requests = 0;
    globalThis.fetch = (async () => {
      requests += 1;
      return new Response("{}");
    }) as unknown as typeof fetch;
    const { getByText, container } = renderList(["../x"]);
    getByText("../x");
    expect(container.querySelector("a")).toBeNull();
    expect(requests).toBe(0);
  });
});

describe("FileValueList as picture gallery", () => {
  const renderGallery = (...fileIds: string[]) =>
    renderList(fileIds, { asImages: true, testId: "pics" });

  test("each photo is a button that opens the lightbox on that photo, with download in it", async () => {
    const { findByText, getByRole, getByAltText, queryByAltText } = renderGallery(
      PNG_ID,
      SECOND_PNG_ID,
    );
    await findByText("Beleg-Foto.png");
    await findByText("Zweites-Foto.png");
    await clickInAct(getByRole("button", { name: "View: Zweites-Foto.png" }));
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
    const { findByText, getByRole, getByLabelText, getByAltText } = renderGallery(
      PNG_ID,
      SECOND_PNG_ID,
    );
    await findByText("Zweites-Foto.png");
    await clickInAct(getByRole("button", { name: "View: Beleg-Foto.png" }));
    getByAltText("Beleg-Foto.png");
    await clickInAct(getByLabelText(/next/i));
    getByAltText("Zweites-Foto.png");
  });

  test("the photo stands above its name and a download link", async () => {
    const { findByText, getByTestId, getByRole } = renderGallery(PNG_ID);
    await findByText("Beleg-Foto.png");
    getByTestId(`pics-${PNG_ID}-image`);
    const link = getByRole("link", { name: "Download" });
    expect(link.getAttribute("download")).toBe("Beleg-Foto.png");
    expect(link.getAttribute("href")).toBe(`/api/files/${PNG_ID}`);
  });

  test("a non-uuid id stays plain text without a button", () => {
    const { getByText, container } = renderGallery("../x");
    getByText("../x");
    expect(container.querySelector("button")).toBeNull();
  });

  test("without asImages the list has no picture buttons", async () => {
    const { findByText, container } = renderList([PNG_ID]);
    await findByText("Beleg-Foto.png");
    expect(container.querySelector("button")).toBeNull();
  });
});

type Data = Record<string, unknown>;

function renderScreen(
  screenDef: ScreenDefinition,
  data: Data,
  options: { entities?: FeatureSchema["entities"]; entityId?: string } = {},
) {
  const schema: FeatureSchema = {
    featureName: "demo",
    entities: options.entities ?? {},
    screens: [screenDef as FeatureSchema["screens"][number]],
  };
  const dispatcher = createMockDispatcher({
    query: (async () => ({ isSuccess: true, data })) as never,
  });
  return render(
    <DispatcherProvider dispatcher={dispatcher}>
      <KumikoScreen
        schema={schema}
        qn={`demo:screen:${screenDef.id}`}
        {...(options.entityId !== undefined && { entityId: options.entityId })}
      />
    </DispatcherProvider>,
  );
}

type DetailSection = Extract<
  ProjectionDetailScreenDefinition["layout"]["sections"][number],
  { fields: unknown }
>;

function renderDetail(title: string, fields: DetailSection["fields"], data: Data) {
  const screenDef = {
    id: "expose-detail",
    type: "projectionDetail",
    query: "demo:query:expose",
    singleton: true,
    layout: { sections: [{ title, fields }] },
  } as ProjectionDetailScreenDefinition;
  return renderScreen(screenDef, { id: "e1", ...data });
}

const fileField = (field: string) => ({ field, renderer: { format: "file" as const } });

const withAction = (field: string, actionId: string) => ({
  ...fileField(field),
  actions: [
    { kind: "navigate" as const, id: actionId, label: "actions.go", screen: "expose-detail" },
  ],
});

describe("renderer format file on read-only fields", () => {
  test("a projectionDetail layout field shows the file list instead of the raw ids", async () => {
    const { findByText, getByTestId, queryByText } = renderDetail(
      "Unterlagen",
      [fileField("exposeFiles")],
      { exposeFiles: [PDF_ID, PNG_ID] },
    );
    await findByText("Rechnung-Oktober.pdf");
    getByTestId(`field-value-exposeFiles-${PDF_ID}-download`);
    expect(queryByText(PDF_ID)).toBeNull();
  });

  test("format image shows the picture above the name instead of the raw id", async () => {
    const { findByTestId, queryByText } = renderDetail(
      "Fotos",
      [{ field: "photo", renderer: { format: "image" } }],
      { photo: PNG_ID },
    );
    const picture = await findByTestId(`field-value-photo-${PNG_ID}-image`);
    expect(picture.outerHTML).toContain(PNG_ID);
    expect(queryByText(PNG_ID)).toBeNull();
  });

  test("a file field with actions gets its download as an outlined button, one without keeps the link", async () => {
    const { findByText, getByTestId } = renderDetail(
      "Unterlagen",
      [withAction("exposeFiles", "go"), fileField("otherFiles")],
      { exposeFiles: [PDF_ID], otherFiles: [PNG_ID] },
    );
    await findByText("Rechnung-Oktober.pdf");
    await findByText("Beleg-Foto.png");
    expect(getByTestId(`field-value-exposeFiles-${PDF_ID}-download`).className).toContain("border");
    expect(getByTestId(`field-value-otherFiles-${PNG_ID}-download`).className).toContain(
      "underline",
    );
  });

  test("a file field with actions and a file sits in a primary box, one without a file shows a dash", async () => {
    const { findByText, getByTestId } = renderDetail(
      "Unterlagen",
      [withAction("exposeFiles", "go"), withAction("emptyFiles", "go-empty")],
      { exposeFiles: [PDF_ID], emptyFiles: [] },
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
      layout: { sections: [{ fields: [{ ...fileField("docs"), readOnly: true }] }] },
    };
    const { findByText, getByTestId, queryByText } = renderScreen(
      screenDef,
      { id: "t1", docs: PNG_ID },
      { entities: { thing: entity }, entityId: "t1" },
    );
    await findByText("Beleg-Foto.png");
    getByTestId(`field-value-docs-${PNG_ID}-download`);
    expect(queryByText(PNG_ID)).toBeNull();
  });
});
