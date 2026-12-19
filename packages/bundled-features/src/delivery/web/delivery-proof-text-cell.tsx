// The text of a mail in a proof: plain text with its line breaks, shown as written and never as a link.

import type { ColumnRendererProps } from "@cosmicdrift/kumiko-renderer";
import type { ReactNode } from "react";

export function DeliveryProofTextCell({ value }: ColumnRendererProps): ReactNode {
  if (typeof value !== "string" || value === "") return null;
  return <span className="block whitespace-pre-wrap break-words">{value}</span>;
}
