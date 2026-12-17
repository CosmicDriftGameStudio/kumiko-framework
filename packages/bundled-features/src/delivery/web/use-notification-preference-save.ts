import {
  dispatcherErrorText,
  useDispatcher,
  useLocale,
  useTranslation,
} from "@cosmicdrift/kumiko-renderer";
import { useToast } from "@cosmicdrift/kumiko-renderer/web";
import {
  type CellEntry,
  type DeliveryMode,
  entriesOf,
  groupByPreviousMode,
  type PreferenceTenantResult,
  preferenceTypeOfCategory,
  type SetPreferenceResult,
  type SettingsCategory,
  type TenantRef,
  writeStatusOf,
} from "@cosmicdrift/kumiko-types/notification-settings";
import { useState } from "react";
import { DeliveryHandlers } from "./public-names.ts";

export const UNDO_WINDOW_MS = 10_000;

type Translate = ReturnType<typeof useTranslation>;

export function cellKey(category: string, channel: string): string {
  return `${category}|${channel}`;
}

/** Saving, announcing and undoing one preference across the workspaces in scope. */
export function useNotificationPreferenceSave({
  tenants,
  selected,
  refetch,
}: {
  readonly tenants: readonly TenantRef[];
  readonly selected: readonly TenantRef[];
  readonly refetch: () => Promise<void>;
}): {
  readonly save: (category: SettingsCategory, channel: string, mode: DeliveryMode) => Promise<void>;
  readonly pending: Readonly<Record<string, DeliveryMode>>;
} {
  const t = useTranslation();
  const locale = useLocale().locale();
  const dispatcher = useDispatcher();
  const { toast } = useToast();
  const [pending, setPending] = useState<Readonly<Record<string, DeliveryMode>>>({});
  const multi = tenants.length > 1;
  const names = (list: readonly string[]): string =>
    new Intl.ListFormat(locale, { type: "conjunction" }).format(list);

  const write = (
    category: string,
    channel: string,
    mode: DeliveryMode,
    tenantIds: readonly string[] | null,
  ) =>
    dispatcher.write<SetPreferenceResult>(DeliveryHandlers.setPreference, {
      notificationType: preferenceTypeOfCategory(category),
      channel,
      mode,
      scope: multi ? "all-memberships" : "current",
      ...(multi && tenantIds !== null && { tenantIds }),
    });

  const undoOf =
    (
      category: SettingsCategory,
      channel: string,
      previous: ReadonlyMap<DeliveryMode, readonly string[]>,
    ) =>
    async (): Promise<void> => {
      const notRestored: PreferenceTenantResult[] = [];
      for (const [mode, tenantIds] of previous) {
        const result = await write(category.category, channel, mode, tenantIds);
        if (!result.isSuccess) {
          toast({
            title: t("delivery.settings.undoFailedTitle"),
            description: dispatcherErrorText(result.error, t),
            variant: "bad",
          });
          await refetch();
          return;
        }
        for (const entry of result.data.results ?? []) {
          if (entry.status !== "written") notRestored.push(entry);
        }
      }
      await refetch();
      if (notRestored.length === 0) {
        toast({ title: t("delivery.settings.undone") });
        return;
      }
      const namesOf = (which: "locked" | "failed"): string =>
        names(notRestored.filter((entry) => entry.status === which).map((e) => e.tenantName));
      toast({
        title: t("delivery.settings.undoFailedTitle"),
        description: [
          notRestored.some((entry) => entry.status === "locked")
            ? t("delivery.settings.partialLocked", { names: namesOf("locked") })
            : null,
          notRestored.some((entry) => entry.status === "failed")
            ? t("delivery.settings.partialFailed", { names: namesOf("failed") })
            : null,
        ]
          .filter((line): line is string => line !== null)
          .join(" "),
        variant: "warn",
      });
    };

  const save = async (
    category: SettingsCategory,
    channel: string,
    mode: DeliveryMode,
  ): Promise<void> => {
    const key = cellKey(category.category, channel);
    const accountWide = category.kind === "marketing";
    const targets =
      accountWide || selected.length === tenants.length
        ? null
        : selected.map((tenant) => tenant.tenantId);
    const affected = accountWide ? tenants : selected;
    const before = entriesOf(category, affected, channel);
    setPending((current) => ({ ...current, [key]: mode }));
    const result = await write(category.category, channel, mode, targets);
    if (result.isSuccess) await refetch();
    setPending(({ [key]: _done, ...rest }) => rest);
    if (!result.isSuccess) {
      toast({
        title: t("delivery.settings.saveFailedTitle"),
        description: dispatcherErrorText(result.error, t),
        variant: "bad",
      });
      return;
    }
    announce(result.data.results, before, affected, targets === null, category, channel, undoOf);
  };

  const announce = (
    results: SetPreferenceResult["results"],
    before: readonly CellEntry[],
    affected: readonly TenantRef[],
    wholeAccount: boolean,
    category: SettingsCategory,
    channel: string,
    makeUndo: typeof undoOf,
  ): void => {
    const status = writeStatusOf(results, affected);
    const listed = (which: "written" | "locked" | "failed"): readonly string[] =>
      status.filter((entry) => entry.status === which).map((entry) => entry.tenantName);
    const written = new Set(
      status.filter((entry) => entry.status === "written").map((entry) => entry.tenantId),
    );
    const everythingWritten = written.size === status.length;
    const action =
      written.size > 0
        ? {
            label: t("delivery.settings.undo"),
            onSelect: () => {
              void makeUndo(category, channel, groupByPreviousMode(before, written))();
            },
          }
        : undefined;
    if (everythingWritten) {
      toast({
        title: savedTitle(t, wholeAccount, affected),
        ...(action !== undefined && { action }),
        durationMs: UNDO_WINDOW_MS,
      });
      return;
    }
    const lines = [
      written.size > 0
        ? t("delivery.settings.partialSaved", { names: names(listed("written")) })
        : null,
      listed("locked").length > 0
        ? t("delivery.settings.partialLocked", { names: names(listed("locked")) })
        : null,
      listed("failed").length > 0
        ? t("delivery.settings.partialFailed", { names: names(listed("failed")) })
        : null,
    ].filter((line): line is string => line !== null);
    toast({
      title: t(
        written.size > 0 ? "delivery.settings.partialTitle" : "delivery.settings.nothingSavedTitle",
      ),
      description: lines.join(" "),
      variant: "warn",
      ...(action !== undefined && { action }),
      durationMs: UNDO_WINDOW_MS,
    });
  };

  return { save, pending };
}

function savedTitle(t: Translate, wholeAccount: boolean, affected: readonly TenantRef[]): string {
  const [only] = affected;
  if (affected.length === 1 && only !== undefined && !wholeAccount) {
    return t("delivery.settings.savedOnly", { name: only.tenantName });
  }
  if (affected.length <= 1) return t("delivery.settings.savedSingle");
  return affected.length === 2
    ? t("delivery.settings.savedBoth")
    : t("delivery.settings.savedAll", { count: affected.length });
}
