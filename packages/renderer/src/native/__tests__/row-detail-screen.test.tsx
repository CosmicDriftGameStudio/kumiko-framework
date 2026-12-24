import { afterEach, describe, expect, mock, test } from "bun:test";
import userEvent from "@testing-library/user-event";
import type { ComponentProps } from "react";
import { cleanup, render, screen, waitFor } from "../../web/__tests__/test-utils.tsx";

await import("../test-setup/react-native-web-alias.ts");
const { NativeFileServerContext } = await import("../file-server.ts");
const { SystemControlsContext } = await import("../system-controls.ts");
const { RowDetailScreen, rowDetailTitleOptions } = await import("../row-detail-screen.tsx");
const { createRowDetailStore } = await import("../row-detail-store.ts");
const { COLORS } = await import("../palette.ts");

const { RowDetailView } = await import("../row-detail.tsx");
const { createGapCollector } = await import("../gaps.ts");
const { GapCollectorProvider } = await import("../placeholders.tsx");

afterEach(cleanup);

type Detail = Parameters<ReturnType<typeof createRowDetailStore>["put"]>[0];
type FileServer = ComponentProps<typeof NativeFileServerContext>["value"];
type Controls = ComponentProps<typeof SystemControlsContext>["value"];

function renderScreen(
  detail: Detail,
  {
    controls,
    server,
    setOptions = () => {},
  }: {
    controls?: Controls;
    server?: FileServer;
    setOptions?: (options: Record<string, unknown>) => void;
  } = {},
): void {
  const rowDetails = createRowDetailStore();
  const detailKey = rowDetails.put(detail);
  const navigation = { setOptions, isFocused: () => true, goBack: () => {} };
  const props = {
    route: { key: "r", name: "rowDetail", params: { detailKey } },
    navigation,
    rowDetails,
  } as unknown as ComponentProps<typeof RowDetailScreen>;
  let tree = <RowDetailScreen {...props} />;
  if (server) tree = <NativeFileServerContext value={server}>{tree}</NativeFileServerContext>;
  if (controls) tree = <SystemControlsContext value={controls}>{tree}</SystemControlsContext>;
  render(tree);
}

function fileServer(fileName: string, mimeType: string, headers: Record<string, string> = {}) {
  return {
    upload: async () => "unused",
    fileUrl: (fileId: string) => `https://srv.test/api/files/${fileId}`,
    headers: () => headers,
    serverUrl: () => undefined,
    fileMeta: async () => ({ fileName, mimeType }),
  };
}

function fileDetail(title: string, fileId: string, label = "Datei"): Detail {
  return {
    title,
    row: { id: "d1", values: {} },
    entries: [{ field: "file", label, value: "-", tone: undefined, fileIds: [fileId] }],
    actions: [],
  };
}

function actionDetail(title: string, actions: Detail["actions"]): Detail {
  return { title, row: { id: "m1", values: {} }, entries: [], actions };
}

function colorOf(element: HTMLElement): string {
  return (getComputedStyle(element).color.match(/\d+/g) ?? []).slice(0, 3).join(",");
}

function hexToRgb(hex: string): string {
  return [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16)).join(",");
}

describe("the file entry of a row's detail page", () => {
  test("shows the file name instead of the id and opens the file on tap", async () => {
    const openFile = mock(async (_file: unknown) => {});
    const headers = { Authorization: "Bearer secret" };
    renderScreen(fileDetail("Grundriss", "file-uuid-1"), {
      controls: { openFile },
      server: fileServer("Grundriss.pdf", "application/pdf", headers),
    });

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
  test("the action is offered and the screen reports no gap", () => {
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
    screen.getByTestId("row-detail-action-wipe");
    expect(gaps.names()).toEqual([]);
  });
});

describe("the stack route of a row's detail page", () => {
  test("the edit action reaches the navigation bar as a right item and is no row", () => {
    const setOptions = mock((_options: Record<string, unknown>) => {});
    renderScreen(
      actionDetail("Public API", [
        { id: "edit", label: "Bearbeiten", icon: "pencil", onTrigger: () => {} },
      ]),
      { setOptions },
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
    renderScreen(fileDetail("Plan", "file-uuid-2"), {
      controls: { openFile },
      server: fileServer("Plan.pdf", "application/pdf"),
    });
    const button = await screen.findByRole("button", { name: /Plan\.pdf/ });
    const spinner = () => button.querySelector('[role="progressbar"]');
    expect(spinner()).toBeNull();

    await userEvent.click(button);
    await userEvent.click(button);
    expect(openFile).toHaveBeenCalledTimes(1);
    expect(spinner()).not.toBeNull();

    finishOpening();
    await waitFor(() => expect(spinner()).toBeNull());
    await userEvent.click(button);
    expect(openFile).toHaveBeenCalledTimes(2);
  });
});

describe("the action rows of a row's detail page", () => {
  test("a plain action is set in the theme accent, a destructive one stays red", () => {
    renderScreen(
      actionDetail("Wartung", [
        { id: "start", label: "Starten", onTrigger: () => {} },
        { id: "cancel", label: "Absagen", style: "danger", onTrigger: () => {} },
      ]),
    );
    expect(colorOf(screen.getByText("Starten"))).toBe(hexToRgb(COLORS.primary));
    expect(colorOf(screen.getByText("Absagen"))).toBe(hexToRgb(COLORS.destructive));
  });
});

describe("an audio file on the detail page", () => {
  test("has no chevron, shows a dash until the length is known and keeps its name on one line", async () => {
    const player = {
      play: () => {},
      pause: () => {},
      release: () => {},
      seekTo: () => {},
      subscribe: (
        next: (state: { playing: boolean; durationSeconds: number | undefined }) => void,
      ) => {
        next({ playing: false, durationSeconds: undefined });
        return () => {};
      },
    };
    renderScreen(fileDetail("Notiz", "audio-1", "Audio"), {
      controls: { createAudioPlayer: () => player, openFile: async () => {} },
      server: fileServer("Sprachnotiz-mit-langem-Namen.m4a", "audio/mp4"),
    });

    const name = await screen.findByText("Sprachnotiz-mit-langem-Namen.m4a");
    expect(screen.queryByText("›")).toBeNull();
    expect(screen.getByTestId("row-detail-file-file-audio-1-duration").textContent).toBe("–");
    expect(getComputedStyle(name).whiteSpace).toBe("nowrap");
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
