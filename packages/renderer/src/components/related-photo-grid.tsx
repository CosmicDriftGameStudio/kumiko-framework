import type { EditRelatedListSection } from "@cosmicdrift/kumiko-framework/ui-types";
import { PII_ERASED_SENTINEL } from "@cosmicdrift/kumiko-types/kms-adapter-types";
import type { ReactNode } from "react";
import type { ErrorNotice } from "../app/error-reference.tsx";
import { fileIdsOf } from "../file-ids-of.ts";
import { isHttpOrSameOriginFileUrl } from "../headless/format/escape.ts";
import type { ListRowViewModel } from "../headless/index.ts";
import { useTranslation } from "../i18n.tsx";
import { type DataTableRowAction, usePrimitives } from "../primitives.tsx";
import { RenderEditActionButton } from "./render-edit-action-button.tsx";
import type { RenderEditAction } from "./render-edit-types.ts";

function viewModelOf(row: Readonly<Record<string, unknown>>): ListRowViewModel {
  return { id: String(row["id"] ?? ""), values: row };
}

// Row data is untrusted: only an http(s) URL or same-origin file link reaches the image element.
function imageUrlOf(value: unknown): string | undefined {
  // The shared layer has no app origin; the web UrlThumbnail re-checks absolute URLs against window.location.origin.
  return isHttpOrSameOriginFileUrl(value, undefined) ? value : undefined;
}

function textOf(
  row: Readonly<Record<string, unknown>>,
  field: string | undefined,
  t: (key: string) => string,
): string | undefined {
  const value = field === undefined ? undefined : row[field];
  if (value === PII_ERASED_SENTINEL) return t("kumiko.pii.erased");
  return typeof value === "string" && value !== "" ? value : undefined;
}

export function editActionOf(action: DataTableRowAction, vm: ListRowViewModel): RenderEditAction {
  return {
    id: action.id,
    label: action.label,
    onPress: () => action.onTrigger(vm),
    ...(action.isDisabled?.(vm) === true && { disabled: true as const }),
    ...(action.style !== undefined && { style: action.style }),
    ...(action.display !== undefined && { display: action.display }),
    ...(action.confirm !== undefined && {
      confirm: typeof action.confirm === "function" ? action.confirm(vm) : action.confirm,
    }),
    ...(action.confirmLabel !== undefined && { confirmLabel: action.confirmLabel }),
    ...(action.confirmRequired !== undefined && { confirmRequired: action.confirmRequired }),
    ...(action.icon !== undefined && { icon: action.icon }),
  };
}

// One tile per row: the row's image and its row actions as buttons. The same
// DataTableRowAction list the table would get, so confirm and visibility behave alike.
export function RelatedPhotoGrid({
  rows,
  photoGrid,
  rowActions,
  onActionError,
  testId,
}: {
  readonly rows: readonly Readonly<Record<string, unknown>>[];
  readonly photoGrid: NonNullable<EditRelatedListSection["photoGrid"]>;
  readonly rowActions: readonly DataTableRowAction[] | undefined;
  readonly onActionError: (notice: ErrorNotice | null) => void;
  readonly testId?: string;
}): ReactNode {
  const t = useTranslation();
  const { PhotoGrid, Button, Dialog } = usePrimitives();
  const { imageField, imageUrlField, captionField, badgeField } = photoGrid;
  return (
    <PhotoGrid
      {...(testId !== undefined && { testId })}
      tiles={rows.map((row, index) => {
        const vm = viewModelOf(row);
        const caption =
          textOf(row, captionField, t) ?? t("kumiko.photo-grid.fallback-caption", { n: index + 1 });
        const badge = textOf(row, badgeField, t);
        const imageId = imageField === undefined ? undefined : fileIdsOf(row[imageField])[0];
        const imageUrl = imageUrlField === undefined ? undefined : imageUrlOf(row[imageUrlField]);
        const title = textOf(row, photoGrid.titleField, t);
        const meta = textOf(row, photoGrid.metaField, t);
        const text = textOf(row, photoGrid.textField, t);
        return {
          id: vm.id === "" ? String(index) : vm.id,
          ...(imageId !== undefined && { imageId }),
          ...(imageUrl !== undefined && { imageUrl }),
          caption,
          ...(title !== undefined && { title }),
          ...(meta !== undefined && { meta }),
          ...(text !== undefined && { text }),
          ...(badge !== undefined && { badge }),
          ...(photoGrid.badgeFirst === true &&
            badge !== undefined && { leadsOnNarrow: true as const }),
          actions: (rowActions ?? [])
            .filter((action) => action.isVisible?.(vm) !== false)
            .map((action) => (
              <RenderEditActionButton
                key={action.id}
                action={editActionOf(action, vm)}
                Button={Button}
                Dialog={Dialog}
                onError={onActionError}
              />
            )),
        };
      })}
    />
  );
}
