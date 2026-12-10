import { afterEach, describe, expect, mock, test } from "bun:test";
import userEvent from "@testing-library/user-event";
import type { ComponentProps } from "react";
import { cleanup, render, screen, waitFor } from "../../web/__tests__/test-utils.tsx";

await import("../test-setup/react-native-web-alias.ts");
const { NativeFileServerContext } = await import("../file-server.ts");
const { SystemControlsContext } = await import("../system-controls.ts");
const { RowDetailScreen } = await import("../row-detail-screen.tsx");
const { createRowDetailStore } = await import("../row-detail-store.ts");
const { COLORS } = await import("../palette.ts");

const { RowDetailView } = await import("../row-detail.tsx");
const { createGapCollector } = await import("../gaps.ts");
const { GapCollectorProvider } = await import("../placeholders.tsx");

afterEach(cleanup);

describe("the file entry of a row's detail page", () => {
  test("shows the file name instead of the id and opens the file on tap", async () => {
    const openFile = mock(async (_file: unknown) => {});
    const server = {
      upload: async () => "unused",
      fileUrl: (fileId: string) => `https://srv.test/api/files/${fileId}`,
      headers: () => ({ Authorization: "Bearer secret" }),
      serverUrl: () => undefined,
      fileMeta: async () => ({ fileName: "Grundriss.pdf", mimeType: "application/pdf" }),
    };
    const rowDetails = createRowDetailStore();
    const detailKey = rowDetails.put({
      title: "Grundriss",
      row: { id: "d1", values: {} },
      entries: [
        { field: "file", label: "Datei", value: "-", tone: undefined, fileIds: ["file-uuid-1"] },
      ],
      actions: [],
    });
    const navigation = { setOptions: () => {}, isFocused: () => true, goBack: () => {} };
    render(
      <SystemControlsContext value={{ openFile }}>
        <NativeFileServerContext value={server}>
          <RowDetailScreen
            {...({
              route: { key: "r", name: "rowDetail", params: { detailKey } },
              navigation,
              rowDetails,
            } as unknown as ComponentProps<typeof RowDetailScreen>)}
          />
        </NativeFileServerContext>
      </SystemControlsContext>,
    );
    expect((await screen.findByText("Grundriss.pdf")).textContent).toBe("Grundriss.pdf");
    expect(screen.queryByText("file-uuid-1")).toBeNull();
    await userEvent.click(screen.getByText("Grundriss.pdf"));
    expect(openFile).toHaveBeenCalledTimes(1);
    expect(openFile.mock.calls[0]?.[0]).toMatchObject({
      url: "https://srv.test/api/files/file-uuid-1",
      name: "Grundriss.pdf",
    });
  });
});

describe("a row's detail page with a type-to-confirm action", () => {
  test("the action is not offered and the screen reports the gap", () => {
    const gaps = createGapCollector();
    render(
      <GapCollectorProvider collector={gaps}>
        <RowDetailView
          detail={{
            title: "Public API",
            row: { id: "m1", values: {} },
            entries: [],
            actions: [
              {
                id: "wipe",
                label: "Löschen",
                style: "danger",
                typeToConfirm: () => "löschen",
                onTrigger: () => {},
              },
            ],
          }}
          onActionDone={() => {}}
        />
      </GapCollectorProvider>,
    );
    expect(screen.queryByTestId("row-detail-action-wipe")).toBeNull();
    expect(gaps.names()).toEqual(["RowAction typeToConfirm"]);
  });
});

describe("the stack route of a row's detail page", () => {
  test("the edit action reaches the navigation bar as a right item and is no row", () => {
    const onEdit = mock(() => {});
    const rowDetails = createRowDetailStore();
    const detailKey = rowDetails.put({
      title: "Public API",
      row: { id: "m1", values: {} },
      entries: [],
      actions: [{ id: "edit", label: "Bearbeiten", icon: "pencil", onTrigger: onEdit }],
    });
    const setOptions = mock((_options: Record<string, unknown>) => {});
    const navigation = { setOptions, isFocused: () => true, goBack: () => {} };
    render(
      <RowDetailScreen
        {...({
          route: { key: "r", name: "rowDetail", params: { detailKey } },
          navigation,
          rowDetails,
        } as unknown as ComponentProps<typeof RowDetailScreen>)}
      />,
    );
    expect(screen.queryByTestId("row-detail-action-edit")).toBeNull();
    const items = setOptions.mock.calls
      .map(([options]) => options["unstable_headerRightItems"])
      .filter((factory) => typeof factory === "function");
    const shown = (items.at(-1) as () => { label: string }[])();
    expect(shown.map((item) => item.label)).toEqual(["Edit"]);
  });
});

describe("opening a file from the detail page", () => {
  test("shows a spinner instead of the chevron and ignores taps until the viewer call settles", async () => {
    let finishOpening: () => void = () => {};
    const openFile = mock(
      (_file: unknown) =>
        new Promise<void>((resolve) => {
          finishOpening = resolve;
        }),
    );
    const server = {
      upload: async () => "unused",
      fileUrl: (fileId: string) => `https://srv.test/api/files/${fileId}`,
      headers: () => ({}),
      serverUrl: () => undefined,
      fileMeta: async () => ({ fileName: "Plan.pdf", mimeType: "application/pdf" }),
    };
    const rowDetails = createRowDetailStore();
    const detailKey = rowDetails.put({
      title: "Plan",
      row: { id: "d2", values: {} },
      entries: [
        { field: "file", label: "Datei", value: "-", tone: undefined, fileIds: ["file-uuid-2"] },
      ],
      actions: [],
    });
    const navigation = { setOptions: () => {}, isFocused: () => true, goBack: () => {} };
    render(
      <SystemControlsContext value={{ openFile }}>
        <NativeFileServerContext value={server}>
          <RowDetailScreen
            {...({
              route: { key: "r", name: "rowDetail", params: { detailKey } },
              navigation,
              rowDetails,
            } as unknown as ComponentProps<typeof RowDetailScreen>)}
          />
        </NativeFileServerContext>
      </SystemControlsContext>,
    );
    const button = await screen.findByRole("button", { name: /Plan\.pdf/ });
    expect(button.querySelector('[role="progressbar"]')).toBeNull();

    await userEvent.click(button);
    await userEvent.click(button);
    expect(openFile).toHaveBeenCalledTimes(1);
    expect(button.querySelector('[role="progressbar"]')).not.toBeNull();

    finishOpening();
    await waitFor(() => expect(button.querySelector('[role="progressbar"]')).toBeNull());
    await userEvent.click(button);
    expect(openFile).toHaveBeenCalledTimes(2);
  });
});

function detailScreenProps(rowDetails: ReturnType<typeof createRowDetailStore>, detailKey: string) {
  const navigation = { setOptions: () => {}, isFocused: () => true, goBack: () => {} };
  return {
    route: { key: "r", name: "rowDetail", params: { detailKey } },
    navigation,
    rowDetails,
  } as unknown as ComponentProps<typeof RowDetailScreen>;
}

function colorOf(element: HTMLElement): string {
  return (getComputedStyle(element).color.match(/\d+/g) ?? []).slice(0, 3).join(",");
}

function hexToRgb(hex: string): string {
  return [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16)).join(",");
}

describe("the action rows of a row's detail page", () => {
  test("a plain action is set in the theme accent, a destructive one stays red", () => {
    const rowDetails = createRowDetailStore();
    const detailKey = rowDetails.put({
      title: "Wartung",
      row: { id: "m1", values: {} },
      entries: [],
      actions: [
        { id: "start", label: "Starten", onTrigger: () => {} },
        { id: "cancel", label: "Absagen", style: "danger", onTrigger: () => {} },
      ],
    });
    render(<RowDetailScreen {...detailScreenProps(rowDetails, detailKey)} />);
    expect(colorOf(screen.getByText("Starten"))).toBe(hexToRgb(COLORS.primary));
    expect(colorOf(screen.getByText("Absagen"))).toBe(hexToRgb(COLORS.destructive));
  });
});

describe("an audio file on the detail page", () => {
  test("has no chevron, shows a dash until the length is known and keeps its name on one line", async () => {
    const server = {
      upload: async () => "unused",
      fileUrl: (fileId: string) => `https://srv.test/api/files/${fileId}`,
      headers: () => ({}),
      serverUrl: () => undefined,
      fileMeta: async () => ({
        fileName: "Sprachnotiz-mit-langem-Namen.m4a",
        mimeType: "audio/mp4",
      }),
    };
    const player = {
      play: () => {},
      pause: () => {},
      release: () => {},
      subscribe: (
        next: (state: { playing: boolean; durationSeconds: number | undefined }) => void,
      ) => {
        next({ playing: false, durationSeconds: undefined });
        return () => {};
      },
    };
    const rowDetails = createRowDetailStore();
    const detailKey = rowDetails.put({
      title: "Notiz",
      row: { id: "a1", values: {} },
      entries: [
        { field: "file", label: "Audio", value: "-", tone: undefined, fileIds: ["audio-1"] },
      ],
      actions: [],
    });
    render(
      <SystemControlsContext value={{ createAudioPlayer: () => player, openFile: async () => {} }}>
        <NativeFileServerContext value={server}>
          <RowDetailScreen {...detailScreenProps(rowDetails, detailKey)} />
        </NativeFileServerContext>
      </SystemControlsContext>,
    );
    const name = await screen.findByText("Sprachnotiz-mit-langem-Namen.m4a");
    expect(screen.queryByText("›")).toBeNull();
    expect(screen.getByTestId("row-detail-file-file-audio-1-duration").textContent).toBe("–");
    expect(getComputedStyle(name).whiteSpace).toBe("nowrap");
  });
});
