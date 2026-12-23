import { beforeEach, describe, expect, mock, test } from "bun:test";
import { entityListSchema } from "@cosmicdrift/kumiko-framework/engine";
import {
  createStaticLocaleResolver,
  LocaleProvider,
  PrimitivesProvider,
} from "@cosmicdrift/kumiko-renderer";
import { defaultPrimitives } from "@cosmicdrift/kumiko-renderer/web";
import { mockModuleForFile } from "@cosmicdrift/kumiko-testing/helpers/mock-module";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { FoldersHandlers, FoldersQueries } from "../constants.ts";
import { type FolderFiling, FolderManager } from "../folder-manager.tsx";
import { defaultTranslations } from "../i18n.ts";

type FolderRow = { id: string; name: string; parentId: string | null; version: number };

const FOLDER_A: FolderRow = { id: "f1", name: "A", parentId: null, version: 1 };
const FOLDER_B: FolderRow = { id: "f2", name: "B", parentId: null, version: 1 };

let folderRows: readonly FolderRow[] = [];
let folderNextCursor: string | null = null;

beforeEach(() => {
  folderRows = [];
  folderNextCursor = null;
  dispatchSpy.mockClear();
});

const dispatchSpy = mock(async () => ({ isSuccess: true, data: undefined }));

const useQuerySpy = mock((type: string, _params?: unknown) => ({
  data:
    type === FoldersQueries.folderList
      ? { rows: folderRows, nextCursor: folderNextCursor }
      : { rows: [] },
  loading: false,
  error: null,
  refetch: mock(async () => {}),
}));

mockModuleForFile("@cosmicdrift/kumiko-renderer", await import("@cosmicdrift/kumiko-renderer"), {
  useDispatcher: mock(() => ({ write: dispatchSpy, query: mock(), batch: mock() })),
  useQuery: useQuerySpy,
});

function Wrapper({ children }: { readonly children: ReactNode }): ReactNode {
  return (
    <LocaleProvider resolver={createStaticLocaleResolver()} fallbackBundles={[defaultTranslations]}>
      <PrimitivesProvider value={defaultPrimitives}>{children}</PrimitivesProvider>
    </LocaleProvider>
  );
}

const filingWith = (
  onReassigned: () => void = () => {},
  overrides: Partial<FolderFiling> = {},
): FolderFiling => ({
  entityType: "credit",
  leavesByFolder: new Map([["f1", [{ id: "c-1", label: "Credit 1" }]]]),
  unfiled: [{ id: "c-2", label: "Credit 2" }],
  unfiledLabel: "Unfiled",
  onReassigned,
  ...overrides,
});

const renderManager = (rows: readonly FolderRow[], filing?: FolderFiling) => {
  folderRows = rows;
  render(
    <Wrapper>
      <FolderManager filing={filing} />
    </Wrapper>,
  );
};

const dropLeaf = (targetTestId: string, entityId: string): void => {
  fireEvent.drop(screen.getByTestId(targetTestId), {
    dataTransfer: { getData: () => entityId },
  });
};

const expectWrite = (handler: string, payload: Record<string, unknown>) =>
  waitFor(() => expect(dispatchSpy).toHaveBeenCalledWith(handler, payload));
const expectCalled = (spy: () => void) => waitFor(() => expect(spy).toHaveBeenCalled());

const submitDraft = (value: string): void => {
  fireEvent.change(document.getElementById("folder-manager-draft") as HTMLInputElement, {
    target: { value },
  });
  fireEvent.submit(screen.getByTestId("folder-manager-draft"));
};

const confirmDelete = async () => {
  fireEvent.click(await screen.findByTestId("folder-manager-delete-dialog-confirm"));
};

describe("FolderManager filing mode", () => {
  test("renders filed leaves under their folder and the unfiled bucket", () => {
    renderManager([FOLDER_A], filingWith());
    screen.getByTestId("folder-leaf-c-1");
    screen.getByTestId("folder-node-unfiled");
    screen.getByTestId("folder-leaf-c-2");
  });

  test("dropping a leaf on another folder dispatches set-folder + refetches the host", async () => {
    const onReassigned = mock(() => {});
    renderManager([FOLDER_A, FOLDER_B], filingWith(onReassigned));
    dropLeaf("folder-node-f2", "c-1");
    await expectWrite(FoldersHandlers.setFolder, {
      folderId: "f2",
      entityType: "credit",
      entityId: "c-1",
    });
    await expectCalled(onReassigned);
  });

  test("dropping a leaf on the unfiled bucket dispatches clear-folder", async () => {
    renderManager([FOLDER_A], filingWith());
    dropLeaf("folder-node-unfiled", "c-1");
    await expectWrite(FoldersHandlers.clearFolder, { entityType: "credit", entityId: "c-1" });
  });

  test("dropping a leaf on the folder it already lives in is a no-op (no write)", async () => {
    renderManager([FOLDER_A], filingWith());
    dropLeaf("folder-node-f1", "c-1");
    // give any (erroneous) async write a tick to land
    await new Promise((r) => setTimeout(r, 0));
    expect(dispatchSpy).not.toHaveBeenCalled();
  });

  test("without filing the manager renders no leaves or bucket (backward compatible)", () => {
    renderManager([FOLDER_A]);
    screen.getByTestId("folder-node-f1");
    expect(screen.queryByTestId("folder-node-unfiled")).toBeNull();
    expect(screen.queryByTestId("folder-leaf-c-1")).toBeNull();
  });

  test("delete is confirm-gated; confirming dispatches delete-folder", async () => {
    renderManager([FOLDER_A]);
    fireEvent.click(screen.getByTestId("folder-delete-f1"));
    expect(dispatchSpy).not.toHaveBeenCalled(); // no write before confirm
    await confirmDelete();
    await expectWrite(FoldersHandlers.deleteFolder, { id: "f1" });
  });

  test("deleting a folder in filing mode refetches AND tells the host to reassign", async () => {
    const onReassigned = mock(() => {});
    renderManager([FOLDER_A], filingWith(onReassigned));
    fireEvent.click(screen.getByTestId("folder-delete-f1"));
    await confirmDelete();
    await expectWrite(FoldersHandlers.deleteFolder, { id: "f1" });
    await expectCalled(onReassigned);
  });

  test("new-folder row opens a draft; Enter creates a root folder and reassigns", async () => {
    const onReassigned = mock(() => {});
    renderManager([], filingWith(onReassigned));
    fireEvent.click(screen.getByTestId("folder-manager-new-root"));
    submitDraft("Inbox");
    await expectWrite(FoldersHandlers.createFolder, { name: "Inbox" });
    await expectCalled(onReassigned);
  });

  test("renaming a folder dispatches update-folder and reassigns", async () => {
    const onReassigned = mock(() => {});
    renderManager([FOLDER_A], filingWith(onReassigned));
    fireEvent.click(screen.getByTestId("folder-rename-f1"));
    submitDraft("Renamed");
    await expectWrite(FoldersHandlers.updateFolder, {
      id: "f1",
      version: 1,
      changes: { name: "Renamed" },
    });
    await expectCalled(onReassigned);
  });

  test("a mixed-type tree files each leaf under its own entityType (override + fallback)", async () => {
    const mixed = filingWith(undefined, {
      leavesByFolder: new Map([["f1", [{ id: "b-1", label: "Bauspar 1", entityType: "bauspar" }]]]),
      unfiled: [{ id: "c-1", label: "Credit 1" }], // no override, inherits "credit"
    });
    renderManager([FOLDER_A, FOLDER_B], mixed);

    // The bauspar leaf carries its own entityType into the set-folder write.
    dropLeaf("folder-node-f2", "b-1");
    await expectWrite(FoldersHandlers.setFolder, {
      folderId: "f2",
      entityType: "bauspar",
      entityId: "b-1",
    });

    // A leaf without an override still falls back to filing.entityType.
    dropLeaf("folder-node-f1", "c-1");
    await expectWrite(FoldersHandlers.setFolder, {
      folderId: "f1",
      entityType: "credit",
      entityId: "c-1",
    });

    // clearFolder resolves the per-leaf override the same way.
    dropLeaf("folder-node-unfiled", "b-1");
    await expectWrite(FoldersHandlers.clearFolder, { entityType: "bauspar", entityId: "b-1" });
  });

  test("dragLeave onto a child keeps the highlight; leaving the row clears it", () => {
    renderManager([FOLDER_A], filingWith());
    const row = screen.getByTestId("folder-node-f1");
    const childButton = screen.getByTestId("folder-delete-f1");

    fireEvent.dragOver(row, { dataTransfer: {} });
    expect(row.className).toContain("ring-primary/40");

    // happy-dom's DragEvent ignores `relatedTarget` in the init dict, so force it.
    const leaveTo = (relatedTarget: Element): void => {
      const evt = new DragEvent("dragleave", { bubbles: true, cancelable: true });
      Object.defineProperty(evt, "relatedTarget", { value: relatedTarget, configurable: true });
      fireEvent(row, evt);
    };

    // Bubbling from a child (chevron/icon/label) must not clear it, that would flicker.
    leaveTo(childButton);
    expect(row.className).toContain("ring-primary/40");

    leaveTo(document.body);
    expect(row.className).not.toContain("ring-primary/40");
  });

  test("a second drop while a reassign is in flight is ignored (busy guard)", async () => {
    let resolveWrite: (v: { isSuccess: true; data: undefined }) => void = () => {};
    dispatchSpy.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveWrite = resolve;
        }),
    );
    renderManager([FOLDER_A, FOLDER_B], filingWith());
    dropLeaf("folder-node-f2", "c-1");
    // Second drop lands WHILE the first write is still pending.
    dropLeaf("folder-node-f2", "c-1");
    resolveWrite({ isSuccess: true, data: undefined });
    await waitFor(() => expect(dispatchSpy).toHaveBeenCalledTimes(1));
  });

  test("the unfiled bucket stays a drop target even when nothing is unfiled", () => {
    renderManager([FOLDER_A], filingWith(undefined, { unfiled: [] }));
    // It is the only drop target to un-file a leaf back out of its folder.
    screen.getByTestId("folder-node-unfiled");
  });
});

describe("FolderManager catalog query", () => {
  test("asks for the whole catalog within the list schema limit", () => {
    useQuerySpy.mockClear();
    renderManager([]);
    const call = useQuerySpy.mock.calls.find((c) => c[0] === FoldersQueries.folderList);
    const payload = call?.[1];
    expect(entityListSchema.safeParse(payload).success).toBe(true);
    expect(payload).toEqual({ limit: 200 });
  });

  test("warns when the catalog has more folders than one page", () => {
    folderNextCursor = "next";
    renderManager([FOLDER_A]);
    screen.getByTestId("folder-manager-truncated");
  });

  test("shows no truncation notice for a complete catalog", () => {
    renderManager([FOLDER_A]);
    expect(screen.queryByTestId("folder-manager-truncated")).toBeNull();
  });
});
