import type { DashboardStatTone } from "@cosmicdrift/kumiko-types/screen";

export type HomeStatusStat = {
  readonly value: number | undefined;
  readonly tone: DashboardStatTone | undefined;
  /** Already translated; the caller prefers `narrowLabel` over `label`. */
  readonly label: string;
  /** The label already states the number (a `{count}` plural form), so it stands alone. */
  readonly labelHasCount?: boolean;
};

export type HomeStatus = {
  readonly tone: "negative" | "warn" | "ok";
  readonly parts: readonly string[];
};

function isAlarming(stat: HomeStatusStat): stat is HomeStatusStat & {
  readonly value: number;
  readonly tone: "warn" | "negative";
} {
  return (
    stat.value !== undefined && stat.value > 0 && (stat.tone === "warn" || stat.tone === "negative")
  );
}

/** Worst tone over the stats that have something to report; "negative" beats "warn". */
export function homeStatusOf(stats: readonly HomeStatusStat[]): HomeStatus {
  const alarming = stats.filter(isAlarming);
  const tone = alarming.some((stat) => stat.tone === "negative")
    ? "negative"
    : alarming.length > 0
      ? "warn"
      : "ok";
  return {
    tone,
    parts: alarming.map((stat) =>
      stat.labelHasCount === true ? stat.label : `${stat.value} ${stat.label}`,
    ),
  };
}
