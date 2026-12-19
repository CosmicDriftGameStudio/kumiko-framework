// A sentence of the proof page or the log that the server only names (`ProofNote`): written here in the
// reader's language, because the server declares English only.

import { type ColumnRendererProps, useTranslation } from "@cosmicdrift/kumiko-renderer";
import type { ReactNode } from "react";
import { translateOrRaw } from "../../shared/web/index.ts";
import type { ProofNote } from "./proof-names.ts";

function isProofNote(value: unknown): value is ProofNote {
  return (
    typeof value === "object" && value !== null && typeof Reflect.get(value, "key") === "string"
  );
}

export function DeliveryProofNoteCell({ value }: ColumnRendererProps): ReactNode {
  const t = useTranslation();
  if (!isProofNote(value)) return null;
  const translatedParams = Object.fromEntries(
    Object.entries(value.keyParams ?? {}).map(([name, key]) => [name, translateOrRaw(t, key, key)]),
  );
  const text = t(value.key, { ...value.params, ...translatedParams });
  const body =
    value.href === undefined ? (
      text
    ) : (
      <a href={value.href} className="underline" rel="noopener noreferrer">
        {text}
      </a>
    );
  return value.muted === true ? <span className="text-muted-foreground">{body}</span> : body;
}
