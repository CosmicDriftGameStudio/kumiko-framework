import type { ReactNode } from "react";

/** Muted note under a list (e.g. "Source: archive, 240 titles"); `text` is already translated. */
export function ListFootnote({ text }: { readonly text: string }): ReactNode {
  return (
    <p data-testid="list-footnote" className="m-0 text-xs text-muted-foreground">
      {text}
    </p>
  );
}
