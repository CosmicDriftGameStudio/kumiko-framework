import { usePrimitives } from "@cosmicdrift/kumiko-renderer";
import type { ReactNode } from "react";

/** Side panel of an order or a cancellation: scrolling content, the deciding buttons pinned below. */
export function BillingSheet({
  onOpenChange,
  title,
  testId,
  footer,
  children,
}: {
  readonly onOpenChange: (open: boolean) => void;
  readonly title: string;
  readonly testId: string;
  readonly footer: ReactNode;
  readonly children: ReactNode;
}): ReactNode {
  const { Drawer } = usePrimitives();
  return (
    <Drawer open onOpenChange={onOpenChange} title={title} testId={testId}>
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-6">{children}</div>
      <div className="flex flex-wrap items-center justify-end gap-2 border-t p-4">{footer}</div>
    </Drawer>
  );
}
