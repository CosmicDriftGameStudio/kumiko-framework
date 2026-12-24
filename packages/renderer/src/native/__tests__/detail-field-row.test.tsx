import { beforeEach, describe, expect, mock, test } from "bun:test";
import userEvent from "@testing-library/user-event";
import { type EditFieldViewModel, EMPTY_VALUE_PLACEHOLDER } from "../../headless/index.ts";
import { screen, waitFor, within } from "../../web/__tests__/test-utils.tsx";
import type { NativeFileServer } from "../file-server.ts";
import type { NativeTheme } from "../palette.ts";
import { onPlatform, renderNative } from "./native-test-utils.tsx";

const { COLORS } = await import("../palette.ts");
const { NativeFileServerContext } = await import("../file-server.ts");
const { FieldGroup, MetricsGroup, SectionRows } = await import("../projection-detail-parts.tsx");
const { CardFieldRows } = await import("../detail-section-card.tsx");

const FRONT = "01a25b6c-2659-7022-81ed-c7386f8f4e8f";
const BACK = "02b36c7d-3760-7133-92fe-d8497a905f90";
const fileNames: Record<string, string> = { [FRONT]: "vorne.jpg", [BACK]: "hinten.jpg" };

const server: NativeFileServer = {
  upload: async () => "unused",
  fileUrl: (fileId, variant) =>
    `https://srv.test/api/files/${fileId}${variant === undefined ? "" : `/variant/${variant}`}`,
  headers: () => ({ Authorization: "Bearer secret" }),
  serverUrl: () => undefined,
  fileMeta: async (fileId) => ({ fileName: fileNames[fileId] ?? "", mimeType: "image/jpeg" }),
};
const openFile = mock(async (_file: unknown) => {});
beforeEach(() => openFile.mockClear());

const words: Record<string, string> = {
  "protocol.status.signed": "Unterschrieben",
  "kumiko.boolean.yes": "Ja",
  "kumiko.boolean.no": "Nein",
};

function renderField(
  patch: Partial<EditFieldViewModel> & Pick<EditFieldViewModel, "value">,
  Rows: typeof FieldGroup | typeof CardFieldRows = FieldGroup,
): HTMLElement {
  const base = { field: "it", label: "It", type: "text", visible: true };
  renderNative(
    <NativeFileServerContext value={server}>
      <Rows
        title={undefined}
        fields={[{ ...base, readOnly: true, required: false, ...patch }]}
        featureName="demo"
        locale="de-DE"
        translate={(key) => words[key] ?? key}
      />
    </NativeFileServerContext>,
    { controls: { openFile } },
  );
  return screen.getByTestId("projection-detail-field-it");
}
const imageOf = (fileId: string) =>
  screen.getByTestId(`projection-detail-field-it-image-${fileId}`);
const isNamed = (image: HTMLElement, name: string) =>
  waitFor(() => expect(image.getAttribute("aria-label")).toContain(name));

describe("a file field on a detail page", () => {
  test.each<[string, NonNullable<EditFieldViewModel["renderer"]>]>([
    ["format file", { format: "file" }],
    ["a native branch", { react: { __component: "FileCell" }, native: { format: "file" } }],
  ])("%s shows the file name, not the id, and opens the file on tap", async (_name, renderer) => {
    const entry = renderField({ value: FRONT, renderer });
    await userEvent.click(await within(entry).findByText("vorne.jpg"));
    expect(screen.queryByText(FRONT)).toBeNull();
    expect(openFile).toHaveBeenCalledTimes(1);
  });

  test("an empty file field shows the placeholder", () => {
    const entry = renderField({ value: null, renderer: { format: "file" } });
    expect(entry.textContent).toContain(EMPTY_VALUE_PLACEHOLDER);
  });
});

describe("an image field on a detail page", () => {
  test("shows a preview that opens the picture on tap, without siblings", async () => {
    renderField({ value: FRONT, renderer: { format: "image", variant: "card" } });
    const preview = imageOf(FRONT);
    const source = preview.querySelector("img")?.getAttribute("src");
    expect(source).toBe(`https://srv.test/api/files/${FRONT}/variant/card`);
    await isNamed(preview, "vorne.jpg");
    await userEvent.click(preview);
    expect(openFile).toHaveBeenCalledTimes(1);
    expect(openFile.mock.calls[0]).toHaveLength(1);
  });

  test("the native branch of a renderer shows the preview too, also in a card", () => {
    renderField(
      { value: FRONT, renderer: { react: {}, native: { format: "image" } } },
      CardFieldRows,
    );
    const source = imageOf(FRONT).querySelector("img")?.getAttribute("src");
    expect(source).toBe(`https://srv.test/api/files/${FRONT}`);
    expect(screen.queryByText(FRONT)).toBeNull();
  });

  test("of several images a tap hands over all in order, the tapped one included", async () => {
    renderField({ value: [FRONT, BACK], renderer: { format: "image" } });
    await isNamed(imageOf(FRONT), "vorne.jpg");
    await isNamed(imageOf(BACK), "hinten.jpg");
    await userEvent.click(imageOf(BACK));
    const file = (fileId: string) => ({
      url: `https://srv.test/api/files/${fileId}`,
      headers: { Authorization: "Bearer secret" },
      name: fileNames[fileId],
      mimeType: "image/jpeg",
    });
    expect(openFile).toHaveBeenCalledWith(file(BACK), { siblings: [file(FRONT), file(BACK)] });
  });
});

const nativeStatus = { format: "enumOption", keyPrefix: "protocol.status." } as const;
test.each<[string, Pick<EditFieldViewModel, "value" | "renderer">, string]>([
  [
    "a stored key with a React web cell reads as its native branch says",
    { value: "signed", renderer: { react: { __component: "StatusCell" }, native: nativeStatus } },
    "Unterschrieben",
  ],
  ["a false in a field typed text reads Nein", { value: false }, "Nein"],
  ["a true in a field typed text reads Ja", { value: true }, "Ja"],
])("%s", (_name, field, text) => {
  expect(renderField(field).textContent).toContain(text);
});

describe("section rows and figures", () => {
  const onPress = (): void => {};
  function renderRows(theme: NativeTheme = COLORS): void {
    renderNative(
      <>
        <SectionRows
          rows={[
            { key: "expose", title: "Exposés", count: 0, onPress },
            { key: "tenants", title: "Mieter", count: 3, onPress },
          ]}
        />
        <MetricsGroup
          metrics={[
            { field: "vacantSince", label: "Leer seit" },
            { field: "rent", label: "Kaltmiete" },
          ]}
          record={{ vacantSince: "—", rent: "850 €" }}
          translate={(key) => key}
          locale="de"
        />
      </>,
      { theme },
    );
  }
  const rowText = (key: string) =>
    screen.getByTestId(`projection-detail-section-${key}`).textContent;
  const keepsZeroAndDash = () => {
    expect(rowText("expose")).toContain("0");
    screen.getByTestId("projection-detail-metric-vacantSince");
  };

  describe("on the iPhone", () => {
    onPlatform("ios");

    test("a tab at 0 keeps its row without a number, a figure that is only a dash is gone", () => {
      renderRows();
      expect(rowText("expose")).not.toContain("0");
      expect(rowText("tenants")).toContain("3");
      expect(screen.queryByTestId("projection-detail-metric-vacantSince")).toBeNull();
      screen.getByTestId("projection-detail-metric-rent");
    });

    test("the brand look keeps the 0 and the dash", () => {
      renderRows({ ...COLORS, brandLook: true });
      keepsZeroAndDash();
    });
  });

  describe("on Android", () => {
    onPlatform("android");

    test("the 0 and the dash stay", () => {
      renderRows();
      keepsZeroAndDash();
    });
  });
});
