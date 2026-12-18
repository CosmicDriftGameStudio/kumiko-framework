import {
  type DeliveryMode,
  isWeaker,
  strongerMode,
  WHEN_UNREAD_WAIT_MINUTES,
} from "@cosmicdrift/kumiko-types/notification-settings";

export const WHEN_UNREAD_WAIT_MS = WHEN_UNREAD_WAIT_MINUTES * 60_000;

export function weakestMode(modes: readonly DeliveryMode[]): DeliveryMode | undefined {
  let weakest: DeliveryMode | undefined;
  for (const mode of modes) {
    if (weakest === undefined || isWeaker(mode, weakest)) weakest = mode;
  }
  return weakest;
}

export type TeamDefault = { readonly mode: DeliveryMode; readonly locked: boolean };

export function modeOfPreference(row: {
  readonly enabled: boolean;
  readonly onlyUnread: boolean;
  readonly collected: boolean;
}): DeliveryMode {
  if (!row.enabled) return "never";
  if (row.collected) return "collected";
  return row.onlyUnread ? "when-unread" : "immediate";
}

export function preferenceFieldsOfMode(mode: DeliveryMode): {
  readonly enabled: boolean;
  readonly onlyUnread: boolean;
  readonly collected: boolean;
} {
  return {
    enabled: mode !== "never",
    onlyUnread: mode === "when-unread",
    collected: mode === "collected",
  };
}

// Own choice, else the team default, else the catalog; a locked default is a floor under the own choice.
export function effectiveDeliveryMode(args: {
  readonly own: DeliveryMode | undefined;
  readonly teamDefault: TeamDefault | undefined;
  readonly catalog: DeliveryMode;
}): DeliveryMode {
  const { own, teamDefault, catalog } = args;
  if (teamDefault?.locked === true) {
    return own === undefined ? teamDefault.mode : strongerMode(teamDefault.mode, own);
  }
  return own ?? teamDefault?.mode ?? catalog;
}
