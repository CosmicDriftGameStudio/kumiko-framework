import {
  type PreferenceNotice,
  useLocale,
  usePreferenceSave,
  useTranslation,
} from "@cosmicdrift/kumiko-renderer";
import { type ToastOptions, useToast } from "@cosmicdrift/kumiko-renderer/web";
import { savedText, type TenantRef } from "@cosmicdrift/kumiko-types/notification-settings";
import { DeliveryHandlers } from "./public-names.ts";

export { preferenceCellKey as cellKey } from "@cosmicdrift/kumiko-renderer";

export const UNDO_WINDOW_MS = 10_000;

const LOOK_OF_NOTICE: Readonly<
  Record<PreferenceNotice["kind"], Pick<ToastOptions, "variant" | "durationMs">>
> = {
  saved: { durationMs: UNDO_WINDOW_MS },
  partlySaved: { variant: "warn", durationMs: UNDO_WINDOW_MS },
  saveFailed: { variant: "bad" },
  undone: {},
  partlyUndone: { variant: "warn" },
  undoFailed: { variant: "bad" },
};

/** Saving, announcing and undoing one preference across the workspaces in scope. */
export function useNotificationPreferenceSave(scope: {
  readonly tenants: readonly TenantRef[];
  readonly selected: readonly TenantRef[];
  readonly refetch: () => Promise<void>;
}): ReturnType<typeof usePreferenceSave> {
  const t = useTranslation();
  const locale = useLocale().locale();
  const { toast } = useToast();
  return usePreferenceSave({
    ...scope,
    handler: DeliveryHandlers.setPreference,
    refetchAfterFailure: false,
    names: (list) => new Intl.ListFormat(locale, { type: "conjunction" }).format(list),
    savedTitle: (affected, wholeAccount) => {
      const [only] = affected;
      return affected.length === 1 && only !== undefined && !wholeAccount
        ? t("delivery.settings.savedOnly", { name: only.tenantName })
        : savedText(affected, t);
    },
    notify: ({ kind, undo, ...text }) =>
      toast({
        ...text,
        ...LOOK_OF_NOTICE[kind],
        ...(undo !== undefined && { action: { label: undo.label, onSelect: undo.run } }),
      }),
  });
}
