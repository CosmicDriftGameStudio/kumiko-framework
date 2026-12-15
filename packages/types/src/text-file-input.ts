export type TextFileInputField = {
  /** Lets the user fill the field from a text file instead of pasting: the client reads the
   *  chosen or dropped file as UTF-8 and sets the value; nothing is uploaded. `accept` lists
   *  the allowed extensions or MIME types (e.g. `["csv", "text/csv"]`). Typing and pasting
   *  stay possible. */
  readonly fileInput?: { readonly accept: readonly string[] };
};
