import { describe, expect, mock, test } from "bun:test";
import type { ComponentProps, ReactNode } from "react";
import { serveFiles, withFiles } from "../../__tests__/_file-meta-stage.tsx";
import { absent, byId, col, mountTable, rowsOf } from "../../__tests__/_table-stage.tsx";
import {
  fireEvent,
  render,
  restoreViewportWidthAfterEach,
  screen,
  waitFor,
  within,
} from "../../__tests__/test-utils.tsx";
import { useFileMeta } from "../../index.ts";
import { DataTableCell } from "../data-table-cell.tsx";

const PDF = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const PNG = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const SECOND_PDF = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";

const FILES = {
  [PDF]: { fileName: "aaaa.bin", mimeType: "application/pdf" },
  [PNG]: { fileName: "bbbb.bin", mimeType: "image/png" },
  [SECOND_PDF]: { fileName: "cccc.bin", mimeType: "application/pdf" },
};

restoreViewportWidthAfterEach();
withFiles(FILES);

function MetaCell({ fileId }: { readonly fileId: string }): ReactNode {
  return <span data-testid={`cell-${fileId}`}>{useFileMeta(fileId)?.mimeType ?? "pending"}</span>;
}

type FileDisplay = ComponentProps<typeof DataTableCell>["fileDisplay"];
const DRAWER: FileDisplay = { kind: "file", viewInDrawer: true };

type FileCellProps = { readonly fileId: string; readonly display?: FileDisplay };

function FileCell({ fileId, display = DRAWER }: FileCellProps): ReactNode {
  return <DataTableCell value={fileId} row={{}} field="file" type="file" fileDisplay={display} />;
}

test("useFileMeta: cells with different ids in one render share a single request", async () => {
  const requestedUrls = serveFiles(FILES);
  render(
    <>
      <MetaCell fileId={PDF} />
      <MetaCell fileId={PNG} />
      <MetaCell fileId={SECOND_PDF} />
    </>,
  );
  await waitFor(() => expect(byId(`cell-${PDF}`).textContent).toBe("application/pdf"));
  expect(byId(`cell-${PNG}`).textContent).toBe("image/png");
  expect(requestedUrls).toHaveLength(1);
  expect(requestedUrls[0]).toContain(PDF);
  expect(requestedUrls[0]).toContain(PNG);
  expect(requestedUrls[0]).toContain(SECOND_PDF);
});

describe("viewInDrawer", () => {
  test("a PDF row offers View, which opens the viewer drawer", async () => {
    render(<FileCell fileId={PDF} />);
    const view = await screen.findByTestId(`file-view-${PDF}`);
    expect(absent(`file-view-drawer-${PDF}`)).toBe(true);
    fireEvent.click(view);
    expect(await screen.findAllByTestId(`file-view-drawer-${PDF}`)).toHaveLength(1);
  });

  test("View and the drawer's controls do not open the clicked row", async () => {
    const onRowClick = mock();
    const file = col("file", { type: "file", fileDisplay: DRAWER });
    const rows = rowsOf({ name: "Doc", file: PDF });
    mountTable({ columns: [col("name"), file], rows, onRowClick });
    fireEvent.click(await screen.findByTestId(`file-view-${PDF}`));
    const drawer = await screen.findByTestId(`file-view-drawer-${PDF}`);
    fireEvent.click(within(drawer).getByRole("button", { name: "Close" }));
    expect(onRowClick).not.toHaveBeenCalled();
  });

  test("a non-PDF row has no View action, and all rows share one meta request", async () => {
    const requestedUrls = serveFiles(FILES);
    render(
      <>
        <FileCell fileId={PDF} />
        <FileCell fileId={PNG} />
        <FileCell fileId={SECOND_PDF} />
      </>,
    );
    await screen.findByTestId(`file-view-${PDF}`);
    await screen.findByTestId(`file-view-${SECOND_PDF}`);
    expect(absent(`file-view-${PNG}`)).toBe(true);
    expect(requestedUrls).toHaveLength(1);
  });

  test("without viewInDrawer the file cell stays download-only", async () => {
    render(<FileCell fileId={PDF} display={{ kind: "file" }} />);
    await screen.findByText(/\.bin$/);
    expect(absent(`file-view-${PDF}`)).toBe(true);
  });
});
