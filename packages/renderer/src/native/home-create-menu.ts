import type { SFSymbol } from "sf-symbols-typescript";
import type { FabTarget } from "./fab.tsx";
import type { HeaderButtonSpec } from "./header-bridge.ts";
import type { HomeListTarget } from "./home-lists.ts";

function blockOf(
  cap: string | undefined,
  reasonOf: (capName: string) => string | undefined,
): { readonly disabled: true; readonly subtitle: string } | undefined {
  const reason = cap === undefined ? undefined : reasonOf(cap);
  return reason === undefined ? undefined : { disabled: true, subtitle: reason };
}

/** The start page's plus: one menu entry per list that can create a record, with the symbol of its menu entry; none, no plus. */
export function createMenuButtonOf(
  targets: readonly HomeListTarget[],
  translate: (key: string) => string,
  menuLabel: string,
  open: (createScreenId: string) => void,
  symbolFor: (iconKey: string) => SFSymbol | undefined = () => undefined,
  /** Why a create is blocked, when its cap is full; the entry is then disabled and shows it as subtitle. */
  capBlockReason: (capName: string) => string | undefined = () => undefined,
): HeaderButtonSpec | undefined {
  const seen = new Set<string>();
  const named = targets.flatMap((target) => {
    const symbol = target.entry.icon === undefined ? undefined : symbolFor(target.entry.icon);
    return target.creates.flatMap((create) => {
      if (seen.has(create.screenId)) return [];
      seen.add(create.screenId);
      return [
        {
          key: `create:${create.screenId}`,
          label: create.label === undefined ? target.entry.label : translate(create.label),
          ...(symbol !== undefined && { symbol }),
          ...(target.entry.icon !== undefined && { iconKey: target.entry.icon }),
          ...(target.section !== undefined && { section: target.section }),
          listName: target.entry.label,
          ...blockOf(create.createCap, capBlockReason),
          onPress: () => open(create.screenId),
        },
      ];
    });
  });
  // Equal labels (two "New rule" in different lists) are told apart by the list they belong to.
  const labelCount = new Map<string, number>();
  for (const { label } of named) labelCount.set(label, (labelCount.get(label) ?? 0) + 1);
  const entries = named.map(({ listName, ...entry }) =>
    (labelCount.get(entry.label) ?? 0) > 1
      ? {
          ...entry,
          subtitle: entry.subtitle === undefined ? listName : `${listName} · ${entry.subtitle}`,
        }
      : entry,
  );
  return entries.length === 0
    ? undefined
    : { key: "create", label: menuLabel, symbol: "plus", menu: entries, onPress: () => {} };
}

/** An app's own entry of the start page's plus; `label` is an i18n key or plain text. */
export type HomeCreateEntry = {
  readonly screenId: string;
  readonly label: string;
  readonly iconKey?: string;
};

/** The start page's plus from the app's own entries instead of the lists: none, no plus; one, a plain button that opens it. */
export function createButtonFromEntries(
  entries: readonly HomeCreateEntry[],
  translate: (key: string) => string,
  menuLabel: string,
  open: (screenId: string) => void,
  symbolFor: (iconKey: string) => SFSymbol | undefined = () => undefined,
): HeaderButtonSpec | undefined {
  const [only, ...more] = entries;
  if (only === undefined) return undefined;
  if (more.length === 0) {
    return {
      key: `create:${only.screenId}`,
      label: translate(only.label),
      symbol: "plus",
      ...(only.iconKey !== undefined && { iconKey: only.iconKey }),
      onPress: () => open(only.screenId),
    };
  }
  const menu = entries.map((entry) => {
    const symbol = entry.iconKey === undefined ? undefined : symbolFor(entry.iconKey);
    return {
      key: `create:${entry.screenId}`,
      label: translate(entry.label),
      ...(symbol !== undefined && { symbol }),
      ...(entry.iconKey !== undefined && { iconKey: entry.iconKey }),
      onPress: () => open(entry.screenId),
    };
  });
  return { key: "create", label: menuLabel, symbol: "plus", menu, onPress: () => {} };
}

/** The floating button's targets: the plus menu's entries, or the button itself when it opens one screen directly. */
export function createFabTargetsOf(button: HeaderButtonSpec | undefined): readonly FabTarget[] {
  if (button !== undefined && button.menu === undefined) {
    return [
      { key: button.key, label: button.label, iconKey: button.iconKey, onPress: button.onPress },
    ];
  }
  return (button?.menu ?? []).map((entry) => ({
    key: entry.key,
    label: entry.label,
    subtitle: entry.subtitle,
    iconKey: entry.iconKey,
    section: entry.section,
    disabled: entry.disabled,
    onPress: entry.onPress,
  }));
}
