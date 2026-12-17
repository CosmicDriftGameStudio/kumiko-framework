import { afterEach, describe, expect, mock, test } from "bun:test";
import userEvent from "@testing-library/user-event";
import { type EditFieldViewModel, EMPTY_VALUE_PLACEHOLDER } from "../../headless/index.ts";
import { cleanup, render, screen, waitFor, within } from "../../web/__tests__/test-utils.tsx";

await import("../test-setup/react-native-web-alias.ts");
const { NativeFileServerContext } = await import("../file-server.ts");
const { SystemControlsContext } = await import("../system-controls.ts");
const { FieldGroup } = await import("../projection-detail-parts.tsx");
const { CardFieldRows } = await import("../detail-section-card.tsx");

afterEach(cleanup);

const FILE_ID = "01a25b6c-2659-7022-81ed-c7386f8f4e8f";

function fieldOf(patch: Partial<EditFieldViewModel> & Pick<EditFieldViewModel, "field">) {
  return { label: patch.field, type: "text", visible: true, value: FILE_ID, ...patch } as never;
}

const openFile = mock(async (_file: unknown) => {});
const server = {
  upload: async () => "unused",
  fileUrl: (fileId: string, variant?: string) =>
    `https://srv.test/api/files/${fileId}${variant === undefined ? "" : `/variant/${variant}`}`,
  headers: () => ({ Authorization: "Bearer secret" }),
  serverUrl: () => undefined,
  fileMeta: async () => ({ fileName: "Ursprung.pdf", mimeType: "application/pdf" }),
};

function renderGroup(field: ReturnType<typeof fieldOf>): void {
  render(
    <SystemControlsContext value={{ openFile }}>
      <NativeFileServerContext value={server}>
        <FieldGroup
          title={undefined}
          fields={[field]}
          featureName="demo"
          locale="de-DE"
          translate={(key) => key}
        />
      </NativeFileServerContext>
    </SystemControlsContext>,
  );
}

describe("a file field on a detail page", () => {
  test("shows the file name, not the id, and opens the file on tap (format file)", async () => {
    openFile.mockClear();
    renderGroup(
      fieldOf({ field: "source", label: "Ursprungsdokument", renderer: { format: "file" } }),
    );
    const entry = screen.getByTestId("projection-detail-field-source");
    expect((await within(entry).findByText("Ursprung.pdf")).textContent).toBe("Ursprung.pdf");
    expect(screen.queryByText(FILE_ID)).toBeNull();
    await userEvent.click(within(entry).getByText("Ursprung.pdf"));
    expect(openFile).toHaveBeenCalledTimes(1);
  });

  test("the native branch of a renderer draws the file the same way", async () => {
    renderGroup(
      fieldOf({
        field: "source",
        label: "Ursprungsdokument",
        renderer: { react: { __component: "FileCell" }, native: { format: "file" } },
      }),
    );
    await screen.findByText("Ursprung.pdf");
    expect(screen.queryByText(FILE_ID)).toBeNull();
  });

  test("an empty file field shows the placeholder", () => {
    renderGroup(fieldOf({ field: "source", value: null, renderer: { format: "file" } }));
    expect(screen.getByTestId("projection-detail-field-source").textContent).toContain(
      EMPTY_VALUE_PLACEHOLDER,
    );
  });
});

describe("an image field on a detail page", () => {
  test("shows a preview that opens the picture on tap (format image)", async () => {
    openFile.mockClear();
    renderGroup(
      fieldOf({ field: "photo", label: "Foto", renderer: { format: "image", variant: "card" } }),
    );
    const preview = screen.getByTestId(`projection-detail-field-photo-image-${FILE_ID}`);
    const image = preview.querySelector("img");
    expect(image?.getAttribute("src")).toBe(`https://srv.test/api/files/${FILE_ID}/variant/card`);
    await waitFor(() => expect(preview.getAttribute("aria-label")).toContain("Ursprung.pdf"));
    await userEvent.click(preview);
    expect(openFile).toHaveBeenCalledTimes(1);
  });

  test("the native branch of a renderer shows the preview too, also in a card", () => {
    render(
      <SystemControlsContext value={{ openFile }}>
        <NativeFileServerContext value={server}>
          <CardFieldRows
            featureName="demo"
            fields={[
              fieldOf({
                field: "photo",
                label: "Foto",
                renderer: { react: {}, native: { format: "image" } },
              }),
            ]}
            locale="de-DE"
            translate={(key) => key}
          />
        </NativeFileServerContext>
      </SystemControlsContext>,
    );
    const preview = screen.getByTestId(`projection-detail-field-photo-image-${FILE_ID}`);
    expect(preview.querySelector("img")?.getAttribute("src")).toBe(
      `https://srv.test/api/files/${FILE_ID}`,
    );
    expect(screen.queryByText(FILE_ID)).toBeNull();
  });
});

describe("several images in one field", () => {
  const SECOND_ID = "02b36c7d-3760-7133-92fe-d8497a905f90";
  const namedServer = {
    ...server,
    fileMeta: async (fileId: string) => ({
      fileName: fileId === FILE_ID ? "vorne.jpg" : "hinten.jpg",
      mimeType: "image/jpeg",
    }),
  };

  function renderPhotos(value: readonly string[]): void {
    render(
      <SystemControlsContext value={{ openFile }}>
        <NativeFileServerContext value={namedServer}>
          <FieldGroup
            featureName="demo"
            title={undefined}
            fields={[
              fieldOf({ field: "photo", label: "Fotos", value, renderer: { format: "image" } }),
            ]}
            locale="de-DE"
            translate={(key) => key}
          />
        </NativeFileServerContext>
      </SystemControlsContext>,
    );
  }

  test("a tap hands over all images in order, the tapped one included", async () => {
    openFile.mockClear();
    renderPhotos([FILE_ID, SECOND_ID]);
    const first = screen.getByTestId(`projection-detail-field-photo-image-${FILE_ID}`);
    const second = screen.getByTestId(`projection-detail-field-photo-image-${SECOND_ID}`);
    await waitFor(() => expect(first.getAttribute("aria-label")).toContain("vorne.jpg"));
    await waitFor(() => expect(second.getAttribute("aria-label")).toContain("hinten.jpg"));
    await userEvent.click(second);
    const sibling = (fileId: string, name: string) => ({
      url: `https://srv.test/api/files/${fileId}`,
      headers: { Authorization: "Bearer secret" },
      name,
      mimeType: "image/jpeg",
    });
    expect(openFile).toHaveBeenCalledWith(sibling(SECOND_ID, "hinten.jpg"), {
      siblings: [sibling(FILE_ID, "vorne.jpg"), sibling(SECOND_ID, "hinten.jpg")],
    });
  });

  test("a single image is opened without siblings", async () => {
    openFile.mockClear();
    renderPhotos([FILE_ID]);
    const preview = screen.getByTestId(`projection-detail-field-photo-image-${FILE_ID}`);
    await waitFor(() => expect(preview.getAttribute("aria-label")).toContain("vorne.jpg"));
    await userEvent.click(preview);
    expect(openFile.mock.calls[0]).toHaveLength(1);
  });
});

describe("a text field whose web cell is a React component", () => {
  test("shows the text of the renderer's native branch, not the stored key", () => {
    const status = fieldOf({
      field: "status",
      value: "signed",
      renderer: {
        react: { __component: "StatusCell" },
        native: { format: "enumOption", keyPrefix: "protocol.status." },
      },
    });
    render(
      <FieldGroup
        featureName="demo"
        title={undefined}
        fields={[status]}
        locale="de-DE"
        translate={(key) => (key === "protocol.status.signed" ? "Unterschrieben" : key)}
      />,
    );
    const entry = screen.getByTestId("projection-detail-field-status");
    expect(entry.textContent).toContain("Unterschrieben");
  });
});

describe("a yes/no field on a projection detail page", () => {
  test("a boolean in a field typed text reads Ja or Nein, never false", () => {
    const words: Record<string, string> = {
      "kumiko.boolean.yes": "Ja",
      "kumiko.boolean.no": "Nein",
    };
    for (const [value, text] of [
      [false, "Nein"],
      [true, "Ja"],
    ] as const) {
      render(
        <FieldGroup
          featureName="demo"
          title={undefined}
          fields={[fieldOf({ field: "excluded", label: "Excluded", value })]}
          locale="de-DE"
          translate={(key) => words[key] ?? key}
        />,
      );
      expect(screen.getByTestId("projection-detail-field-excluded").textContent).toContain(text);
      cleanup();
    }
  });
});
