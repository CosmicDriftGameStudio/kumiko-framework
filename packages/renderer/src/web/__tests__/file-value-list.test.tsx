// How a read-only file value shows: name and download per file, a preview for PDFs, a gallery with
// lightbox for pictures, and the same through `renderer: { format }` of a screen field.

import { describe, expect, test } from "bun:test";
import type { ComponentProps } from "react";
import { RelatedPhotoGrid } from "../../components/related-photo-grid.tsx";
import { FileValueList } from "../primitives/file-value-list.tsx";
import { stubFetch, withFiles } from "./_file-meta-stage.tsx";
import { editScreen, entityWith, section } from "./_render-edit-stage.tsx";
import { click, mountScreen, render, screen, waitFor } from "./test-utils.tsx";

const PDF = "11111111-2222-4333-8444-555555555555";
const PNG = "66666666-7777-4888-8999-000000000000";
const NEWER_PDF = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
const SECOND_PNG = "12121212-3434-4565-8787-909090909090";

withFiles({
  [PDF]: { fileName: "Rechnung-Oktober.pdf" },
  [PNG]: { fileName: "Beleg-Foto.png", mimeType: "image/png" },
  [NEWER_PDF]: { fileName: "Expose-November.pdf" },
  [SECOND_PNG]: { fileName: "Zweites-Foto.png", mimeType: "image/png" },
});

const showList = (fileIds: string[], props: Partial<ComponentProps<typeof FileValueList>> = {}) =>
  render(<FileValueList fileIds={fileIds} testId="files" {...props} />);
const toggleOf = (id: string) => screen.queryByTestId(`files-${id}-preview-toggle`);
const previewOf = (id: string) => screen.queryByTestId(`file-preview-${id}`);

describe("FileValueList", () => {
  test("lists name and download link per file, and a preview toggle only for the PDF", async () => {
    showList([PDF, PNG]);
    await screen.findByText("Beleg-Foto.png");
    await screen.findByText("Rechnung-Oktober.pdf");
    const hrefOf = (id: string) => screen.getByTestId(`files-${id}-download`).getAttribute("href");
    expect([PDF, PNG].map(hrefOf)).toEqual([`/api/files/${PDF}`, `/api/files/${PNG}`]);
    // Only asImages turns a picture into a button.
    const buttons = screen.getAllByRole("button").map((button) => button.dataset["testid"]);
    expect(buttons).toStrictEqual([`files-${PDF}-preview-toggle`]);
  });

  test("the preview starts closed, the toggle opens and closes it", async () => {
    showList([PDF]);
    const toggle = await screen.findByTestId(`files-${PDF}-preview-toggle`);
    expect(previewOf(PDF)).toBeNull();
    await click(toggle);
    expect(previewOf(PDF)).not.toBeNull();
    await click(toggle);
    await waitFor(() => expect(previewOf(PDF)).toBeNull());
  });

  test("previewOpenByDefault opens only the last uploaded file", async () => {
    showList([PDF, NEWER_PDF], { previewOpenByDefault: true });
    await waitFor(() => expect(previewOf(NEWER_PDF)).not.toBeNull());
    expect(toggleOf(PDF)).not.toBeNull();
    expect(previewOf(PDF)).toBeNull();
  });

  test.each([
    ["list", false],
    ["gallery", true],
  ])("a non-uuid id is plain text in the %s and triggers no request", (_name, asImages) => {
    const requests = stubFetch(() => Response.json({}));
    const { container } = showList(["../x"], { asImages });
    expect(container.textContent).toContain("../x");
    expect(container.querySelector("a, button")).toBeNull();
    expect(requests).toEqual([]);
  });
});

describe("FileValueList as picture gallery", () => {
  async function openPicture(name: string): Promise<void> {
    showList([PNG, SECOND_PNG], { asImages: true });
    await screen.findByText("Beleg-Foto.png");
    await screen.findByText("Zweites-Foto.png");
    await click(screen.getByRole("button", { name: `View: ${name}` }));
  }

  test("each photo is a button that opens the lightbox on it, with its download", async () => {
    await openPicture("Zweites-Foto.png");
    const url = `/api/files/${SECOND_PNG}`;
    expect(screen.getByAltText("Zweites-Foto.png").getAttribute("src")).toBe(url);
    expect(screen.queryByAltText("Beleg-Foto.png")).toBeNull();
    // The page behind the open lightbox is hidden from the tree, so this is the link inside it.
    expect(screen.getByRole("link", { name: "Download" }).getAttribute("href")).toBe(url);
  });

  test("the lightbox pages through all photos of the field", async () => {
    await openPicture("Beleg-Foto.png");
    expect(screen.queryByAltText("Beleg-Foto.png")).not.toBeNull();
    await click(screen.getByLabelText(/next/i));
    expect(screen.queryByAltText("Zweites-Foto.png")).not.toBeNull();
  });

  test("the photo stands above its name and a download link", async () => {
    showList([PNG], { asImages: true });
    await screen.findByText("Beleg-Foto.png");
    expect(screen.queryByTestId(`files-${PNG}-image`)).not.toBeNull();
    const link = screen.getByRole("link", { name: "Download" });
    expect(link.getAttribute("download")).toBe("Beleg-Foto.png");
    expect(link.getAttribute("href")).toBe(`/api/files/${PNG}`);
  });
});

describe("renderer format file and image on read-only fields", () => {
  const asFile = { renderer: { format: "file" } };
  const withAction = (id: string) => ({
    ...asFile,
    actions: [{ kind: "navigate", id, label: "actions.go", screen: "expose" }],
  });

  function showRecord(fields: Record<string, object>, data: object) {
    const layout = {
      sections: [
        {
          title: "Unterlagen",
          fields: Object.entries(fields).map(([field, spec]) => ({ field, ...spec })),
        },
      ],
    };
    mountScreen(
      {
        id: "expose",
        type: "projectionDetail",
        query: "app:query:expose",
        singleton: true,
        layout,
      },
      { data: { id: "e1", ...data } },
    );
  }

  test("a file field lists the files instead of the raw ids", async () => {
    showRecord({ docs: asFile }, { docs: [PDF, PNG] });
    await screen.findByText("Rechnung-Oktober.pdf");
    expect(screen.queryByTestId(`field-value-docs-${PDF}-download`)).not.toBeNull();
    expect(screen.queryByText(PDF)).toBeNull();
  });

  test("format image shows the picture instead of the raw id", async () => {
    showRecord({ photo: { renderer: { format: "image" } } }, { photo: PNG });
    const picture = await screen.findByTestId(`field-value-photo-${PNG}-image`);
    expect(picture.outerHTML).toContain(PNG);
    expect(screen.queryByText(PNG)).toBeNull();
  });

  test("with actions the file sits in a primary box and its download is a button", async () => {
    showRecord(
      { docs: withAction("go"), otherDocs: asFile, emptyDocs: withAction("go-empty") },
      { docs: [PDF], otherDocs: [PNG], emptyDocs: [] },
    );
    const fileName = await screen.findByText("Rechnung-Oktober.pdf");
    await screen.findByText("Beleg-Foto.png");
    const classOf = (testId: string) => screen.getByTestId(testId).className;
    expect(classOf(`field-value-docs-${PDF}-download`)).toContain("border");
    expect(classOf(`field-value-otherDocs-${PNG}-download`)).toContain("underline");

    const box = fileName.closest(".rounded-lg");
    expect(box?.className).toContain("border-primary/40");
    expect(box?.className).toContain("bg-primary/5");
    expect(fileName.className).toContain("font-semibold");
    expect(screen.getByTestId("field-emptyDocs").querySelector(".rounded-lg")).toBeNull();
    expect(screen.getByTestId("field-value-emptyDocs").textContent).toBe("—");
  });

  test("a readOnly field of an entityEdit screen shows the stored record the same way", async () => {
    const docs = { field: "docs", renderer: { format: "file" as const }, readOnly: true };
    mountScreen(editScreen({ sections: [section("Files", docs)] }), {
      feature: { entities: { order: entityWith({ docs: { type: "text" } }) } },
      data: { id: "t1", docs: PNG },
      entityId: "t1",
    });
    await screen.findByText("Beleg-Foto.png");
    expect(screen.queryByTestId(`field-value-docs-${PNG}-download`)).not.toBeNull();
    expect(screen.queryByText(PNG)).toBeNull();
  });
});

test("a related photo grid has one tile per row, an action only on rows it fits", async () => {
  const triggered: string[] = [];
  const remove = {
    id: "remove",
    label: "Remove",
    onTrigger: (row: { readonly id: string }) => {
      triggered.push(row.id);
    },
    isVisible: (row: { readonly id: string }) => row.id === "a",
  };
  render(
    <RelatedPhotoGrid
      rows={[
        { id: "a", photo: PNG, label: "Front" },
        { id: "b", photo: SECOND_PNG, label: "Back" },
      ]}
      photoGrid={{ imageField: "photo", captionField: "label" }}
      rowActions={[remove]}
      onActionError={() => {}}
      testId="grid"
    />,
  );
  expect(screen.getAllByText(/^(Front|Back)$/)).toHaveLength(2);
  await click(screen.getByRole("button", { name: "Remove" }));
  expect(triggered).toEqual(["a"]);
});
