import type { ConfigScope, ConfigValueSource } from "@cosmicdrift/kumiko-framework/engine";
import type { ReactNode } from "react";
import { badgeSourceFor, CONFIG_SOURCE_LABEL_KEY } from "../../headless/config-cascade-levels.ts";
import { useTranslation } from "../../index.ts";
import { cn } from "../lib/cn.ts";

// Two states only: set on a scope row (accent) vs. inherited/default (neutral);
// a missing value is the one status colour.
const ROW_SOURCES: ReadonlySet<ConfigValueSource> = new Set([
  "user-row",
  "tenant-row",
  "system-row",
]);

function badgeToneClass(source: ConfigValueSource): string {
  if (source === "missing") return "bg-status-bad-surface text-status-bad";
  return ROW_SOURCES.has(source) ? "bg-primary/10 text-primary" : "bg-muted text-muted-foreground";
}

export function ConfigSourceBadge({
  source,
  screenScope,
}: {
  readonly source: ConfigValueSource;
  readonly screenScope?: ConfigScope;
}): ReactNode {
  const t = useTranslation();
  const effective = badgeSourceFor(source, screenScope);

  return (
    <span
      data-testid="config-source-badge"
      className={cn(
        "ml-1.5 inline-flex items-center whitespace-nowrap rounded px-1.5 text-[11px] font-medium leading-[18px]",
        badgeToneClass(effective),
      )}
    >
      {t(CONFIG_SOURCE_LABEL_KEY[effective])}
    </span>
  );
}
