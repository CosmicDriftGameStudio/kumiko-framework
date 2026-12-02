import type { ReactNode } from "react";
import type { KeyValueListProps } from "../../index.ts";
import { cn } from "../lib/cn.ts";
import { CopyButton } from "./share-actions.tsx";

export function DefaultKeyValueList({ rows, fullWidth, valueAlign }: KeyValueListProps): ReactNode {
  if (valueAlign === "start") {
    // Label column sized to the longest label, values left-aligned next to it; `contents` keeps
    // the rows as grid cells of the one shared grid so every value starts at the same x.
    return (
      <dl
        data-value-align="start"
        className="grid w-full grid-cols-[max-content_minmax(0,1fr)] gap-x-6 gap-y-2 text-sm"
      >
        {rows.map((row) => (
          <div key={row.key} className="contents">
            <dt className="text-muted-foreground">{row.label}</dt>
            <dd className="flex min-w-0 items-baseline gap-2 text-left">
              <span className="min-w-0 break-words">{row.value}</span>
              {row.copyable !== undefined && (
                <CopyButton
                  text={row.value}
                  label={row.copyable.label}
                  copiedLabel={row.copyable.copiedLabel}
                  variant="secondary"
                  className="min-h-8"
                  testId={`key-value-copy-${row.key}`}
                />
              )}
            </dd>
          </div>
        ))}
      </dl>
    );
  }
  return (
    // Capped width by default: on a wide banner the value would otherwise sit far away from its label.
    <dl className={cn("flex w-full flex-col", fullWidth !== true && "max-w-md")}>
      {rows.map((row) => (
        <div
          key={row.key}
          {...(row.emphasize === true && { "data-emphasize": "" })}
          className={cn(
            "flex items-baseline justify-between gap-4 py-1.5 text-sm",
            row.emphasize === true && "mt-1 border-t pt-2.5 font-semibold",
          )}
        >
          <dt className={cn(row.emphasize !== true && "text-muted-foreground")}>{row.label}</dt>
          <dd className="flex items-center justify-end gap-2 text-right tabular-nums">
            {row.value}
            {row.copyable !== undefined && (
              <CopyButton
                text={row.value}
                label={row.copyable.label}
                copiedLabel={row.copyable.copiedLabel}
                variant="secondary"
                className="min-h-8"
                testId={`key-value-copy-${row.key}`}
              />
            )}
          </dd>
        </div>
      ))}
    </dl>
  );
}
