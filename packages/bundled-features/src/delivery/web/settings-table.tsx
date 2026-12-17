import { usePrimitives } from "@cosmicdrift/kumiko-renderer";
import type { ReactNode } from "react";

/** A card whose tinted head row names the group and, from `md` up, the columns. Rows bring their own padding. */
export function TableSection({
  title,
  columns,
  grid,
  children,
}: {
  readonly title: string;
  readonly columns: readonly string[];
  readonly grid: string;
  readonly children: ReactNode;
}): ReactNode {
  const { Card } = usePrimitives();
  const header = (
    <div
      className={`border-b bg-muted/40 px-4 py-2 text-sm text-muted-foreground md:grid md:gap-x-4 ${grid}`}
    >
      <span>{title}</span>
      {columns.map((column) => (
        <span key={column} className="hidden md:block" aria-hidden="true">
          {column}
        </span>
      ))}
    </div>
  );
  return (
    <Card options={{ padded: false, radius: "lg" }} slots={{ header }}>
      <div className="flex flex-col">{children}</div>
    </Card>
  );
}

export function TableRow({
  grid,
  children,
}: {
  readonly grid: string;
  readonly children: ReactNode;
}): ReactNode {
  return (
    <div
      className={`grid gap-3 border-t border-border px-4 py-3 first:border-t-0 md:items-center md:gap-x-4 ${grid}`}
    >
      {children}
    </div>
  );
}
