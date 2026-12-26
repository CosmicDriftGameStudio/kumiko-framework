import { usePrimitives } from "@cosmicdrift/kumiko-renderer";
import type { ReactNode } from "react";

/** A card whose head row names the group and, from `md` up, the columns. Rows bring their own padding. */
export function TableSection({
  title,
  subtitle,
  columns,
  grid,
  children,
}: {
  readonly title: string;
  readonly subtitle?: string;
  readonly columns: readonly string[];
  readonly grid: string;
  readonly children: ReactNode;
}): ReactNode {
  const { Card, Heading, Text } = usePrimitives();
  const header = (
    <div
      className={`border-b px-4 py-3 text-sm text-muted-foreground md:grid md:items-end md:gap-x-4 ${grid}`}
    >
      <div className="flex flex-col">
        <Heading variant="group">{title}</Heading>
        {subtitle !== undefined && <Text variant="muted">{subtitle}</Text>}
      </div>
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
