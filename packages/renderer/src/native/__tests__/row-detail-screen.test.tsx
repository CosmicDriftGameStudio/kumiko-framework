import { describe, expect, mock, test } from "bun:test";
import userEvent from "@testing-library/user-event";
import type { ComponentProps } from "react";
import { screen, waitFor } from "../../web/__tests__/test-utils.tsx";
import type { NativeFileServer } from "../file-server.ts";
import type { NativeSystemControls } from "../system-controls.ts";
import { renderNative } from "./native-test-utils.tsx";

const { NativeFileServerContext } = await import("../file-server.ts");
const { RowDetailScreen, rowDetailTitleOptions } = await import("../row-detail-screen.tsx");
const { createRowDetailStore } = await import("../row-detail-store.ts");
const { COLORS } = await import("../palette.ts");
const { RowDetailView } = await import("../row-detail.tsx");
const { createGapCollector } = await import("../gaps.ts");
const { GapCollectorProvider } = await import("../placeholders.tsx");

type Detail = Parameters<ReturnType<typeof createRowDetailStore>["put"]>[0];
type Setup = {
  readonly controls?: NativeSystemControls;
  readonly server?: NativeFileServer;
  readonly setOptions?: (options: Record<string, unknown>) => void;
};

function renderScreen(detail: Detail, { controls, server, setOptions = () => {} }: Setup = {}) {
  const rowDetails = createRowDetailStore();
  const props = {
    route: { key: "r", name: "rowDetail", params: { detailKey: rowDetails.put(detail) } },
    navigation: { setOptions, isFocused: () => true, goBack: () => {} },
    rowDetails,
  } as unknown as ComponentProps<typeof RowDetailScreen>;
  renderNative(
    <NativeFileServerContext value={server}>
      <RowDetailScreen {...props} />
    </NativeFileServerContext>,
    { controls },
  );
}

const actionDetail = (...actions: Detail["actions"]): Detail => ({
  title: "Public API",
  row: { id: "m1", values: {} },
  entries: [],
  actions,
});

const FILE_ID = "file-uuid-1";
function renderFile(fileName: string, mimeType: string, controls: NativeSystemControls): void {
  const entry = { field: "file", label: "Datei", value: "-", tone: undefined, fileIds: [FILE_ID] };
  const server: NativeFileServer = {
    upload: async () => "unused",
    fileUrl: (fileId) => `https://srv.test/api/files/${fileId}`,
    headers: () => ({ Authorization: "Bearer secret" }),
    serverUrl: () => undefined,
    fileMeta: async () => ({ fileName, mimeType }),
  };
  renderScreen({ ...actionDetail(), entries: [entry] }, { controls, server });
}

const colorOf = (text: string): string =>
  (getComputedStyle(screen.getByText(text)).color.match(/\d+/g) ?? []).slice(0, 3).join(",");
const hexToRgb = (hex: string): string =>
  [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16)).join(",");

describe("a file on a row's detail page", () => {
  test("shows its name instead of the id and a spinner until the viewer call settles", async () => {
    let finishOpening = (): void => {};
    const openFile = mock(
      (_file: unknown) =>
        new Promise<void>((resolve) => {
          finishOpening = resolve;
        }),
    );
    renderFile("Plan.pdf", "application/pdf", { openFile });
    const button = await screen.findByRole("button", { name: /Plan\.pdf/ });
    const spinner = () => button.querySelector('[role="progressbar"]');
    expect(screen.getByText("Plan.pdf").textContent).toBe("Plan.pdf");
    expect(screen.queryByText(FILE_ID)).toBeNull();
    expect(spinner()).toBeNull();

    await userEvent.click(button);
    await userEvent.click(button);
    expect(openFile).toHaveBeenCalledTimes(1);
    const file = { url: `https://srv.test/api/files/${FILE_ID}`, name: "Plan.pdf" };
    expect(openFile.mock.calls[0]?.[0]).toMatchObject(file);
    expect(spinner()).not.toBeNull();

    finishOpening();
    await waitFor(() => expect(spinner()).toBeNull());
    await userEvent.click(button);
    expect(openFile).toHaveBeenCalledTimes(2);
  });

  test("audio has no chevron, a dash until its length is known and a one-line name", async () => {
    const player: ReturnType<NonNullable<NativeSystemControls["createAudioPlayer"]>> = {
      play: () => {},
      pause: () => {},
      release: () => {},
      seekTo: () => {},
      subscribe: (next) => {
        next({ playing: false, durationSeconds: undefined });
        return () => {};
      },
    };
    const controls = { createAudioPlayer: () => player, openFile: async () => {} };
    renderFile("Sprachnotiz-mit-langem-Namen.m4a", "audio/mp4", controls);
    const name = await screen.findByText("Sprachnotiz-mit-langem-Namen.m4a");
    expect(screen.queryByText("›")).toBeNull();
    expect(screen.getByTestId(`row-detail-file-file-${FILE_ID}-duration`).textContent).toBe("–");
    expect(getComputedStyle(name).whiteSpace).toBe("nowrap");
  });
});

describe("the actions of a row's detail page", () => {
  const onTrigger = (): void => {};

  test("a type-to-confirm action is offered and the page reports no gap", () => {
    const gaps = createGapCollector();
    const typeToConfirm = () => "löschen";
    const wipe = {
      id: "wipe",
      label: "Löschen",
      style: "danger",
      typeToConfirm,
      onTrigger,
    } as const;
    renderNative(
      <GapCollectorProvider collector={gaps}>
        <RowDetailView detail={actionDetail(wipe)} onActionDone={() => {}} />
      </GapCollectorProvider>,
    );
    screen.getByTestId("row-detail-action-wipe");
    expect(gaps.names()).toEqual([]);
  });

  test("the edit action reaches the navigation bar as a right item and is no row", () => {
    const setOptions = mock((_options: Record<string, unknown>) => {});
    const edit = { id: "edit", label: "Bearbeiten", icon: "pencil", onTrigger } as const;
    renderScreen(actionDetail(edit), { setOptions });
    expect(screen.queryByTestId("row-detail-action-edit")).toBeNull();
    const items = setOptions.mock.calls
      .map(([options]) => options["unstable_headerRightItems"])
      .filter((factory) => typeof factory === "function");
    expect(items.at(-1)?.()).toMatchObject([{ label: "Edit" }]);
  });

  test("a plain action is set in the theme accent, a destructive one stays red", () => {
    renderScreen(
      actionDetail(
        { id: "start", label: "Starten", onTrigger },
        { id: "cancel", label: "Absagen", style: "danger", onTrigger },
      ),
    );
    expect(colorOf("Starten")).toBe(hexToRgb(COLORS.primary));
    expect(colorOf("Absagen")).toBe(hexToRgb(COLORS.destructive));
  });
});

describe("the title of a row's detail page", () => {
  test("is large from the first frame and stays plain while the row is unknown", () => {
    expect(rowDetailTitleOptions("API", undefined)).toMatchObject({
      title: "API",
      headerLargeTitleEnabled: true,
    });
    expect(rowDetailTitleOptions(undefined, undefined)).toEqual({ title: "" });
  });
});
