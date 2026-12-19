import {
  type CellEntry,
  type DeliveryMode,
  entriesOf,
  groupByPreviousMode,
  type NotificationSettingsResult,
  preferencePayload,
  type RequestedMode,
  restoreModes,
  type SetPreferenceResult,
  type SettingsCategory,
  savedText,
  type TenantRef,
  tenantsReceivingCategory,
  writeOutcomeText,
  writeStatusOf,
} from "@cosmicdrift/kumiko-types/notification-settings";
import { dispatcherErrorText, useDispatcher, useTranslation } from "../../index.ts";
import { useNativeToast } from "../toast.tsx";
import { DELIVERY_HANDLER_SET_PREFERENCE } from "./model.ts";
import { useNameList } from "./settings-text.ts";

export function cellKey(category: string, channel: string): string {
  return `${category}|${channel}`;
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
    mode: RequestedMode,
    tenantIds: readonly string[] | null,
  ) =>
    dispatcher.write<SetPreferenceResult>(
      DELIVERY_HANDLER_SET_PREFERENCE,
      preferencePayload({ category, channel, mode, severalTenants: multi, tenantIds }),
    );

  const undoOf =
    (
      category: SettingsCategory,
      channel: string,
      previous: ReadonlyMap<RequestedMode, readonly string[]>,
    ) =>
    async (): Promise<void> => {
      const restored = await restoreModes(previous, (mode, tenantIds) =>
        write(category.category, channel, mode, tenantIds),
      );
      await refetch();
      if (!restored.isSuccess) {
        toast({
          intent: "error",
          title: t("delivery.settings.undoFailedTitle"),
          description: dispatcherErrorText(restored.error, t),
        });
        return;
      }
      if (restored.notRestored.length === 0) {
        toast({ intent: "info", title: t("delivery.settings.undone") });
        return;
      }
      toast({
        intent: "warning",
        title: t("delivery.settings.undoFailedTitle"),
        description: writeOutcomeText(restored.notRestored, names, t),
      });
    };

  const announce = (
    results: SetPreferenceResult["results"],
    before: readonly CellEntry[],
    affected: readonly TenantRef[],
    category: SettingsCategory,
    channel: string,
  ): void => {
    const status = writeStatusOf(results, affected);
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
        title: savedText(affected, t),
        ...(action !== undefined && { action }),
      });
      return;
    }
    toast({
      intent: "warning",
      title: t(
        written.size > 0 ? "delivery.settings.partialTitle" : "delivery.settings.nothingSavedTitle",
      ),
      description: writeOutcomeText(status, names, t),
      ...(action !== undefined && { action }),
    });
  };

  const save = async (
    category: SettingsCategory,
    channel: string,
    mode: DeliveryMode,
  ): Promise<void> => {
    const key = cellKey(category.category, channel);
    const affected = tenantsReceivingCategory(category, tenants);
    if (affected.length === 0) return;
    const targets =
      affected.length === tenants.length ? null : affected.map((tenant) => tenant.tenantId);
    const before = entriesOf(category, affected, channel);
    setPending((current) => ({ ...current, [key]: mode }));
    const result = await write(category.category, channel, mode, targets);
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
    announce(result.data.results, before, affected, category, channel);
  };

  return save;
}
