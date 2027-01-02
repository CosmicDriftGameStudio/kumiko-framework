import type { FormFieldDefinition, SelectOptionTone } from "./fields.ts";
import type { IconKey } from "./nav-icon.ts";
import type { ScreenFillHeight, ScreenFrame, ScreenSlots } from "./screen.ts";
import type { EditLayout, FieldTextRef } from "./screen-entity-edit.ts";
import type { RowFieldExtractor } from "./screen-entity-list.ts";

// --- actionForm ---

// Form screen for non-CRUD write handlers. Rendered like an
// EntityEditScreen (sections + fields), but:
//   - no detail fetch on mount (initial state = field defaults)
//   - no CRUD verb mapping ("create"/"update") — the author names the
//     write handler QN explicitly
//   - the form object lands 1:1 as the handler's payload; its Zod schema
//     keeps validating
//   - optional `redirect` to another screen after submit success
//
// Examples: "Send invitation" (with recipient email + role), "Approve
// invoice" (with notes), "Bulk import" (with CSV string + mode).
//
// Field shape: inline on the screen instead of an entity reference. The
// author controls what the form renders without creating a whole entity
// for it. The FieldDefinitions are the same as on entities
// (text/select/number/...) — all DefaultInput renderers apply unchanged.
/** A form field computed from other fields of the same form. `listSum` adds one
 *  numeric cell over all rows of an embedded list field; its `whenEmpty`
 *  fallback applies while the list has no rows (it must not be a `listSum`). */
export type FormFieldDerivation =
  | {
      readonly op: "sum" | "subtract" | "multiply" | "percent";
      readonly from: readonly string[];
    }
  | {
      readonly op: "listSum";
      readonly list: string;
      readonly cell: string;
      readonly whenEmpty?: FormFieldDerivationWithoutList;
    };

export type FormFieldDerivationWithoutList = Extract<FormFieldDerivation, { from: unknown }>;

/** A form field plus the actionForm-only `markRequired`. */
export type ActionFormFieldDefinition = FormFieldDefinition & {
  /** Draws the required asterisk without making the field required: no validation, no submit gate, and the preview runs without it. Why: a field the handler tolerates empty but the author wants flagged as expected. */
  readonly markRequired?: true;
};

export type ActionFormScreenDefinition = ScreenFrame &
  ScreenFillHeight & {
    readonly type: "actionForm";
    /** Derived by buildAppSchema from navigate `params` and handOff redirects — see EntityEditScreenDefinition.urlPrefillFields. An authored value is rejected at boot; use `linkPrefillFields` for fields a plain link may fill. */
    readonly urlPrefillFields?: readonly string[];
    /** Fields a plain link may fill from its URL query (`?userCode=...`), for forms no navigate action leads to, such as a code from a device flow. Only these names; each value is coerced by its field, nothing is submitted by the link. */
    readonly linkPrefillFields?: readonly string[];
    /** Derived by buildAppSchema from the `excludedFields` of the called `handler`; the form
     *  shows these fields read-only, not required and never in the payload. An authored value is overwritten. */
    readonly writeExcludedFields?: readonly string[];
    /** Submit is enabled without edits: values seeded from navigate `params` count as the
     *  user's intent. Every required field the layout hides with `visible: false` must hold a
     *  value, otherwise submit stays disabled (boot-checked against navigate `params`). */
    readonly submitPrefilled?: boolean;
    /** Derived by buildAppSchema from the called `handler`: its answer is not kept long enough
     *  to promise a safe resend after a lost one. */
    readonly returnsSecret?: true;
    /** Write-handler QN called on submit. The form object lands 1:1 as the
     *  payload — the handler schema (Zod) keeps validating. */
    readonly handler: string;
    /** Form shape: field map by name. Uses the same FieldDefinitions as
     *  entity fields. At least one field is required (boot
     *  validator).
     *
     *  A `money` field here must name its own currency source: this screen
     *  has no entity whose `defaultCurrency` it could inherit. */
    readonly fields: Readonly<Record<string, ActionFormFieldDefinition>>;
    /** Fields computed from other fields, shown read-only and recomputed on every
     *  change. A `listSum` over an empty list without `whenEmpty` leaves the field
     *  a normal input, and then the client value counts. Otherwise the client value
     *  is never trusted: the handler must wrap its schema with
     *  `withFormDerivations(schema, screen)`, which the boot validator enforces.
     *  A field read only as `whenEmpty` operand is read-only while every such list has rows. */
    readonly derive?: Readonly<Record<string, FormFieldDerivation>>;
    /** Layout analogous to EntityEditScreen: sections with fields from the
     *  fields map above. */
    readonly layout: EditLayout;
    /** Per-field label i18n key override, same type/semantics as
     *  `EntityEditScreenDefinition.fieldLabels`. Falls back to the convention when absent. */
    readonly fieldLabels?: Readonly<Record<string, FieldTextRef>>;
    /** Entity of the same feature whose field texts this form reuses: a form field the entity
     *  also declares takes its label and option labels from `<feature>:entity:<labelEntity>:field:<name>`.
     *  An entry in `fieldLabels` still wins; a field the entity lacks keeps the `__action-form__` keys. */
    readonly labelEntity?: string;
    /** Derived by buildAppSchema: the form fields `labelEntity` declares. An authored value is overwritten. */
    readonly labelEntityFields?: readonly string[];
    /** i18n key for the submit button. Default: the renderer's i18n default
     *  (typically "actions.submit"). */
    readonly submitLabel?: string;
    /** Extra buttons in the form footer next to the submit button. A click
     *  applies `patch` to the form values, then submits the form (same
     *  validation, same handler) — e.g. a "Mark as posted" button that sets
     *  `posted: true`. The patched field need not be rendered by the layout.
     *  Order in the array = order in the footer, before the submit button. */
    readonly footerActions?: readonly ActionFormFooterAction[];
    /** Context box above the fields (i18n keys). `{name}` placeholders resolve from the
     *  drawer prefill (`params` of the opening row action), formatted for display, and from
     *  the fixed `params` (e.g. the app name a feature option sets), which win on a name clash. */
    readonly summary?: {
      readonly title: string;
      readonly subtitle?: string;
      readonly params?: Readonly<Record<string, string>>;
      /** Fields of the `load` result that fill `{name}` placeholders too (static `params` win). Needs `load`. */
      readonly paramsFromLoad?: readonly string[];
    };
    /** Help text under a field (field name -> i18n key). */
    readonly fieldDescriptions?: Readonly<Record<string, FieldTextRef>>;
    /** i18n key of a short note in a banner above the fields, with a sparkles icon (e.g. "the AI
     *  prepared everything, read the text, then send"). */
    readonly infoBand?: string;
    /** Badge next to a field's label (field name -> `{ label: i18n key, tone }`), e.g. "price
     *  source open" in `warn`. */
    readonly fieldBadges?: Readonly<
      Record<string, { readonly label: string; readonly tone: SelectOptionTone }>
    >;
    /** Visual style of the submit button. "danger" renders it red — for a form
     *  whose handler is destructive (terminate, revoke, delete), so the warning
     *  isn't lost on the way from the calling screen to this one. Default "primary". */
    readonly submitStyle?: "primary" | "danger";
    /** i18n key of a confirmation shown above the form after a successful submit
     *  when the screen stays put (no `redirect`, not drawer-hosted). `{field}`
     *  placeholders resolve from the submitted values; a `reference` field shows
     *  the chosen record's label (its `labelField`), not the id — so a
     *  cross-tenant admin form can name the record it just changed. */
    readonly successMessage?: string;
    /** Navigate to this screen ID after a successful submit: either a short
     *  ID (e.g. "item-list" — same feature, the nav-router resolves to the
     *  full path) or a fully-qualified cross-feature QN
     *  (`<feature>:screen:<id>`). If not set, the user stays on the form
     *  screen. Boot-validator checks that the target resolves to a
     *  registered screen. A cross-feature QN hard-couples this feature to
     *  the target at boot time — an app that doesn't mount the target
     *  feature fails the boot-validator; only use this form in a reusable
     *  feature when the target feature is guaranteed to be mounted
     *  alongside it.
     *
     *  The object form additionally names the success-payload field the
     *  navigation id comes from (`ActionFormRedirect.idFrom`) — needed when
     *  the handler creates a child record but the target screen is the
     *  parent's detail screen. */
    readonly redirect?: string | ActionFormRedirect;
    /** Links shown in the success box after a successful submit while the
     *  screen stays put. Targets resolve like `redirect` (the id comes from the
     *  handler's success payload); a link without a string id is hidden.
     *  Mutually exclusive with `redirect`. */
    readonly successLinks?: readonly ActionFormSuccessLink[];
    /** Key figures from the handler's success payload, shown in the success box
     *  while the screen stays put (e.g. charged/skipped/failed of a batch run).
     *  Mutually exclusive with `redirect`. */
    readonly successFacts?: readonly ActionFormSuccessFact[];
    /** One hint per entry of a success-payload array, each with its own link
     *  (e.g. "this file is already in the inbox" with "Open" per uploaded file).
     *  While at least one entry is shown, the hints replace the generic
     *  confirmation text. Mutually exclusive with `redirect`. */
    readonly successItems?: ActionFormSuccessItems;
    /** Offers "Undo" on the success toast: the button sends the success payload's `payloadField` to `handler`.
     *  Without a value in that field the toast has no button. Needs `successMessage` and a form that closes
     *  on success (`redirect` or a drawer), the success box of a form that stays has no undo. */
    readonly undo?: { readonly handler: string; readonly payloadField: string };
    /** Preview of what the submit will do, computed by a query from the current form values. */
    readonly preview?: ActionFormPreview;
    /** Submit stays locked until the user types this text exactly: a fixed string, or the current value of a `text` form field (e.g. the name of the record about to be deleted). Shows an input "Type {value} to confirm" in the form. Boot rejects an empty string, an unknown field and a field that is not `text`. */
    readonly typeToConfirm?: string | { readonly field: string };
    /** "text" shows a `readOnly` field as plain text instead of a disabled input (a value to read, not a field to fill). Default "text". */
    readonly valueDisplay?: "form" | "text";
    /** Reset the form to its initial values after a successful submit (prefill
     *  kept, typed values cleared). Only applies while the screen stays put,
     *  i.e. without `redirect`. */
    readonly resetOnSuccess?: boolean;
    /** Fills fields from a query whenever a field named in its `params` changes. */
    readonly fillOnChange?: ActionFormFillOnChange;
    /** Sends the form's text through the user's own mail program before the handler saves it. */
    readonly mailto?: ActionFormMailto;
    /** A line with a link to another screen under the form. */
    readonly formLink?: ActionFormFormLink;
    /** Load the initial values from a query. The record id comes from the route
     *  (or the drawer row id) and is sent as `{ [idParam]: id }`; the result,
     *  picked to `fields`, becomes the initial values. Turns URL prefill off:
     *  search params never reach the form. */
    readonly load?: ActionFormLoad;
    /** Target of the Cancel button. Default: `redirect` (historical
     *  behavior — Cancel and the submit-redirect then land in the same
     *  place). `false` = no Cancel button; correct for single-action
     *  screens with no discardable state (e.g. "Send test mail"), where
     *  Cancel would just be a second path to the same target. Accepts the
     *  same string targets as `redirect` (short ID or cross-feature QN);
     *  boot-validator checks it. A cross-feature QN hard-couples this
     *  feature to the target at boot time — an app that doesn't mount the
     *  target feature fails the boot-validator; only use this form in a
     *  reusable feature when the target feature is guaranteed to be
     *  mounted alongside it. */
    readonly cancelTarget?: string | false;
    /** Parent list screen (short id) for breadcrumb + nav highlighting when
     *  this screen has no nav entry of its own. Same field/semantics as on
     *  `custom`/`projectionDetail`/`entityEdit`; an explicit value here wins
     *  over the rowAction heuristic. */
    readonly listScreenId?: string;
    readonly slots?: ScreenSlots;
  };

export type ActionFormFillOnChange = {
  /** Qualified query name, run once every value picked by `params` is filled in. */
  readonly query: string;
  readonly params: RowFieldExtractor;
  /** Form field to the result key filling it. A field the user edited is not overwritten without asking. */
  readonly fields: Readonly<Record<string, string>>;
};

export type ActionFormMailto = {
  /** Form field holding the single recipient address (may be hidden in the layout). */
  readonly to: string;
  readonly subject: string;
  readonly body: string;
  /** Fields of the layout shown only in the "did you send it?" dialog, not in the form. */
  readonly confirmFields?: readonly string[];
};

export type ActionFormFormLink = {
  /** i18n key of the text before the link. */
  readonly prompt?: string;
  /** i18n key of the link text. */
  readonly label: string;
  /** Short id of a screen in the same feature that opens without a record id. */
  readonly screen: string;
};

export type ActionFormFooterAction = {
  /** Stable id (kebab-case), used for the test id. */
  readonly id: string;
  /** i18n key. */
  readonly label: string;
  readonly icon?: IconKey;
  /** Button style. Default "secondary". */
  readonly variant?: "primary" | "secondary" | "danger";
  /** Form values set before the submit. JSON-safe literals only. */
  readonly patch: Readonly<Record<string, string | number | boolean | null>>;
};

/** Redirect target plus the success-payload field carrying the navigation
 *  id. The write-handler reports the id of what it wrote (`data.id`); when
 *  that record is a child and the target screen shows its parent, the
 *  parent id has to be read from a different field instead of forcing the
 *  handler to misreport its own result. */
export type ActionFormRedirect = {
  /** Same target forms as the string `redirect`: short screen ID
   *  (same-feature) or a fully-qualified cross-feature screen QN. */
  readonly screen: string;
  /** Flat field name in the handler's success payload, e.g. "leaseId".
   *  Only used when the target screen type carries an id (`entityEdit`,
   *  `projectionDetail`); a non-string or missing value navigates without
   *  an id, same as a payload without `id` does today. */
  readonly idFrom?: string;
  /** Section id to open on the target `projectionDetail` with `layout.mode:
   *  "tabs"` (the `tab` search param, same as `ToolbarAction` navigate `tab`).
   *  Boot rejects other targets and unknown section ids. */
  readonly tab?: string;
  /** URL search params of the target, each read from a flat success-payload
   *  field (`{ cmd: "threadId" }` opens `?cmd=<threadId>`). Lets a redirect
   *  reach a custom screen that is driven by search params instead of a
   *  record id; a missing or non-string field leaves its param out. */
  readonly searchParams?: Readonly<Record<string, string>>;
  /** Multi-step form: the `searchParams` are values for the target form fields (`searchParams`
   *  required, target an actionForm). The target prefills the same-named fields from the URL, and
   *  the redirect wins over a `returnTo` the form was opened with. Without it a redirect behaves as before. */
  readonly handOff?: true;
  /** Flat field of the success payload. The redirect only happens when it is a
   *  non-empty string; otherwise the form stays put and shows its success box
   *  (`successMessage`, `successFacts`, `successItems`, `successLinks`). Only
   *  with `onlyWith` may those sit next to `redirect`; when it redirects,
   *  `successMessage` shows as a success notice (toast). */
  readonly onlyWith?: string;
};

export type ActionFormLoad = {
  /** Query QN that returns the record. */
  readonly query: string;
  /** Payload key carrying the record id (default "id"). */
  readonly idParam?: string;
  /** The query picks the row from the caller's tenant/session context, so the
   *  form loads without a record id and the query is called WITHOUT `idParam`
   *  (same semantics as `ProjectionDetailScreenDefinition.singleton`). Boot
   *  rejects declaring `idParam` alongside it. */
  readonly singleton?: boolean;
  /** Sends the values the form is opened with, from a drawer (row-action params, e.g. `vehicleId`)
   *  or a navigation handoff (e.g. an assistant step's values), in the load payload next to
   *  `idParam`, so the query can pre-fill for the chosen item. The query's schema must accept them. */
  readonly passPrefill?: boolean;
};

/** How a preview value or success fact is formatted, by the same formatters a list cell uses.
 *  `number`: a number. `money`: a money object `{ amount, currency }` with `amount` in minor units
 *  (1250 is 12.50 EUR). `date` and `timestamp`: an ISO date or timestamp string.
 *  `text` (default) shows the value as it is. */
export type ActionFormValueType = "text" | "number" | "money" | "date" | "timestamp";

/** One footer row under the preview table, e.g. a sum row or the total claim. */
export type ActionFormPreviewFooterRow = {
  /** Label in the first column (i18n key). */
  readonly label: string;
  /** Column field of the list -> flat field of the query result (not of a row); shown under that column in the column's format. A missing result field leaves the cell empty. */
  readonly cells: Readonly<Record<string, string>>;
  /** Bold with a rule above, for the total. */
  readonly emphasize?: boolean;
};

/** Rows of the preview panel, read from an array in the preview query's result. */
export type ActionFormPreviewList = {
  /** Flat field name of an array in the query result; an entry that is no object is skipped. */
  readonly field: string;
  readonly columns: readonly {
    /** Field of one array entry. */
    readonly field: string;
    /** Column header (i18n key). */
    readonly label: string;
    /** Value format of the column; default `text`. `file`: a FileRef id, shown with name and download link. `select`: the value is one of `options` and shows as its label, as a tone pill where the surface has one; needs `options`. */
    readonly type?: ActionFormValueType | "file" | "select";
    /** Labels (and optional tones) of the raw values of a `select` column. A value without an entry shows as it is. Why: a status the query returns as a raw key (e.g. a timeline of updates) reads as a translated status. */
    readonly options?: readonly {
      readonly value: string;
      /** i18n key. */
      readonly label: string;
      readonly tone?: SelectOptionTone;
    }[];
    /** The row's result, e.g. the open amount after rent minus payments: on a phone card it is
     *  bold with a rule above it, like a total. The table is unchanged. */
    readonly emphasize?: boolean;
    /** A phone card leaves out a zero amount or number of this column, so it lists only what
     *  counts; the table keeps it so the columns stay aligned. */
    readonly hideZeroOnCard?: boolean;
    /** Free text: the cell wraps instead of ending in "…", and a line break (`\n`) in the value starts a new line (table and phone card). */
    readonly multiline?: true;
  }[];
  /** Rows under the table body, e.g. sums. */
  readonly footer?: readonly ActionFormPreviewFooterRow[];
  /** Text shown while the list has no rows (i18n key or literal; default "No entries yet."); `false` hides the list at zero rows. */
  readonly emptyText?: string | false;
  /** `false` drops the header row of the table; `display: "list"` has none anyway. */
  readonly showHeader?: false;
};

/** Preview panel above the submit button: runs a query over the current form values and shows
 *  what the submit would do. Put the rule in one pure function that the query and the write handler
 *  both call, so the preview cannot drift from the result. */
export type ActionFormPreview = {
  /** Query QN. The payload is the current form values (only `fields` when set). It does not run while
   *  a required field of the payload is empty; a failed query shows a hint and never blocks the submit. */
  readonly query: string;
  /** Form fields sent to the query; they also trigger a rerun when they change. Default: all fields. */
  readonly fields?: readonly string[];
  /** Panel title (i18n key). Without it the panel has no title row. */
  readonly title?: string;
  /** Flat result field holding the panel title (i18n key or literal). It wins over `title`; a missing or empty value falls back to `title`. Why: the title depends on what the query found. The field is unknown at boot, so it is not checked there. */
  readonly titleField?: string;
  /** Id of a layout section: the panel renders at the end of that section instead of below the form. */
  readonly section?: string;
  /** `beforeFields`: the panel renders above all fields instead of below the form. Why: `section` cannot place it when every field of a section is hidden, as the section then renders nothing. `docked`: the panel stays pinned at the bottom of the drawer or sheet, so the consequence is in view while the fields scroll above it. Excludes `section`. */
  readonly placement?: "beforeFields" | "docked";
  /** `tiles` (default): facts as KPI tiles, the list as a table. `list`: facts always as name/value rows, however long, and the list as name/value rows too. Why: long values break the tile and 40-character name/value rules. Constraint: with a list it needs two columns (name, value) or three (type prefix, name, value, shown as "Prefix · Name") and no footer. */
  readonly display?: "tiles" | "list";
  /** Key figures from the query result, shown like the success box facts. */
  readonly facts?: readonly ActionFormSuccessFact[];
  /** Table of rows from the query result. */
  readonly list?: ActionFormPreviewList;
  /** Flat result field holding an `ActionFormPreviewBanner` (null or missing: no banner); shown above the facts. */
  readonly bannerField?: string;
  /** Link in the `bannerField` banner, e.g. "Open the contract". Target and `params` resolve like `successLinks`, but read from the query result; boot checks the target screen. Hidden while a needed result field is missing. Shown only when the banner the query returns sets `showAction: true`. */
  readonly bannerAction?: ActionFormSuccessLink;
  /** Flat result field holding an `ActionFormPreviewBanner`, shown as an assist banner with a sparkles icon below the facts and list. Without `tone` it is the blue assist look; with `tone` the banner takes that tone's color. Why: a dynamic hint can sit next to a warning `bannerField` above. */
  readonly assistField?: string;
  /** Flat result field holding the submit button label (i18n key or literal). It wins over `submitLabel`; a failed or incomplete preview falls back to `submitLabel`. Why: only the preview query knows which action the submit is. */
  readonly submitLabelField?: string;
  /** Flat result field holding "primary" or "danger", the submit button's look. It wins over `submitStyle`; a failed or incomplete preview or any other value falls back to `submitStyle`. Why: only the preview query knows whether the action is risky. */
  readonly submitStyleField?: string;
  /** Flat result field holding a boolean: while true the submit button is locked. */
  readonly submitDisabledField?: string;
  /** Flat result field holding the sentence (i18n key or literal) that says why the submit is locked; shown as the button's tooltip. Needs `submitDisabledField`. */
  readonly submitDisabledReasonField?: string;
  /** While a required field of the form is empty the preview cannot run: the submit stays locked and the reason (i18n key) shows in the panel's place. `true` locks without a reason panel, for a form whose field hint already says what is missing. Without it an incomplete form leaves the submit as it is. */
  readonly lockedWhileIncomplete?: true | { readonly reasonI18nKey: string };
};

/** Banner a preview query sends: `i18nKey` (with `params`) is translated by the client, `text` is the literal fallback. */
export type ActionFormPreviewBanner = {
  readonly tone?: "info" | "warn" | "danger";
  /** Icon of the `assistField` hint box; default `sparkles`, which users read as "AI". Pick another for a fixed, non-AI hint. */
  readonly icon?: IconKey;
  /** Bold heading above the text; `titleI18nKey` is translated by the client with the same `params` and wins over it. */
  readonly title?: string;
  readonly titleI18nKey?: string;
  readonly text?: string;
  readonly i18nKey?: string;
  readonly params?: Readonly<Record<string, string | number>>;
  /** Shows `preview.bannerAction` on this banner. Why: one banner slot carries several states (available, taken, shared) and the link belongs to one of them. */
  readonly showAction?: true;
};

/** One key figure of the success box, read from the handler's success payload. */
export type ActionFormSuccessFact = {
  /** Flat field name in the handler's success payload. A number or string is
   *  shown as one value, an array a comma-separated list (numbers, strings and
   *  `{ label }` objects). A missing field hides the fact. */
  readonly field: string;
  /** Label (i18n key). */
  readonly label: string;
  /** Values for the `{name}` placeholders of `label` ("Until {date}"): each reads a flat field of the payload, a string or number as it is or, as `{ field, type }`, formatted like a fact value. A missing field leaves the placeholder empty. */
  readonly labelParams?: Readonly<
    Record<string, string | { readonly field: string; readonly type?: ActionFormValueType }>
  >;
  /** Format of the value (a money object, a date string, a number); default `text`. Used by the preview facts and the success box alike.
   *  `file`: a FileRef id or an array of them, shown with name, download link and PDF preview. */
  readonly type?: ActionFormValueType | "file";
  /** The value is an i18n key and is shown translated: for a result that names a case without knowing the reader's language. */
  readonly valueIsI18nKey?: boolean;
  /** Highlights the key figure, e.g. a total: bold with a rule above it. */
  readonly emphasize?: boolean;
  /** Adds a copy button beside the value that puts its text on the clipboard (e.g. a reference number or IBAN). */
  readonly copyable?: boolean;
};

/** Per-entry hints of the success box, read from an array in the handler's success payload. */
export type ActionFormSuccessItems = {
  /** Flat field name of an array in the success payload. An entry is shown
   *  when it is an object with a string `label` (the sentence of the hint). */
  readonly field: string;
  /** Link of each hint. `idFrom` and `params` read from the entry, not from
   *  the whole payload; an entry whose link does not resolve shows without one. */
  readonly link?: ActionFormSuccessLink;
};

/** A redirect target rendered as a link in the success box. */
export type ActionFormSuccessLink = Omit<ActionFormRedirect, "idFrom" | "searchParams"> & {
  /** Success-payload field carrying the navigation id. Required for a record
   *  target (`entityEdit`, `projectionDetail`); omit it for a list, dashboard
   *  or form target, which opens without an id. */
  readonly idFrom?: string;
  /** URL search params of the target, each read from a success-payload field
   *  (`{ cmd: "duplicateOfId" }` opens `?cmd=<duplicateOfId>`). The link is
   *  hidden while one of these fields is not a string. */
  readonly params?: Readonly<Record<string, string>>;
  /** Link text (i18n key). */
  readonly label: string;
};

/** Author-declared field shown once after a mint-form submit — API token,
 *  recovery codes, similar one-time secrets. */
export type SecretRevealField = {
  /** Flat field name in the handler's success payload. */
  readonly field: string;
  /** i18n key for this value's label. */
  readonly label: string;
  /** i18n key for the help text below this value, like a form field's. */
  readonly description?: string;
  /** "code" (default) renders one monospaced value; "list" renders a
   *  string-array payload one value per line (recovery codes); "qr" renders
   *  the value as a scannable QR code (otpauth://-style enrollment URI) —
   *  platforms without a QR-capable SecretReveal primitive fall back to the
   *  monospaced text display; "appUrl" renders a path of this app ("/api/…")
   *  as the full address the user is on; "date" renders an instant as a date.
   *  The last two are not secret, so no platform masks them. */
  readonly display?: "code" | "list" | "qr" | "appUrl" | "date";
  /** Default true — offer a copy-to-clipboard control next to the value. */
  readonly copyable?: boolean;
};

/** Post-reveal proof-of-receipt step. A mint whose effect is only armed once
 *  the user proves they received the secret (TOTP enrollment: scan the code,
 *  then enter one) declares it here — the reveal card renders this form in
 *  place of the bare acknowledge button. */
export type SecretMintConfirmStep = {
  /** Write-handler QN dispatched when the confirm form is submitted. */
  readonly handler: string;
  readonly fields: Readonly<Record<string, FormFieldDefinition>>;
  readonly layout: EditLayout;
  /** Mint success-payload fields merged into the confirm payload (e.g. a
   *  short-lived setup token). Held in component state only — never rendered,
   *  never in the URL, a query cache, nav or a persisted draft. */
  readonly carry?: readonly string[];
  readonly submitLabel?: string;
  /** i18n key for the banner shown after a successful confirm when the screen
   *  declares no `redirect`. Default "kumiko.secretMint.done". */
  readonly doneMessage?: string;
};

export type SecretReveal = {
  readonly fields: readonly SecretRevealField[];
  /** i18n key. Default "kumiko.secretMint.title". */
  readonly title?: string;
  /** i18n key for the "this is the only time you see it" warning.
   *  Default "kumiko.secretMint.warning". */
  readonly warning?: string;
  /** i18n key for a neutral note shown as an info banner instead of the
   *  warning, for reveals that are not a one-time secret (e.g. "we sent a code
   *  to your inbox"). When set, `warning` is not shown. */
  readonly hint?: string;
  /** i18n key for the acknowledge button. Default "kumiko.secretMint.confirm". */
  readonly confirmLabel?: string;
  /** i18n key for a checkbox on the reveal card ("I have saved my recovery
   *  codes"). While unchecked, the confirm step's submit or the acknowledge
   *  button stays disabled. The tick is UI-only and never part of a payload. */
  readonly acknowledge?: string;
};

/** Mint form → one-time reveal → explicit confirm. The secret (API token,
 *  recovery codes) lives only in the write-handler's own success payload —
 *  no stored value backs it, so no query can redisplay it later. That gap
 *  is why this needs its own screen type instead of a flag on `actionForm`,
 *  which discards the success payload after extracting the navigation id. */
export type SecretMintScreenDefinition = ScreenFrame & {
  readonly type: "secretMint";
  /** Derived by buildAppSchema — see EntityEditScreenDefinition.urlPrefillFields. */
  readonly urlPrefillFields?: readonly string[];
  /** Help text under a field (field name -> i18n key), same as `ActionFormScreenDefinition.fieldDescriptions`. */
  readonly fieldDescriptions?: Readonly<Record<string, FieldTextRef>>;
  /** Query run without parameters when the form opens, like an actionForm `load` with `singleton: true`.
   *  Its result, cut down to the declared `fields`, replaces their defaults; the form only shows once
   *  the answer is in. Needs a query whose input is optional. */
  readonly load?: { readonly query: string };
  /** Submit is enabled without edits: values seeded from navigate `params` count as the
   *  user's intent. Every required field the layout hides with `visible: false` must hold a
   *  value, otherwise submit stays disabled (boot-checked against navigate `params`). */
  readonly submitPrefilled?: boolean;
  /** Derived by buildAppSchema — see ActionFormScreenDefinition.returnsSecret. */
  readonly returnsSecret?: true;
  /** Write-handler QN dispatched on submit. */
  readonly handler: string;
  readonly fields: Readonly<Record<string, FormFieldDefinition>>;
  readonly layout: EditLayout;
  /** Navigate here after the reveal is confirmed. Short id (same-feature) or
   *  a fully-qualified cross-feature screen QN — no result-id navigation
   *  form exists here (unlike `ActionFormScreenDefinition.redirect`), since
   *  the confirmed screen carries no entity id to thread through. */
  readonly redirect?: string;
  readonly cancelTarget?: string | false;
  readonly listScreenId?: string;
  readonly reveal: SecretReveal;
  /** i18n-key for the mint button. Default: renderer's own default. */
  readonly submitLabel?: string;
  /** Visual style of the mint button. Default "primary". */
  readonly submitStyle?: "primary" | "secondary";
  /** Proof-of-receipt step rendered on the reveal card in place of the bare
   *  acknowledge button — see `SecretMintConfirmStep` doc. */
  readonly confirm?: SecretMintConfirmStep;
};
