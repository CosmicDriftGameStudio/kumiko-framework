import type {
  ConfigCascadeLevel,
  ConfigScope,
  ConfigValueSource,
} from "@cosmicdrift/kumiko-framework/engine";

export const CONFIG_SOURCE_LABEL_KEY: Readonly<Record<ConfigValueSource, string>> = {
  "user-row": "kumiko.config.source.user",
  "tenant-row": "kumiko.config.source.tenant",
  "system-row": "kumiko.config.source.system",
  "app-override": "kumiko.config.source.appOverride",
  computed: "kumiko.config.source.computed",
  default: "kumiko.config.source.default",
  missing: "kumiko.config.source.missing",
};

// Fallback order of the cascade, most specific source first; a non-operator screen
// must not see the sources after its own scope.
const SOURCE_ORDER: readonly ConfigValueSource[] = [
  "user-row",
  "tenant-row",
  "system-row",
  "app-override",
  "computed",
  "default",
  "missing",
];

export function scopeToSource(scope: ConfigScope): ConfigValueSource {
  if (scope === "user") return "user-row";
  if (scope === "tenant") return "tenant-row";
  return "system-row";
}

function isAboveScope(source: ConfigValueSource, screenScope: ConfigScope): boolean {
  return SOURCE_ORDER.indexOf(source) > SOURCE_ORDER.indexOf(scopeToSource(screenScope));
}

/** The source a badge names: operator sources above a non-system screen's scope read as the neutral default. A missing value stays visible. */
export function badgeSourceFor(
  source: ConfigValueSource,
  screenScope: ConfigScope | undefined,
): ConfigValueSource {
  const collapses =
    screenScope !== undefined &&
    screenScope !== "system" &&
    source !== "missing" &&
    isAboveScope(source, screenScope);
  return collapses ? "default" : source;
}

export type CascadeDisplayLevel = {
  readonly level: ConfigCascadeLevel;
  readonly badgeSource: ConfigValueSource;
};

/** System screens see the full cascade; others see their own levels plus one neutral "Default" row for everything above. */
export function toDisplayLevels(
  levels: readonly ConfigCascadeLevel[],
  screenScope: ConfigScope,
): readonly CascadeDisplayLevel[] {
  if (screenScope === "system")
    return levels.map((level) => ({ level, badgeSource: level.source }));
  const own = levels.filter((level) => !isAboveScope(level.source, screenScope));
  const higher = levels.filter((level) => isAboveScope(level.source, screenScope));
  // The active higher level is what the user effectively receives, else the declared default/missing one.
  const fallback =
    higher.find((level) => level.isActive) ??
    higher.find((level) => level.source === "default" || level.source === "missing");
  const rows = own.map((level) => ({ level, badgeSource: level.source }));
  return fallback === undefined ? rows : [...rows, { level: fallback, badgeSource: "default" }];
}

export const OWN_LEVEL_ORIGIN_KEY: Readonly<Record<ConfigScope, string>> = {
  tenant: "kumiko.config.cascade.origin.tenant",
  user: "kumiko.config.cascade.origin.user",
  system: "kumiko.config.cascade.origin.system",
};

// A missing or empty default reads as "Default is ." — the clause is dropped instead.
export const OWN_LEVEL_ORIGIN_NO_DEFAULT_KEY: Readonly<Record<ConfigScope, string>> = {
  tenant: "kumiko.config.cascade.originNoDefault.tenant",
  user: "kumiko.config.cascade.originNoDefault.user",
  system: "kumiko.config.cascade.originNoDefault.system",
};

export type CascadeReading = {
  readonly displayLevels: readonly CascadeDisplayLevel[];
  readonly active: CascadeDisplayLevel | undefined;
  /** The active level is a value of the screen's own scope. */
  readonly hasOverride: boolean;
  readonly isUnset: boolean;
  /** The value the field falls back to on reset: the next level below the active one that holds a value. */
  readonly fallbackLevel: ConfigCascadeLevel | undefined;
  readonly showsLevels: boolean;
  /** A cleared text field is stored as "" on its level; resetting that to an empty default changes nothing. */
  readonly isClearedOverride: boolean;
};

export function readCascade(
  levels: readonly ConfigCascadeLevel[],
  screenScope: ConfigScope,
): CascadeReading {
  const displayLevels = toDisplayLevels(levels, screenScope);
  const active = displayLevels.find((display) => display.level.isActive);
  const hasOverride = active?.level.source === scopeToSource(screenScope);
  // Expandable only with extra information: an own override (reset) or more than one valued level.
  // Empty levels do not count, else a field showing only its default would repeat its own trigger.
  const valuedCount = displayLevels.filter((display) => display.level.hasValue).length;
  const expandable = hasOverride || valuedCount > 1;
  const activeIndex = active === undefined ? -1 : displayLevels.indexOf(active);
  const fallbackLevel = displayLevels
    .slice(activeIndex + 1)
    .find((display) => display.level.hasValue)?.level;
  return {
    displayLevels,
    active,
    hasOverride,
    isUnset: active === undefined || !active.level.hasValue,
    fallbackLevel,
    showsLevels: expandable && (levels.length > 2 || screenScope === "system"),
    isClearedOverride:
      active?.level.value === "" &&
      (fallbackLevel?.value === undefined || fallbackLevel.value === ""),
  };
}
