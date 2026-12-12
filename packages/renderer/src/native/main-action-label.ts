export type MainActionLabelContext = {
  /** Title of the sheet or page the action sits on. */
  readonly title: string;
  /** Translated "Save", spoken instead of a label that only repeats the title. */
  readonly saveLabel: string;
};

const normalized = (text: string): string => text.trim().toLowerCase();

/** The check mark of a form's bar: the action's own label, unless that just says the title again. */
export function mainActionLabelOf(
  action: { readonly label: string; readonly destructive?: boolean },
  { title, saveLabel }: MainActionLabelContext,
): string {
  const repeatsTitle = normalized(action.label) === normalized(title);
  return repeatsTitle && action.destructive !== true ? saveLabel : action.label;
}
