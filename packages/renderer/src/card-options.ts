import type { IconKey } from "@cosmicdrift/kumiko-framework/ui-types";

/** Card-Options — Verhalten/Optik, ebenfalls additiv erweiterbar. */
export type CardOptions = {
  /** Body-Padding (px-6 py-6). false = randlos (Tabelle/eigene Tiles). Default true. */
  readonly padded?: boolean;
  /** Eckenradius. Default "xl" (= Entity-Card). */
  readonly radius?: "lg" | "xl";
  /** true drops the drop shadow, everything else stays. Default false. */
  readonly flat?: boolean;
  /** Separates the footer with `border-t` and `bg-muted/30`. Defaults to true. */
  readonly footerBordered?: boolean;
  /** Footer horizontal padding. false = none, so footer content aligns with the card edge. Default true. */
  readonly footerInset?: boolean;
  /** Joins the ancestor fillHeight flex chain — a tabs-mode
   *  relatedList table sizing to the panel instead of the page — instead of
   *  normal document-flow height. Default false. */
  readonly fillHeight?: boolean;
  /** false drops border, background, shadow and radius but keeps padding and
   *  header slots — a panel inside a host surface such as a tab panel. Default true. */
  readonly framed?: boolean;
  /** The card is the whole screen body (secretMint reveal and done phase):
   *  no frame, the shared screen insets and width of form screens, children
   *  stacked with a gap. Without it such a screen sits raw against the
   *  shell edge. Default false. */
  readonly screenBody?: boolean;
  /** "inline": title and subtitle on one baseline row at 16px inset, compact padding (the board's side panel). Default "stacked". */
  readonly headerLayout?: "stacked" | "inline";
  /** "label": the title is a small uppercase muted label. Default "heading". */
  readonly titleStyle?: "heading" | "label";
  /** flush: px-0 pt-1 pb-2 (embedded list header). Default "default". */
  readonly headerPadding?: "default" | "flush";
  /** Icon left of the title; without a title it is not drawn. */
  readonly titleIcon?: IconKey;
  /** false hides the title below `sm` (the actions and subtitle stay). Default shown. */
  readonly titleOnNarrow?: false;
};
