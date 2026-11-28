import type { ReactNode } from "react";
import type { KeyValueListProps } from "../../index.ts";
import { cn } from "../lib/cn.ts";
import { CopyButton } from "./share-actions.tsx";

export function DefaultKeyValueList({ rows }: KeyValueListProps): ReactNode {
  return (
    // Capped width: on a wide banner the value would otherwise sit far away from its label.
    <dl className="flex w-full max-w-md flex-col">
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
