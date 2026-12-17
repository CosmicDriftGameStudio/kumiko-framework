// FolderSection — drop-in single-folder picker for ANY entity. Unlike tags
// (many-to-many multi-combobox), an entity lives in exactly ONE folder, so this
// is a single-select combobox with a "no folder" option plus a compact row to
// create-and-file a brand-new folder. Folder writes are immediate (set/clear are
// idempotent), so the section owns its state and refetches after each action —
// it is NOT part of a host form's save.
//
// Two ways to mount (both need foldersClient() registered once, for i18n):
//   - standalone:   <FolderSection entityName="credit" entityId={creditId} />
//   - extension:    a screen-schema section with
//                   component: { react: { __component: FOLDER_SECTION_EXTENSION_NAME } }
//                   (RenderEdit passes { entityName, entityId }).

import {
  useDispatcher,
  usePrimitives,
  useQuery,
  useTranslation,
} from "@cosmicdrift/kumiko-renderer";
import { type ReactNode, useState } from "react";
import { useDispatchedWrites } from "../../shared/web/index.ts";
import { FOLDER_LIST_LIMIT, FoldersHandlers, FoldersQueries } from "./constants.ts";
import { type FolderRow, folderPath } from "./tree.ts";

type AssignmentRow = {
  readonly folderId: string;
  readonly entityType: string;
  readonly entityId: string;
};
type FolderListResponse = {
  readonly rows: readonly FolderRow[];
  readonly nextCursor?: string | null;
};
type AssignmentListResponse = { readonly rows: readonly AssignmentRow[] };

// Sentinel for the "no folder" combobox option — selecting it clears the
// assignment. Empty string can't collide with a folder id (uuid).
const NO_FOLDER = "";

type QueryBlocker = {
  readonly variant: "loading" | "error";
  readonly testId: string;
  readonly i18nKey: string;
  readonly i18nParams?: Parameters<ReturnType<typeof useTranslation>>[1];
};

type QueryState = Pick<ReturnType<typeof useQuery>, "loading" | "data" | "error">;

function queryBlocker(catalog: QueryState, assignments: QueryState): QueryBlocker | null {
  if (
    (catalog.loading && catalog.data === null) ||
    (assignments.loading && assignments.data === null)
  ) {
    return {
      variant: "loading",
      testId: "folder-section-loading",
      i18nKey: "folders.section.loading",
    };
  }
  const queryError = catalog.error ?? assignments.error;
  if (queryError) {
    return {
      variant: "error",
      testId: "folder-section-error",
      i18nKey: queryError.i18nKey,
      i18nParams: queryError.i18nParams,
    };
  }
  return null;
}

export function FolderSection({
  entityName,
  entityId,
}: {
  readonly entityName: string;
  readonly entityId: string | null;
}): ReactNode {
  const { Banner, Button, Field, Input, Text } = usePrimitives();
  const t = useTranslation();
  const dispatcher = useDispatcher();
  const enabled = entityId !== null;
  const catalog = useQuery<FolderListResponse>(
    FoldersQueries.folderList,
    { limit: FOLDER_LIST_LIMIT },
    { enabled, live: true, batch: true },
  );
  const assignments = useQuery<AssignmentListResponse>(
    FoldersQueries.assignmentList,
    {
      // entityType server-side, not just entityId: it collapses the parent-ref
      // read gate to this one host entity instead of every registered one.
      filters: [
        { field: "entityType", op: "eq", value: entityName },
        { field: "entityId", op: "eq", value: entityId },
      ],
    },
    { enabled, live: true, batch: true },
  );
  const [newName, setNewName] = useState("");
  const refetch = async (): Promise<void> => {
    await Promise.all([catalog.refetch(), assignments.refetch()]);
  };
  const { busy, errorKey, setErrorKey, writeOk, apply } = useDispatchedWrites(refetch);

  if (entityId === null) {
    return (
      <Banner variant="info" testId="folder-section-create-mode">
        <Text>{t("folders.section.createMode")}</Text>
      </Banner>
    );
  }
  const blocker = queryBlocker(catalog, assignments);
  if (blocker !== null) {
    return (
      <Banner variant={blocker.variant} testId={blocker.testId}>
        <Text>{t(blocker.i18nKey, blocker.i18nParams)}</Text>
      </Banner>
    );
  }

  const folders = catalog.data?.rows ?? [];
  const truncated = typeof catalog.data?.nextCursor === "string" && catalog.data.nextCursor !== "";
  const currentFolderId =
    (assignments.data?.rows ?? []).find((r) => r.entityType === entityName)?.folderId ?? NO_FOLDER;
  const options = [
    { value: NO_FOLDER, label: t("folders.section.none") },
    ...folders.map((f) => ({ value: f.id, label: folderPath(folders, f.id) })),
  ];

  const onSelect = (next: string): void => {
    if (next === currentFolderId) return;
    void apply(() =>
      next === NO_FOLDER
        ? writeOk(FoldersHandlers.clearFolder, { entityType: entityName, entityId })
        : writeOk(FoldersHandlers.setFolder, { folderId: next, entityType: entityName, entityId }),
    );
  };

  const createAndFile = (): void => {
    const name = newName.trim();
    if (name === "") return;
    void apply(async () => {
      const created = await dispatcher.write<{ id: string }>(FoldersHandlers.createFolder, {
        name,
      });
      if (!created.isSuccess) {
        setErrorKey(created.error.i18nKey);
        return false;
      }
      if (
        !(await writeOk(FoldersHandlers.setFolder, {
          folderId: created.data.id,
          entityType: entityName,
          entityId,
        }))
      ) {
        return false;
      }
      setNewName("");
      return true;
    });
  };

  return (
    <div data-testid="folder-section" className="flex flex-col gap-4">
      {truncated && (
        <Banner variant="warning" testId="folder-section-truncated">
          <Text>{t("folders.list.truncated", { limit: FOLDER_LIST_LIMIT })}</Text>
        </Banner>
      )}
      <Field id="folder-section-select" label={t("folders.section.label")}>
        <Input
          kind="combobox"
          id="folder-section-select"
          name="folder"
          options={options}
          value={currentFolderId}
          onChange={onSelect}
          disabled={busy}
          placeholder={t("folders.section.placeholder")}
          emptyText={t("folders.section.empty")}
        />
      </Field>

      {/* Inline create row: the folder input grows, the create button sits next
          to it. Separate row because the combobox has no create-on-type
          affordance; fold in once renderer/web gets an onCreate prop. */}
      <div className="flex items-end gap-2">
        <div className="flex-1">
          <Field id="folder-section-new" label={t("folders.section.newLabel")}>
            <Input
              kind="text"
              id="folder-section-new"
              name="newFolder"
              value={newName}
              onChange={setNewName}
            />
          </Field>
        </div>
        <Button
          variant="secondary"
          disabled={busy || newName.trim() === ""}
          onClick={() => createAndFile()}
          testId="folder-section-create"
        >
          {busy ? t("folders.section.working") : t("folders.section.create")}
        </Button>
      </div>

      {errorKey !== null && (
        <Banner variant="error" testId="folder-section-action-error">
          <Text>{t(errorKey)}</Text>
        </Banner>
      )}
    </div>
  );
}
