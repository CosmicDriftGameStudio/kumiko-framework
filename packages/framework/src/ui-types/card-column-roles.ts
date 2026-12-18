export const CARD_META_MAX = 3;

export type CardRoleColumn = {
  readonly field: string;
  readonly highlighted?: boolean;
  readonly type?: string;
  readonly renderer?: unknown;
  readonly hideOnNarrow?: boolean;
  readonly narrowInline?: boolean;
  readonly cardBadge?: boolean;
  /** Author-declared card title; wins over the heuristic and over `highlighted`. */
  readonly cardTitle?: boolean;
  /** Author-declared time column of the card. */
  readonly cardTime?: boolean;
  /** Author-declared person column: its text gives the monogram avatar of an iPhone row. */
  readonly cardAvatar?: boolean;
  /** Author-declared symbol column: its value, mapped to a symbol key, is the icon of an iPhone row. */
  readonly cardSymbol?: Readonly<Record<string, string>>;
  readonly fileDisplay?: { readonly kind: string };
  /** A "to do" hint column: never the default card title. */
  readonly hint?: unknown;
  /** Leads the card like a hint column; covers computed columns, which need a renderer and so cannot take `hint`. */
  readonly emphasis?: boolean;
};

export type CardColumnRoles<C extends CardRoleColumn> = {
  readonly image: C | undefined;
  /** The "to do" sentence shown above the title. */
  readonly lead: C | undefined;
  readonly title: C | undefined;
  readonly status: C | undefined;
  readonly meta: readonly C[];
  /** Pointer to the time column; it also stays in `meta`, so the web card is unchanged. */
  readonly time?: C;
  /** Pointer to the column the iPhone row draws as a monogram avatar; it also keeps its place among title and meta. */
  readonly avatar?: C;
  /** Pointer to the column whose value picks the row's symbol; unlike the avatar column it leaves the meta lines. */
  readonly symbol?: C;
};

// An explicit `{ format: "image" | "file" }` renderer wins over the field type, the
// same precedence as the list view model's file display.
export function cardFileDisplayKind(
  type: string | undefined,
  renderer: unknown,
): "image" | "file" | undefined {
  if (typeof renderer === "object" && renderer !== null && "format" in renderer) {
    if (renderer.format === "image") return "image";
    if (renderer.format === "file") return "file";
  }
  if (type === "image" || type === "images") return "image";
  if (type === "file" || type === "files") return "file";
  return undefined;
}

// A reference cell links the target's file only when that file is unambiguous: one
// single-file field and no multi-file field beside it. Shared with the boot validator.
export function referencedFileFieldOf(
  entity: { readonly fields: Readonly<Record<string, { readonly type: string }>> } | undefined,
): string | undefined {
  const fileFields = Object.entries(entity?.fields ?? {}).filter(
    ([, field]) => field.type === "file" || field.type === "files",
  );
  const [only] = fileFields;
  return fileFields.length === 1 && only?.[1].type === "file" ? only[0] : undefined;
}

function isTimeColumn(col: CardRoleColumn): boolean {
  if (col.type === "timestamp" || col.type === "date" || col.type === "locatedTimestamp") {
    return true;
  }
  return (
    typeof col.renderer === "object" &&
    col.renderer !== null &&
    "format" in col.renderer &&
    col.renderer.format === "relativeTime"
  );
}

// One rule for the narrow-layout list card, shared by the renderer and the
// boot validator so the validator counts exactly what the card would draw.
// The first image column is the card's leading preview, neither title nor meta.
export function cardColumnRoles<C extends CardRoleColumn>(
  columns: readonly C[],
): CardColumnRoles<C> {
  const isImage = (col: C): boolean => col.fileDisplay?.kind === "image";
  const image = columns.find((col) => isImage(col) && col.hideOnNarrow !== true);
  // A narrow-hidden image must not turn into the title just because it is not the preview.
  const textColumns = columns.filter(
    (col) => col !== image && !(isImage(col) && col.hideOnNarrow === true),
  );
  // A column the phone hides cannot be the card title.
  const titleCandidates = textColumns.filter((col) => col.hideOnNarrow !== true);
  const isLeadCandidate = (col: C): boolean => col.hint !== undefined || col.emphasis === true;
  const title =
    titleCandidates.find((col) => col.cardTitle === true) ??
    titleCandidates.find((col) => col.highlighted === true) ??
    titleCandidates.find((col) => !isLeadCandidate(col)) ??
    titleCandidates[0];
  const status =
    textColumns.find(
      (col) => col !== title && col.cardBadge === true && col.hideOnNarrow !== true,
    ) ??
    textColumns.find(
      (col) =>
        col !== title &&
        col.type === "select" &&
        col.renderer === undefined &&
        col.hideOnNarrow !== true,
    );
  const lead = textColumns.find(
    (col) => col !== title && col !== status && isLeadCandidate(col) && col.hideOnNarrow !== true,
  );
  const symbol = columns.find((col) => col.cardSymbol !== undefined);
  const meta = textColumns.filter(
    (col) =>
      col !== title &&
      col !== status &&
      col !== lead &&
      col !== symbol &&
      col.hideOnNarrow !== true,
  );
  const time = meta.find((col) => col.cardTime === true) ?? meta.find((col) => isTimeColumn(col));
  const avatar = columns.find((col) => col.cardAvatar === true);
  return {
    image,
    lead,
    title,
    status,
    meta,
    time,
    ...(avatar !== undefined && { avatar }),
    ...(symbol !== undefined && { symbol }),
  };
}

// A run of consecutive `narrowInline` columns shares one line; every other column has its own.
export function cardMetaLines<C extends CardRoleColumn>(
  meta: readonly C[],
): readonly (readonly C[])[] {
  const lines: C[][] = [];
  let previousWasInline = false;
  for (const col of meta) {
    const inline = col.narrowInline === true;
    const last = lines[lines.length - 1];
    if (inline && previousWasInline && last !== undefined) last.push(col);
    else lines.push([col]);
    previousWasInline = inline;
  }
  return lines;
}
