# WriteForm Section

Register a `projectionDetail` screen with a `kind: "writeForm"` section: a
self-persisting form embedded inside a record detail page, next to the
established `entityEdit` form for the same fields — so the two form kinds'
shared chrome (footer, submit button) can be compared side by side.

## What it shows

- `note-edit`, an `entityEdit` screen with one `title`/`category`/`priority`/
  `body` section
- `note-detail`, a `projectionDetail` screen whose only section is
  `kind: "writeForm"` with the identical field set, dispatching its own
  `note-desk:write:note:comment` handler on submit
- `note-triage`, an `actionForm`: `infoBand` draws the `assist` banner; the layout field
  options `badge` (`{ label, tone }`) and `hintField` (a value field as muted hint) and a
  `suffix` behind the number field. `FormProps.errorBanner` is not shown: no screen
  declaration reaches it
- a date `fillAction` on `note-triage`: the `reviewBy` field gets a "Suggest a date" button that runs
  `note-desk:query:note:suggest-review-date` with the picked `priority`, writes its `yyyy-mm-dd`
  `date` into the field and lists `facts` (a number and a formatted date from the same answer) under
  it until the date is typed over. `visible` hides the button unless the category is `bug`; its field
  names are checked at boot like `params`. A business failure of the query shows its own message
  instead of the generic one
- `optionsQuery` rows with `disabled`, `hint` and `aside`: the `plan` field of `note-triage`
  is a `display: "radio"` select with `radioVariant: "card"` fed by `note-desk:query:note:plan-options`. A row with
  `disabled: true` is greyed out and cannot be picked (unless it is the stored value) and shows its `hint` as the reason ("Needs a signed contract
  first"). `aside` is a right-aligned value such as a price on a card (select only, needs
  `radioVariant: "card"`; multiSelect rows take `disabled` and `hint`, not `aside`). The renderer only mirrors the rule and does not stop a direct write, so the write handler must
  reject a disabled value itself (here it throws `plan_unavailable`).
- `phoneRow` on the note list of `note-board`: in a native app the category stands under the title
  (`summaryField`), and a row's page starts with a card that opens `note-detail` (`link`). Field, column
  and screen names are checked at boot; the web renderer ignores the option
- `note-share`, a second feature in `src/note-share.ts` with a `secretMint` form that explains itself: `load` fills the start
  value from a query, `fieldDescriptions` puts help under a field, `optionDescriptions` a text under a
  checkbox. The reveal shows an app path as the full address (`display: "appUrl"`, with its own help text through `description`)
  and an instant as a date (`display: "date"`)
- an e2e layout-parity spec (`e2e/writeform-parity.spec.ts`) proving both
  submit buttons render the same width, sit right-aligned in their form's
  footer, and never stretch full-width — the regression this recipe guards
  against (fw#2681)

## Source

Feature entry point: `src/feature.ts` (registration); the entity and payload schemas live in `src/schema/note.ts`.

## Tests

```bash
cd samples/recipes/writeform-section
bun test
bun run e2e         # layout-parity spec + regenerates the committed screenshot
```
