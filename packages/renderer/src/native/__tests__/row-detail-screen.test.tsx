import { afterEach, describe, expect, mock, test } from "bun:test";
import userEvent from "@testing-library/user-event";
import type { ComponentProps } from "react";
import { cleanup, render, screen, waitFor } from "../../web/__tests__/test-utils.tsx";

await import("../test-setup/react-native-web-alias.ts");
const { NativeFileServerContext } = await import("../file-server.ts");
const { SystemControlsContext } = await import("../system-controls.ts");
const { RowDetailScreen } = await import("../row-detail-screen.tsx");
const { createRowDetailStore } = await import("../row-detail-store.ts");

afterEach(cleanup);

describe("the file entry of a row's detail page", () => {
  test("shows the file name instead of the id and opens the file on tap", async () => {
    const openFile = mock(async (_file: unknown) => {});
    const server = {
      upload: async () => "unused",
      fileUrl: (fileId: string) => `https://srv.test/api/files/${fileId}`,
      headers: () => ({ Authorization: "Bearer secret" }),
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
