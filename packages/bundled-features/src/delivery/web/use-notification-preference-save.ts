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
  readonly takingBack: ReadonlySet<string>;
} {
  const t = useTranslation();
  const locale = useLocale().locale();
  const dispatcher = useDispatcher();
  const { toast } = useToast();
  const [pending, setPending] = useState<Readonly<Record<string, DeliveryMode>>>({});
  const [takingBack, setTakingBack] = useState<ReadonlySet<string>>(new Set());
  const multi = tenants.length > 1;
  const names = (list: readonly string[]): string =>
    new Intl.ListFormat(locale, { type: "conjunction" }).format(list);

  const write = (
    category: string,
    channel: string,
    mode: RequestedMode,
    tenantIds: readonly string[] | null,
  ) =>
    dispatcher.write<SetPreferenceResult>(
      DeliveryHandlers.setPreference,
      preferencePayload({ category, channel, mode, severalTenants: multi, tenantIds }),
    );

  const undoOf =
    (
      category: SettingsCategory,
      channel: string,
      previous: ReadonlyMap<RequestedMode, readonly string[]>,
    ) =>
    async (): Promise<void> => {
      // The cell stays locked until it shows the restored value; a choice made before that would be overwritten by the restore.
      const key = cellKey(category.category, channel);
      setTakingBack((current) => new Set([...current, key]));
      const release = () =>
        setTakingBack((current) => new Set([...current].filter((entry) => entry !== key)));
      const restored = await restoreModes(previous, (mode, tenantIds) =>
        write(category.category, channel, mode, tenantIds),
      ).catch((error: unknown) => {
        release();
        throw error;
      });
      try {
        await refetch();
      } finally {
        release();
      }
      if (!restored.isSuccess) {
        toast({
          title: t("delivery.settings.undoFailedTitle"),
          description: dispatcherErrorText(restored.error, t),
          variant: "bad",
        });
        return;
      }
      if (restored.notRestored.length === 0) {
        toast({ title: t("delivery.settings.undone") });
        return;
      }
      toast({
        title: t("delivery.settings.undoFailedTitle"),
        description: writeOutcomeText(restored.notRestored, names, t),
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
    const wanted = tenantsReceivingCategory(category, accountWide ? tenants : selected);
    const targets =
      wanted.length === tenants.length ? null : wanted.map((tenant) => tenant.tenantId);
    const affected = wanted;
    if (affected.length === 0) return;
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
    toast({
      title: t(
        written.size > 0 ? "delivery.settings.partialTitle" : "delivery.settings.nothingSavedTitle",
      ),
      description: writeOutcomeText(status, names, t),
      variant: "warn",
      ...(action !== undefined && { action }),
      durationMs: UNDO_WINDOW_MS,
    });
  };

  return { save, pending, takingBack };
}

function savedTitle(t: Translate, wholeAccount: boolean, affected: readonly TenantRef[]): string {
  const [only] = affected;
  if (affected.length === 1 && only !== undefined && !wholeAccount) {
    return t("delivery.settings.savedOnly", { name: only.tenantName });
  }
  return savedText(affected, t);
}
