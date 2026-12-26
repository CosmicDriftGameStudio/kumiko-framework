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

export function NoteText({ note }: { readonly note: ProofNote }): ReactNode {
  const t = useTranslation();
  const translatedParams = Object.fromEntries(
    Object.entries(note.keyParams ?? {}).map(([name, key]) => [name, translateOrRaw(t, key, key)]),
  );
  const text = t(note.key, { ...note.params, ...translatedParams });
  const body =
    note.href === undefined ? (
      text
    ) : (
      <a href={note.href} className="underline" rel="noopener noreferrer">
        {text}
      </a>
    );
  return note.muted === true ? <span className="text-muted-foreground">{body}</span> : body;
}

/** One note, or the list of notes of a log row, each on its own line. */
export function DeliveryProofNoteCell({ value }: ColumnRendererProps): ReactNode {
  if (isProofNote(value)) return <NoteText note={value} />;
  if (!Array.isArray(value)) return null;
  return (
    <span className="flex flex-col">
      {value.filter(isProofNote).map((note) => (
        <span key={note.key}>
          <NoteText note={note} />
        </span>
      ))}
    </span>
  );
}
