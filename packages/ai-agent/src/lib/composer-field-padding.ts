// @runtime client
// One class per action count (each icon is 2rem wide) so typed text never runs under the icons, also at 390px.
const FIELD_END_PADDING_CLASSES = [
  "[&_textarea]:pr-3",
  "[&_textarea]:pr-12",
  "[&_textarea]:pr-20",
  "[&_textarea]:pr-28",
  "[&_textarea]:pr-36",
  "[&_textarea]:pr-44",
] as const;

export type ComposerFieldActionFlags = {
  readonly uploads: { readonly policy: { readonly enabled: boolean } | null };
  readonly panels: { readonly cameraAvailable: boolean };
  readonly handsFreeMode: { readonly handsFreeAvailable: boolean };
  readonly dictation: { readonly voiceAvailable: boolean };
};

/** Padding that keeps the textarea text clear of the actions `ComposerFieldActions` renders. */
export function fieldEndPaddingClass({
  uploads,
  panels,
  handsFreeMode,
  dictation,
}: ComposerFieldActionFlags): string {
  const count = [
    uploads.policy?.enabled === true,
    panels.cameraAvailable,
    handsFreeMode.handsFreeAvailable,
    dictation.voiceAvailable,
    true,
  ].filter(Boolean).length;
  return FIELD_END_PADDING_CLASSES[count] ?? "[&_textarea]:pr-44";
}
