import { dispatcherErrorText, useDispatcher, useTranslation } from "@cosmicdrift/kumiko-renderer";
import { useToast } from "@cosmicdrift/kumiko-renderer/web";
import type { DeliveryMode } from "@cosmicdrift/kumiko-types/notification-settings";
import { useState } from "react";
import { DeliveryChannels, DeliveryHandlers } from "./public-names.ts";
import { useModeLabel } from "./settings-controls.tsx";
import type { TeamSettingsCategory } from "./settings-types.ts";
import { UNDO_WINDOW_MS } from "./use-notification-preference-save.ts";

/** Saves a team default and offers to take it back: undo restores the former default with its lock, or removes it when there was none. */
export function useTeamPolicySave({
  memberCount,
  refetch,
}: {
  readonly memberCount: number;
  readonly refetch: () => Promise<void>;
}): {
  readonly busy: string | null;
  readonly save: (
    category: TeamSettingsCategory,
    mode: DeliveryMode,
    locked: boolean,
  ) => Promise<boolean>;
} {
  const t = useTranslation();
  const dispatcher = useDispatcher();
  const { toast } = useToast();
  const modeLabel = useModeLabel();
  const [busy, setBusy] = useState<string | null>(null);

  const write = (category: string, mode: DeliveryMode | null, locked: boolean) =>
    dispatcher.write(DeliveryHandlers.setPolicy, {
      category,
      channel: DeliveryChannels.email,
      mode,
      locked,
    });

  const undo = async (category: TeamSettingsCategory): Promise<void> => {
    const former = category.policy;
    const result = await write(category.category, former?.mode ?? null, former?.locked ?? false);
    if (!result.isSuccess) {
      toast({
        title: t("delivery.settings.undoFailedTitle"),
        description: dispatcherErrorText(result.error, t),
        variant: "bad",
      });
      return;
    }
    await refetch();
    toast({ title: t("delivery.settings.undone") });
  };

  const save = async (
    category: TeamSettingsCategory,
    mode: DeliveryMode,
    locked: boolean,
  ): Promise<boolean> => {
    setBusy(category.category);
    const result = await write(category.category, mode, locked);
    setBusy(null);
    if (!result.isSuccess) {
      toast({
        title: t("delivery.settings.saveFailedTitle"),
        description: dispatcherErrorText(result.error, t),
        variant: "bad",
      });
      return false;
    }
    await refetch();
    toast({
      title: locked
        ? t("delivery.team.savedLocked", {
            count: memberCount,
            category: t(category.labelKey),
            mode: modeLabel(mode),
          })
        : t("delivery.team.saved"),
      action: { label: t("delivery.settings.undo"), onSelect: () => void undo(category) },
      durationMs: UNDO_WINDOW_MS,
    });
    return true;
  };

  return { busy, save };
}
