// HTML snippets shared by the mail bodies, the PDF layouts and the PDF templates.

export const NO_SPACING = 'data-line-height="1.15" data-space-before="0" data-space-after="0"';

export const variable = (name: string): string => `<span data-variable="${name}"></span>`;

export const colored = (text: string, color: string, sizePt: number): string =>
  `<span data-text-style="" data-color="${color}" data-size-pt="${sizePt}">${text}</span>`;
