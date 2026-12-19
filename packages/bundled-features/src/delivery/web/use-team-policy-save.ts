import { dispatcherErrorText, useDispatcher, useTranslation } from "@cosmicdrift/kumiko-renderer";
import { useToast } from "@cosmicdrift/kumiko-renderer/web";
import type { DeliveryMode } from "@cosmicdrift/kumiko-types/notification-settings";
import { useState } from "react";
import { DeliveryChannels, DeliveryHandlers } from "./public-names.ts";
import { useCategoryModeLabel, writableTeamMode } from "./settings-controls.tsx";
import type { TeamSettingsCategory } from "./settings-types.ts";
import { useRoleLabel } from "./team-role-label.ts";
import { UNDO_WINDOW_MS } from "./use-notification-preference-save.ts";

/** Saves a team default and offers to take it back: undo restores the former default with its lock, or removes it when there was none. */
export function useTeamPolicySave({
  memberCount,
  role,
  refetch,
}: {
  readonly memberCount: number;
  /** Empty: the default for everyone. */
  readonly role: string;
  readonly refetch: () => Promise<void>;
}): {
  readonly busy: ReadonlySet<string>;
  readonly save: (
    category: TeamSettingsCategory,
    mode: DeliveryMode,
    locked: boolean,
  ) => Promise<boolean>;
  /** Takes a role's own default away, so the role gets the default for everyone again. */
  readonly resetToAll: (category: TeamSettingsCategory) => Promise<boolean>;
} {
  const t = useTranslation();
  const dispatcher = useDispatcher();
  const { toast } = useToast();
  const modeLabel = useCategoryModeLabel();
  const roleLabel = useRoleLabel();
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set());

  const write = (category: string, mode: DeliveryMode | null, locked: boolean) =>
    dispatcher.write(DeliveryHandlers.setPolicy, {
      category,
      channel: DeliveryChannels.email,
      mode,
      locked,
      role,
    });

  // The row stays locked until it shows the stored value; a click before that would write the old one back.
  const writeLocked = async (
    category: string,
    mode: DeliveryMode | null,
    locked: boolean,
  ): ReturnType<typeof write> => {
    setBusy((current) => new Set([...current, category]));
    try {
      const result = await write(category, mode, locked);
      if (result.isSuccess) await refetch();
      return result;
    } finally {
      setBusy((current) => new Set([...current].filter((entry) => entry !== category)));
    }
  };

  const undo = async (category: TeamSettingsCategory): Promise<void> => {
    const former = category.policy;
    const result = await writeLocked(
      category.category,
      former === null ? null : writableTeamMode(category, former.mode),
      former?.locked ?? false,
    );
    if (!result.isSuccess) {
      toast({
        title: t("delivery.settings.undoFailedTitle"),
        description: dispatcherErrorText(result.error, t),
        variant: "bad",
      });
      return;
    }
    toast({ title: t("delivery.settings.undone") });
  };

  const save = async (
    category: TeamSettingsCategory,
    mode: DeliveryMode,
    locked: boolean,
  ): Promise<boolean> => {
    const result = await writeLocked(category.category, mode, locked);
    if (!result.isSuccess) {
      toast({
        title: t("delivery.settings.saveFailedTitle"),
        description: dispatcherErrorText(result.error, t),
        variant: "bad",
      });
      return false;
    }
    const params = {
      count: memberCount,
      role: roleLabel(role),
      category: t(category.labelKey),
      mode: modeLabel(category, mode),
    };
    const savedKey =
      role === ""
        ? locked
          ? "delivery.team.savedLocked"
          : "delivery.team.saved"
        : locked
          ? "delivery.team.savedRoleLocked"
          : "delivery.team.savedRole";
    toast({
      title: t(savedKey, params),
      action: { label: t("delivery.settings.undo"), onSelect: () => void undo(category) },
      durationMs: UNDO_WINDOW_MS,
    });
    return true;
  };

  const resetToAll = async (category: TeamSettingsCategory): Promise<boolean> => {
    const result = await writeLocked(category.category, null, false);
    if (!result.isSuccess) {
      toast({
        title: t("delivery.settings.saveFailedTitle"),
        description: dispatcherErrorText(result.error, t),
        variant: "bad",
      });
      return false;
    }
    toast({
      title: t("delivery.team.resetToAllDone", { role: roleLabel(role), count: memberCount }),
      ...(memberCount > 0 && {
        action: { label: t("delivery.settings.undo"), onSelect: () => void undo(category) },
      }),
      durationMs: UNDO_WINDOW_MS,
    });
    return true;
  };

  return { busy, save, resetToAll };
}
