import {
  type DeliveryMode,
  entriesOf,
  groupByPreviousMode,
  preferencePayload,
  type RequestedMode,
  restoreModes,
  type SetPreferenceResult,
  type SettingsCategory,
  type TenantRef,
  tenantsReceivingCategory,
  writeOutcomeText,
  writeStatusOf,
} from "@cosmicdrift/kumiko-types/notification-settings";
import { useState } from "react";
import { dispatcherErrorText } from "../app/write-failed-error.ts";
import { useDispatcher } from "../context/dispatcher-context.tsx";
import { useTranslation } from "../i18n.tsx";

/** What the person is told; each platform picks its own look per kind. */
export type PreferenceNotice = {
  readonly kind: "saved" | "partlySaved" | "saveFailed" | "undone" | "partlyUndone" | "undoFailed";
  readonly title: string;
  readonly description?: string;
  readonly undo?: { readonly label: string; readonly run: () => void };
};

export function preferenceCellKey(category: string, channel: string): string {
  return `${category}|${channel}`;
}

/** Saves one notification choice for the administrations in scope, tells the person what happened and offers undo. */
export function usePreferenceSave({
  handler,
  tenants,
  selected,
  refetch,
  refetchAfterFailure,
  names,
  savedTitle,
  notify,
}: {
  /** Qualified name of the write handler that stores the choice. */
  readonly handler: string;
  readonly tenants: readonly TenantRef[];
  /** The administrations a choice applies to; marketing always applies to all `tenants`. */
  readonly selected: readonly TenantRef[];
  readonly refetch: () => Promise<void>;
  readonly refetchAfterFailure: boolean;
  readonly names: (list: readonly string[]) => string;
  readonly savedTitle: (affected: readonly TenantRef[], wholeAccount: boolean) => string;
  readonly notify: (notice: PreferenceNotice) => void;
}): {
  readonly save: (category: SettingsCategory, channel: string, mode: DeliveryMode) => Promise<void>;
  readonly pending: Readonly<Record<string, DeliveryMode>>;
  /** Cells whose undo is still running; a choice made there would be overwritten by the restore. */
  readonly takingBack: ReadonlySet<string>;
} {
  const t = useTranslation();
  const dispatcher = useDispatcher();
  const [pending, setPending] = useState<Readonly<Record<string, DeliveryMode>>>({});
  const [takingBack, setTakingBack] = useState<ReadonlySet<string>>(new Set());

  const whileTakingBack = async <T>(key: string, run: () => Promise<T>): Promise<T> => {
    setTakingBack((current) => new Set([...current, key]));
    try {
      return await run();
    } finally {
      setTakingBack((current) => new Set([...current].filter((entry) => entry !== key)));
    }
  };

  const write = (
    category: string,
    channel: string,
    mode: RequestedMode,
    tenantIds: readonly string[] | null,
  ) =>
    dispatcher.write<SetPreferenceResult>(
      handler,
      preferencePayload({ category, channel, mode, severalTenants: tenants.length > 1, tenantIds }),
    );

  const undo = async (
    category: string,
    channel: string,
    previous: ReadonlyMap<RequestedMode, readonly string[]>,
  ): Promise<void> => {
    const restored = await whileTakingBack(preferenceCellKey(category, channel), async () => {
      const result = await restoreModes(previous, (mode, tenantIds) =>
        write(category, channel, mode, tenantIds),
      );
      await refetch();
      return result;
    });
    if (!restored.isSuccess) {
      notify({
        kind: "undoFailed",
        title: t("delivery.settings.undoFailedTitle"),
        description: dispatcherErrorText(restored.error, t),
      });
    } else if (restored.notRestored.length === 0) {
      notify({ kind: "undone", title: t("delivery.settings.undone") });
    } else {
      notify({
        kind: "partlyUndone",
        title: t("delivery.settings.undoFailedTitle"),
        description: writeOutcomeText(restored.notRestored, names, t),
      });
    }
  };

  const save = async (
    category: SettingsCategory,
    channel: string,
    mode: DeliveryMode,
  ): Promise<void> => {
    const key = preferenceCellKey(category.category, channel);
    const inScope = category.kind === "marketing" ? tenants : selected;
    const affected = tenantsReceivingCategory(category, inScope);
    if (affected.length === 0) return;
    const wholeAccount = affected.length === tenants.length;
    const before = entriesOf(category, affected, channel);
    setPending((current) => ({ ...current, [key]: mode }));
    const result = await write(
      category.category,
      channel,
      mode,
      wholeAccount ? null : affected.map((tenant) => tenant.tenantId),
    );
    if (result.isSuccess || refetchAfterFailure) await refetch();
    setPending(({ [key]: _done, ...rest }) => rest);
    if (!result.isSuccess) {
      notify({
        kind: "saveFailed",
        title: t("delivery.settings.saveFailedTitle"),
        description: dispatcherErrorText(result.error, t),
      });
      return;
    }

    const status = writeStatusOf(result.data.results, affected);
    const written = new Set(
      status.filter((entry) => entry.status === "written").map((entry) => entry.tenantId),
    );
    const undoOffer = written.size > 0 && {
      undo: {
        label: t("delivery.settings.undo"),
        run: () => void undo(category.category, channel, groupByPreviousMode(before, written)),
      },
    };
    if (written.size === status.length) {
      notify({ kind: "saved", title: savedTitle(affected, wholeAccount), ...undoOffer });
      return;
    }
    notify({
      kind: "partlySaved",
      title: t(
        written.size > 0 ? "delivery.settings.partialTitle" : "delivery.settings.nothingSavedTitle",
      ),
      description: writeOutcomeText(status, names, t),
      ...undoOffer,
    });
  };

  return { save, pending, takingBack };
}
