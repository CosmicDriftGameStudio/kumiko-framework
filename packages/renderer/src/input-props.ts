import type { FieldIconKey, SelectOptionTone } from "@cosmicdrift/kumiko-framework/ui-types";
import type { KeyboardEvent, ReactNode } from "react";

/** Escape hatch for `data-*` test hooks (e.g. an E2E selector) that don't
 *  warrant a dedicated typed prop. Web merges these onto the rendered
 *  element. */
export type DataAttributes = Readonly<Record<`data-${string}`, string>>;

/** Discriminated union: each input kind has its own value/onChange
 *  signature. Custom implementations can dispatch internally, render a
 *  different control (toggle instead of checkbox), or customize individual
 *  kinds. */
/** Button inside the right edge of a text input: an icon (e.g. a microphone)
 *  or, with `label`, a small primary text button that submits what was typed. */
export type InputEndAction = {
  readonly onClick: () => void;
  /** Toggle state, e.g. a microphone that is currently recording. */
  readonly pressed?: boolean;
} & (
  | { readonly icon: ReactNode; readonly ariaLabel: string; readonly label?: undefined }
  | { readonly label: string; readonly icon?: undefined; readonly ariaLabel?: undefined }
);

/** Fills a single-line text/number/date input with a suggestion; stays usable on a `disabled` one. */
export type InputFillAction = {
  readonly label: string;
  readonly onPress: () => void;
  /** A suggestion is being fetched: the button shows a spinner and is inert. */
  readonly busy?: boolean;
  /** The surrounding form is locked as a whole. */
  readonly disabled?: boolean;
  readonly testId?: string;
};

export type TrailingInputAction = {
  readonly icon: "clear" | "undo";
  readonly label: string;
  readonly onPress: () => void;
  readonly testId?: string;
};

/** Platform-neutral view of a picked file; the DOM `File` satisfies it. */
export type PickedFile = {
  readonly name: string;
  readonly size: number;
  readonly type: string;
  readonly webkitRelativePath: string;
  readonly arrayBuffer: () => Promise<ArrayBuffer>;
};

export type InputProps =
  | {
      readonly kind: "text";
      readonly id: string;
      readonly name: string;
      readonly value: string;
      readonly onChange: (v: string) => void;
      readonly autoFocus?: boolean;
      readonly disabled?: boolean;
      readonly required?: boolean;
      readonly hasError?: boolean;
      /** Shown when the field is empty, e.g. toolbar search inputs where no label fits. */
      readonly placeholder?: string;
      /** Browser autofill / native keyboard hint. Web applies this to
       *  `<input autocomplete=...>`; native applies it to `textContentType`. */
      readonly autoComplete?: string;
      readonly format?: "url";
      /** Sets `data-testid` on the actual `<input>` so app tests can address the
       *  element directly (getByTestId + readOnly/disabled assertions). */
      readonly testId?: string;
      /** Read-only input (for example, a generated free-tier slug). Not
       *  `disabled`, so it remains focusable and copyable. */
      readonly readOnly?: boolean;
      /** Closed FieldIconKey vocabulary (FIELD_ICONS registry, renderer/web). */
      readonly icon?: FieldIconKey;
      /** Resolved inline text before/after the input (EditFieldSpec.prefix/suffix). */
      readonly prefix?: string;
      readonly suffix?: string;
      readonly fill?: InputFillAction;
      readonly endAction?: InputEndAction;
      readonly dataAttributes?: DataAttributes;
      /** Raw keydown access, e.g. Enter-to-submit at the field instead of the surrounding Form. */
      readonly onKeyDown?: (event: KeyboardEvent<HTMLInputElement>) => void;
    }
  | {
      /** Fixed-length numeric one-time code. `onComplete` fires once when input,
       *  paste or autofill brings the value to full length; the value holds
       *  digits only. */
      readonly kind: "code";
      readonly id: string;
      readonly name: string;
      readonly value: string;
      readonly onChange: (v: string) => void;
      readonly length: number;
      readonly onComplete?: (code: string) => void;
      readonly autoFocus?: boolean;
      readonly disabled?: boolean;
      readonly required?: boolean;
      readonly hasError?: boolean;
      readonly testId?: string;
      /** Default "one-time-code". */
      readonly autoComplete?: string;
    }
  | {
      readonly kind: "email";
      readonly id: string;
      readonly name: string;
      readonly value: string;
      readonly onChange: (v: string) => void;
      readonly disabled?: boolean;
      readonly required?: boolean;
      readonly hasError?: boolean;
      readonly placeholder?: string;
      /** Default "email". Apps that need "username" (a username-or-email login
       *  form) pass that value through. */
      readonly autoComplete?: string;
      readonly testId?: string;
    }
  | {
      /** Month picker; the value is `YYYY-MM` (empty string when unset). */
      readonly kind: "month";
      readonly id: string;
      readonly name: string;
      readonly value: string;
      readonly onChange: (v: string) => void;
      readonly disabled?: boolean;
      readonly required?: boolean;
      readonly hasError?: boolean;
      readonly testId?: string;
    }
  | {
      readonly kind: "password";
      readonly id: string;
      readonly name: string;
      readonly value: string;
      readonly onChange: (v: string) => void;
      readonly autoFocus?: boolean;
      readonly disabled?: boolean;
      readonly required?: boolean;
      readonly hasError?: boolean;
      /** Hint text shown when the field is empty (analog to kind:"text"). */
      readonly placeholder?: string;
      /** "current-password" for login, "new-password" for reset/signup: password managers
       *  use it to decide whether to save. Native: textContentType. */
      readonly autoComplete?: "current-password" | "new-password";
      /** Icon button at the trailing edge (clear, undo); `label` is its accessible name + tooltip. */
      readonly trailingAction?: TrailingInputAction;
      /** Closed FieldIconKey vocabulary; a "lock" marks a value that is stored but never shown. */
      readonly icon?: FieldIconKey;
      readonly testId?: string;
    }
  | {
      readonly kind: "number";
      readonly id: string;
      readonly name: string;
      readonly value: number | "";
      readonly onChange: (v: number | undefined) => void;
      readonly disabled?: boolean;
      readonly required?: boolean;
      readonly hasError?: boolean;
      /** Hint text shown when the field is empty (analog to kind:"text"). */
      readonly placeholder?: string;
      readonly testId?: string;
      /** Closed FieldIconKey vocabulary (FIELD_ICONS registry, renderer/web). */
      readonly icon?: FieldIconKey;
      /** `<input step>`. "any" disables the native stepMismatch constraint
       *  (needed for decimal fields — integer fields leave this unset).
       *  Ignored by the web renderer, whose number input is a text field. */
      readonly step?: number | "any";
      /** BCP-47 tag for the grouped display and the decimal separator when typing. */
      readonly locale?: string;
      /** `false` shows the value without a thousands separator (e.g. a year). */
      readonly grouping?: boolean;
      /** Integer-only entry (bigInt): fractional drafts are not emitted via `onChange`. */
      readonly integer?: boolean;
      /** Resolved display suffix (static or from a sibling field) — never
       *  part of the numeric value. */
      readonly unit?: string;
      readonly prefix?: string;
      readonly suffix?: string;
      readonly fill?: InputFillAction;
    }
  | {
      readonly kind: "range";
      readonly id: string;
      readonly name: string;
      readonly value: number;
      readonly onChange: (v: number) => void;
      readonly min: number;
      readonly max: number;
      readonly step?: number;
      readonly disabled?: boolean;
      readonly required?: boolean;
      readonly hasError?: boolean;
    }
  | {
      /** Color swatch; the value is `#rrggbb`. Native has no system color picker and only shows it. */
      readonly kind: "color";
      readonly id: string;
      readonly name: string;
      readonly value: string;
      readonly onChange: (v: string) => void;
      /** Shown while `value` is not a `#rrggbb` code; it is never reported through `onChange`. */
      readonly fallback: string;
      readonly ariaLabel?: string;
      readonly disabled?: boolean;
      /** A swatch always holds a value, so it cannot be required. */
      readonly required?: undefined;
      readonly hasError?: boolean;
    }
  | {
      readonly kind: "boolean";
      readonly id: string;
      readonly name: string;
      readonly value: boolean;
      readonly indeterminate?: boolean; // partly chosen, on top of `value: false`
      readonly onChange: (v: boolean) => void;
      readonly disabled?: boolean;
      readonly required?: boolean;
      readonly hasError?: boolean;
    }
  | {
      readonly kind: "file" | "image";
      readonly id: string;
      readonly name: string;
      /** FileRef UUID (stored file) or null (no upload). */
      readonly value: string | null;
      /** Implementations must offer their own remove control that calls
       *  `onChange(null)`: FileListField relies on it to drop a file from an
       *  `images`/`files` field. */
      readonly onChange: (fileId: string | null) => void;
      readonly disabled?: boolean;
      readonly required?: boolean;
      readonly hasError?: boolean;
      /** Erlaubte Extensions/MIME (z.B. ["jpg","png"]) → `accept`-Attribut. */
      readonly accept?: readonly string[];
      readonly maxSize?: string;
      /** For the upload POST `/api/files`: the endpoint validates maxSize/accept
       *  against the field definition for (entityType, fieldName). */
      readonly entityType?: string;
      /** Screen QN of the actionForm the field belongs to; sent as `actionForm` instead of
       *  `entityType`, so the upload stays pending for that form's field. */
      readonly uploadActionForm?: string;
      /** Must be sent as the `entityId` part of the upload so the FileRef is
       *  attached to the record (qr overlays and access guards need it). */
      readonly entityId?: string;
      readonly fieldName?: string;
      /** Only for kind:"image" — variant name for the preview
       *  (`/api/files/:id/variant/:name`). Absent → the original. */
      readonly imageVariant?: string;
      /** Only for kind:"image" — forwarded to the file input's `capture`
       *  attribute so a phone opens the camera instead of the file picker. */
      readonly capture?: "environment" | "user";
      /** Pick-only: with `onFilesPicked` the files go to the callback and nothing is uploaded; `directory`
       *  is the web-only folder picker (`webkitRelativePath`), `multiple` allows several, `acceptDrop` also takes dropped files (web). */
      readonly directory?: boolean;
      readonly multiple?: boolean;
      readonly onFilesPicked?: (files: readonly PickedFile[]) => void;
      readonly acceptDrop?: boolean;
      /** Translated label of the pick button; absent → the upload/change default. */
      readonly pickLabel?: string;
      /** Hidden file input gets `${testId}-input`, the pick button `${testId}-pick`. */
      readonly testId?: string;
    }
  | {
      /** Drop zone for a `files` / `images` field: the value is the list of uploaded FileRef ids,
       *  the implementation offers multi-pick, drag and drop and a remove control per file. */
      readonly kind: "files-dropzone";
      readonly id: string;
      readonly name: string;
      readonly value: readonly string[];
      readonly onChange: (fileIds: readonly string[]) => void;
      readonly disabled?: boolean;
      readonly required?: boolean;
      readonly hasError?: boolean;
      readonly accept?: readonly string[];
      readonly maxSize?: string;
      readonly maxCount?: number;
      /** Upload target, same meaning as on the `file` kind. */
      readonly entityType?: string;
      readonly uploadActionForm?: string;
      readonly entityId?: string;
      readonly fieldName?: string;
      readonly testId?: string;
    }
  | {
      readonly kind: "date";
      readonly id: string;
      readonly name: string;
      readonly value: string;
      readonly onChange: (v: string | undefined) => void;
      /** Locale for display and input parsing. Default = browser locale via
       *  navigator.language. Apps with their own LocaleResolver can pass through
       *  their current locale. */
      readonly locale?: string;
      /** Datumsgrenzen als ISO `yyyy-mm-dd` — begrenzen Picker (Jahres-
       *  Dropdown-Range + ausgegraute Tage). */
      readonly min?: string;
      readonly max?: string;
      readonly fill?: InputFillAction;
      /** Draws the picker as a single chip instead of the typed input. A platform whose
       *  date input has no such mode ignores it and shows the normal field. */
      readonly chipTrigger?: { readonly label: string; readonly pressed: boolean };
      readonly disabled?: boolean;
      readonly required?: boolean;
      readonly hasError?: boolean;
    }
  | {
      readonly kind: "select";
      readonly id: string;
      readonly name: string;
      readonly value: string;
      readonly onChange: (v: string) => void;
      /** Allowed values. An empty array produces a dropdown with no options, so a
       *  required field cannot be satisfied (an author warning, not an end-user
       *  message). The string form is for static lists (value == label); the
       *  {value,label} form is for database-backed references. */
      readonly options:
        | readonly string[]
        | readonly {
            readonly value: string;
            readonly label: string;
            /** Muted second line under the label (radio list and dropdown items;
             *  the dropdown search matches it too). */
            readonly description?: string;
            /** Group heading. Groups form in order of first occurrence; options
             *  without a group stay ungrouped and come before all groups. Options
             *  with description or group never render as a segmented control. */
            readonly group?: string;
            /** Not choosable and visibly muted. A disabled option that is the current `value` stays displayed as the selection. */
            readonly disabled?: boolean;
            /** Right-aligned text at the top of a `radioVariant="card"` card (e.g. a price); ignored by the other presentations. Ready text, not an i18n key. */
            readonly aside?: string;
          }[];
      readonly disabled?: boolean;
      readonly required?: boolean;
      readonly hasError?: boolean;
      /** `"card"` renders the radio group as bordered cards with label plus optional
       *  description per option, always as radio group regardless of `display`. Default `"list"`. */
      readonly radioVariant?: "list" | "card";
      /** Requested presentation. `"radio"` renders the options as a visible
       *  radio group (WAI-ARIA radiogroup, one click per choice),
       *  `"dropdown"` renders the combobox. Omitted = the implementation
       *  decides; the web impl keeps its short-option-set heuristic. Custom
       *  impls may ignore it — it is a request, not a contract. */
      readonly display?: "radio" | "dropdown";
      /** `false` hides the search field of the dropdown list, ignores typing and lets the list use the room the window has; for a short fixed list. Default: searchable. */
      readonly searchable?: boolean;
      /** Tone per option value: colors the selected radio segment; cards show it as a dot. */
      readonly optionTones?: Readonly<Partial<Record<string, SelectOptionTone>>>;
      readonly emptyLabel?: string;
    }
  | ({
      // Combobox / searchable select. Single mode (`multiple` false or omitted)
      // uses a string value and onChange string. Multi mode (`multiple: true`)
      // uses string[] for both. Reference fields use this without explicitly
      // selecting combobox; the renderer chooses it automatically for reference
      // field types.
      // The `multiple` discriminant gives single and multi modes distinct
      // signatures, so callers must choose the mode when building the value;
      // the compiler enforces the matching signature.
      readonly kind: "combobox";
      readonly id: string;
      readonly name: string;
      readonly options: readonly { readonly value: string; readonly label: string }[];
      readonly disabled?: boolean;
      readonly required?: boolean;
      readonly hasError?: boolean;
      readonly placeholder?: string;
      readonly searchPlaceholder?: string;
      readonly emptyText?: string;
      /** Remote search: when set, the combobox uses remote mode (local cmdk
       *  filtering is disabled and the search input calls the caller's
       *  debounced onSearchChange). */
      readonly onSearchChange?: (q: string) => void;
      readonly loading?: boolean;
      /** Fixed "+ createLabel" footer row that fires instead of
       *  selecting an option — omit for the plain select-existing
       *  combobox. */
      readonly onCreate?: () => void;
      readonly createLabel?: string;
    } & (
      | {
          readonly multiple?: false;
          readonly value: string;
          readonly onChange: (v: string) => void;
        }
      | {
          readonly multiple: true;
          readonly value: readonly string[];
          readonly onChange: (v: readonly string[]) => void;
        }
    ))
  | {
      readonly kind: "money";
      readonly id: string;
      readonly name: string;
      /** Internal format: cents/minor units as an integer (for example, 1299 for
       *  12,99 EUR). The renderer converts this to major units for the UI with
       *  locale-formatted decimal places. Empty state = `""`. */
      readonly value: number | "";
      readonly onChange: (v: number | undefined) => void;
      /** ISO-4217 currency code, for example "EUR" / "USD" / "CHF". Default
       *  "EUR". The renderer displays the symbol as a suffix and formats the
       *  decimal places accordingly (EUR/USD/CHF use 2; JPY uses 0). */
      readonly currency?: string;
      /** Locale for number formatting. Default "de-DE" (comma as the decimal
       *  separator). Apps with their own LocaleResolver can pass through their
       *  current locale. */
      readonly locale?: string;
      readonly disabled?: boolean;
      readonly required?: boolean;
      readonly hasError?: boolean;
    }
  | {
      readonly kind: "timestamp";
      readonly id: string;
      readonly name: string;
      /** ISO-8601 datetime string. A UTC instant uses `Z`
       *  ("2026-04-25T13:45:00Z"); a wall-clock value has no offset
       *  ("2026-04-25T13:45", only with wallClock). Empty state = `""`.
       *  Web renders separate date (typable + calendar) and time inputs and
       *  converts the result. */
      readonly value: string;
      readonly onChange: (v: string | undefined) => void;
      /** true = locatedTimestamp (wall-clock without an offset; the server
       *  validates z.iso.datetime({local:true})). false/undefined = a UTC
       *  instant; onChange MUST emit a `Z` suffix. */
      readonly wallClock?: boolean;
      /** Locale for displaying and parsing the date portion. Default = browser
       *  locale. */
      readonly locale?: string;
      /** Date bounds as ISO datetimes; they constrain the calendar to day-level
       *  granularity. */
      readonly min?: string;
      readonly max?: string;
      readonly disabled?: boolean;
      readonly required?: boolean;
      readonly hasError?: boolean;
    }
  | {
      readonly kind: "locatedTimestamp";
      readonly id: string;
      readonly name: string;
      /** Located-timestamp value: wall-clock `at` (without an offset) plus an IANA
       *  `tz`. `utc` is present when reading (computed by the server) and ignored
       *  when writing. Empty state = `""`. onChange emits `{ at, tz }`. */
      readonly value: { readonly at: string; readonly tz: string; readonly utc?: string } | "";
      readonly onChange: (v: { readonly at: string; readonly tz: string } | undefined) => void;
      /** Locale for the date portion. Default = browser locale. */
      readonly locale?: string;
      /** Date bounds as ISO datetimes; they constrain the calendar. */
      readonly min?: string;
      readonly max?: string;
      readonly disabled?: boolean;
      readonly required?: boolean;
      readonly hasError?: boolean;
    }
  | {
      readonly kind: "tz";
      readonly id: string;
      readonly name: string;
      /** IANA zone name, e.g. "Europe/Berlin". Empty-state = "". */
      readonly value: string;
      readonly onChange: (v: string | undefined) => void;
      readonly disabled?: boolean;
      readonly required?: boolean;
      readonly hasError?: boolean;
    }
  | {
      readonly kind: "textarea";
      readonly id: string;
      readonly name: string;
      readonly value: string;
      readonly onChange: (v: string) => void;
      /** Visible rows. Acts as a minimum height — the field starts this tall
       *  and still grows with its content. Omitted, the default primitive
       *  falls back to its own floor. */
      readonly rows?: number;
      readonly disabled?: boolean;
      readonly required?: boolean;
      readonly hasError?: boolean;
      /** Hint text shown when the field is empty (analog to kind:"text"). */
      readonly placeholder?: string;
      /** Read-only Textarea. Not `disabled` — remains focusable and
       *  copyable (analogous to kind:"text"). */
      readonly readOnly?: boolean;
      /** Ctrl/Cmd+Enter submits instead of inserting a newline. Plain
       *  Enter still inserts a newline. */
      readonly onSubmitShortcut?: () => void;
      readonly dataAttributes?: DataAttributes;
      /** Raw keydown access (e.g. plain-Enter-submits/Shift+Enter-newline at
       *  the field instead of the surrounding Form). Composes with
       *  `onSubmitShortcut` — both fire on the same keystroke when set. Forwarded
       *  to the element. */
      readonly onKeyDown?: (event: KeyboardEvent<HTMLTextAreaElement>) => void;
    };
