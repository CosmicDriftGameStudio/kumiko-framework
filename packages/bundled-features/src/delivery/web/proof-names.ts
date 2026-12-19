// String-only names of the proof detail page and its list filter: safe for client bundles.

export const PROOF_DETAIL_QUERY = "delivery:query:proof-detail" as const;
export const PROOF_DETAIL_SCREEN_ID = "delivery-proof-detail" as const;
export const PROOF_PRINT_ACTION = "delivery:print-proof" as const;

// Value of the result chip "Nicht angekommen": a group of states, not one stored status.
export const PROOF_STATUS_FILTER_NOT_ARRIVED = "notArrived" as const;

// Client renderer of the mail text: line breaks kept, never a link.
export const PROOF_TEXT_CELL_COMPONENT = "DeliveryProofTextCell" as const;

// Client renderer of a sentence the server only names: it reads a `ProofNote` and writes it in the
// reader's language (the server declares English only).
export const PROOF_NOTE_CELL_COMPONENT = "DeliveryProofNoteCell" as const;

// `params` are literal values (a name, a date), `keyParams` are i18n keys the client translates first.
export type ProofNote = {
  readonly key: string;
  readonly params?: Readonly<Record<string, string>>;
  readonly keyParams?: Readonly<Record<string, string>>;
  // An https address the sentence links to, and whether it is shown as a quiet side note.
  readonly href?: string;
  readonly muted?: boolean;
};
