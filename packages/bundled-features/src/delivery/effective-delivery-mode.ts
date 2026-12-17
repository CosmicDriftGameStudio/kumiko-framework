export const DELIVERY_MODES = ["immediate", "when-unread", "never"] as const;
export type DeliveryMode = (typeof DELIVERY_MODES)[number];

export const WHEN_UNREAD_WAIT_MINUTES = 15;
export const WHEN_UNREAD_WAIT_MS = WHEN_UNREAD_WAIT_MINUTES * 60_000;

const STRENGTH: Readonly<Record<DeliveryMode, number>> = {
  never: 0,
  "when-unread": 1,
  immediate: 2,
};

export function isDeliveryMode(value: unknown): value is DeliveryMode {
  return DELIVERY_MODES.some((mode) => mode === value);
}

export function strongerMode(a: DeliveryMode, b: DeliveryMode): DeliveryMode {
  return STRENGTH[a] >= STRENGTH[b] ? a : b;
}

export function weakestMode(modes: readonly DeliveryMode[]): DeliveryMode | undefined {
  let weakest: DeliveryMode | undefined;
  for (const mode of modes) {
    if (weakest === undefined || STRENGTH[mode] < STRENGTH[weakest]) weakest = mode;
  }
  return weakest;
}

export type TeamDefault = { readonly mode: DeliveryMode; readonly locked: boolean };

export function modeOfPreference(row: {
  readonly enabled: boolean;
  readonly onlyUnread: boolean;
}): DeliveryMode {
  if (!row.enabled) return "never";
  return row.onlyUnread ? "when-unread" : "immediate";
}

export function preferenceFieldsOfMode(mode: DeliveryMode): {
  readonly enabled: boolean;
  readonly onlyUnread: boolean;
} {
  return { enabled: mode !== "never", onlyUnread: mode === "when-unread" };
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
