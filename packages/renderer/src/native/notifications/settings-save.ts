import {
  type CellEntry,
  type DeliveryMode,
  entriesOf,
  groupByPreviousMode,
  type NotificationSettingsResult,
  type PreferenceTenantResult,
  preferenceTypeOfCategory,
  type SetPreferenceResult,
  type SettingsCategory,
  type TenantRef,
  writeStatusOf,
} from "@cosmicdrift/kumiko-types/notification-settings";
import { dispatcherErrorText, useDispatcher, useTranslation } from "../../index.ts";
import { useNativeToast } from "../toast.tsx";
import { DELIVERY_HANDLER_SET_PREFERENCE } from "./model.ts";
import { useNameList } from "./settings-text.ts";

type Translate = ReturnType<typeof useTranslation>;

export function cellKey(category: string, channel: string): string {
  return `${category}|${channel}`;
}

function savedTitle(t: Translate, affected: readonly TenantRef[]): string {
  if (affected.length <= 1) return t("delivery.settings.savedSingle");
  return affected.length === 2
    ? t("delivery.settings.savedBoth")
    : t("delivery.settings.savedAll", { count: affected.length });
}

/** Writes one switch or choice for all administrations, tells the person what happened and offers undo. */
export function useSettingsSave({
  data,
  refetch,
  setPending,
}: {
  readonly data: NotificationSettingsResult;
  readonly refetch: () => Promise<void>;
  readonly setPending: (
    update: (
      current: Readonly<Record<string, DeliveryMode>>,
    ) => Readonly<Record<string, DeliveryMode>>,
  ) => void;
}): (category: SettingsCategory, channel: string, mode: DeliveryMode) => Promise<void> {
  const t = useTranslation();
  const dispatcher = useDispatcher();
  const toast = useNativeToast();
  const { tenants } = data;
  const multi = tenants.length > 1;
  const names = useNameList();

  const write = (
    category: string,
    channel: string,
    mode: DeliveryMode,
    tenantIds: readonly string[] | null,
  ) =>
    dispatcher.write<SetPreferenceResult>(DELIVERY_HANDLER_SET_PREFERENCE, {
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
            intent: "error",
            title: t("delivery.settings.undoFailedTitle"),
            description: dispatcherErrorText(result.error, t),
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
        toast({ intent: "info", title: t("delivery.settings.undone") });
        return;
      }
      const namesOf = (which: "locked" | "failed"): string =>
        names(notRestored.filter((entry) => entry.status === which).map((e) => e.tenantName));
      toast({
        intent: "warning",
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
      });
    };

  const announce = (
    results: SetPreferenceResult["results"],
    before: readonly CellEntry[],
    category: SettingsCategory,
    channel: string,
  ): void => {
    const status = writeStatusOf(results, tenants);
    const listed = (which: "written" | "locked" | "failed"): readonly string[] =>
      status.filter((entry) => entry.status === which).map((entry) => entry.tenantName);
    const written = new Set(
      status.filter((entry) => entry.status === "written").map((entry) => entry.tenantId),
    );
    const action =
      written.size > 0
        ? {
            label: t("delivery.settings.undo"),
            onPress: () => {
              void undoOf(category, channel, groupByPreviousMode(before, written))();
            },
          }
        : undefined;
    if (written.size === status.length) {
      toast({
        intent: "success",
        title: savedTitle(t, tenants),
        ...(action !== undefined && { action }),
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
      intent: "warning",
      title: t(
        written.size > 0 ? "delivery.settings.partialTitle" : "delivery.settings.nothingSavedTitle",
      ),
      description: lines.join(" "),
      ...(action !== undefined && { action }),
    });
  };

  const save = async (
    category: SettingsCategory,
    channel: string,
    mode: DeliveryMode,
  ): Promise<void> => {
    const key = cellKey(category.category, channel);
    const before = entriesOf(category, tenants, channel);
    setPending((current) => ({ ...current, [key]: mode }));
    const result = await write(category.category, channel, mode, null);
    // An error leaves the server value in place; the refetch below puts the switch back.
    await refetch();
    setPending(({ [key]: _done, ...rest }) => rest);
    if (!result.isSuccess) {
      toast({
        intent: "error",
        title: t("delivery.settings.saveFailedTitle"),
        description: dispatcherErrorText(result.error, t),
      });
      return;
    }
    announce(result.data.results, before, category, channel);
  };

  return save;
}
