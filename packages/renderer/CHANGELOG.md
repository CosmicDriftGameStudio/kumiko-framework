# @cosmicdrift/kumiko-renderer

## 0.427.0

### Patch Changes

- 4c23c5e: Action form previews take `display`, `placement`, `titleField`, `assistField` and `submitLabelField`; field labels and descriptions take `byField`.
  
  - `preview.display: "list"` shows facts and the list as name/value rows, however long the values (boot rule `action-form-preview/list-display-columns`: two columns, no footer).
  - `preview.placement: "beforeFields"` renders the panel above all fields through the new `RenderEdit` prop `aboveSections` (boot rule `action-form-preview/placement-with-section`).
  - `preview.titleField` takes the panel title from a flat result field, falling back to `title`.
  - `preview.assistField` shows a result field as a blue sparkles banner below the facts and list.
  - `preview.submitLabelField` takes the submit button label from a result field, falling back to `submitLabel`.
  - `FieldTextRef` accepts `{ byField, keys, otherwise }`, which picks the i18n key by the current value of another form field; the i18n guard collects all its keys and the boot rule `form/field-text-param-unknown-field` checks `byField`.
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: Action form preview options and byField texts
  detail: An actionForm `preview` takes `display: "list"`, `placement: "beforeFields"`, `titleField`, `assistField` and `submitLabelField`. A `fieldLabels` or `fieldDescriptions` entry takes `{ byField, keys, otherwise }` to pick the text by another field's value. Boot validation rejects `display: "list"` without exactly two list columns or with a footer, `placement` together with `section`, and an unknown `byField`.
  -->
- 9c25606: actionForm `redirect.onlyWith` makes the redirect depend on a result field and falls back to the success box.
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: actionForm redirect can depend on a result field and fall back to the success box
  detail: `redirect.onlyWith` names a flat field of the success payload. The form navigates only when that field is a non-empty string; otherwise it stays put and shows its `successMessage`, `successFacts`, `successItems` and `successLinks`, which boot now accepts next to a redirect that sets `onlyWith`.
  -->
- 4c23c5e: A projectionDetail chart section takes `actions` in its card title row, and a timeseries chart takes `yMax` for a fixed y axis.
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: Chart sections get title-row actions and a fixed y axis
  detail: `EditChartSection.actions` draws buttons top right in the chart card, like other section actions, and boot checks them the same way. A "timeseries" chart (dashboard panel or detail section) accepts `yMax`, e.g. 100 for a percentage, so the axis ends there instead of following data and thresholds.
  -->
- e86a633: Timeseries charts take threshold lines.
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: Threshold lines in timeseries charts
  detail: A timeseries chart (dashboard panel or detail chart section) takes `thresholds: [{ value, label?, tone?: "bad" | "warn" | "neutral" }]`. Each draws a dashed line over the full width with its label at the top left, colored from the theme status tokens, and the y axis grows to include the limit. Boot validation rejects thresholds on other chart kinds, a non-finite value or an unknown tone.
  -->
- e86a633: A read-only field (EditFieldSpec) and actionForm fact rows take `copyable`.
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: copyable on a field and on actionForm fact rows
  detail: A read-only field entry `{ field, copyable: true }` shows a copy button beside its value, and an actionForm `successFacts` / preview fact with `copyable: true` shows one in its name-value row. The button reuses the secret-mint copy button and its texts (`kumiko.secretMint.copy`, `kumiko.secretMint.copied`); an empty value gets none.
  -->
- 341f713: Dashboard and list design options, all opt-in. The one default change: number and currency columns in dashboard list panels are right-aligned and do not wrap.
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: Dashboards and lists gain opt-in design options for sub-line tone, unframed stat cards, bar chart details, segment rows, header subtitle and boolean pills
  detail: Stat panels take `subToneField` (a stat tone: default, positive, ok, warn or negative) to color the sub line. A stat-group takes `framed: false` (with layout cards, no label, subtitle or link) to draw separate cards without the outer frame, each with its sub line under the value. A stacked-bars chart takes `barValueLabels`, `highlightLast`, `hideYAxis`, `hideLegend`, `labelEveryBucket` and `lastBucketLabel: "date"`; a segment-bars chart takes `layout: "rows"`, `hideLegend` and `singleTone` (one tone for all dynamic segment keys, not with seriesTones or seriesColors). The `currency` format takes `amountIn: "major"` for whole-unit amounts, the `unit` format takes `minimumFractionDigits` and `maximumFractionDigits`. A dashboard takes `showTitle: true` for the screen title as page heading, `sideWidth: "wide"` for a 2/5 side column in main-side, and `headerSubtitle: { query, field }` to show a dynamic line under the title. A rowAction takes `inMenu: false` to stay out of the row menu. A dashboard list panel right-aligns number and currency columns and keeps them on one line. The boolean list format takes `trueTone` and `falseTone` (each needs its label) to draw a status pill.
  -->
- 726c8b6: Dashboard list rows can open their record as a popup (rowLink.presentation); a full detail page with a footer form scrolls in one place only.
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: Dashboard list rows can open their record as a popup, and a detail page with a footer form scrolls in one place
  detail: A dashboard list panel `rowLink` takes `presentation: "popup"` (with `screen` and `paramField`, the target a projectionDetail of the same feature) to open the row's record in a popup over the dashboard; the arrow link still points to the page, so a new tab or copy keeps working. Closing the popup reloads every panel of the dashboard. Boot validation rejects a popup with `screenField`, without `paramField`, or onto a screen that is no same-feature projectionDetail. On a full projectionDetail page with a footer form, header, tabs and footer stay visible and only the form content scrolls; before, the page and the form scrolled separately. A sticky table header now stays above the sticky row actions column, which used to paint over it while scrolling.
  -->
- 50c4902: Duplicated code in the forgot-password and unlock screens, the IMAP screens and row actions is shared; behaviour is unchanged.
  
  <!-- kumiko-changes
  feature: framework
  type: fix
  title: Email request screens, IMAP screens and row actions share their duplicated code
  detail: The forgot-password and account-unlock screens render one shared screen, the IMAP connect screens share their fields, and row actions share their base properties. Texts and test ids are unchanged; nothing to do for apps.
  -->
- e86a633: A projectionDetail can show a chart section fed from a detail query field.
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: projectionDetail chart section
  detail: A projectionDetail layout takes `{ kind: "chart", title, subtitle?, field, chart }`, where `chart` is the same config as a dashboard chart panel and `field` names a detail query output field holding the chart data. Sections with the same `id` stack in one tab. Boot validation rejects the section on any other screen kind and a `field` the query does not output. The renderer reads the section through the optional `Chart` primitive; a platform without one shows nothing.
  -->
- 3ecf59e: A projectionDetail in a drawer gets a pinned footer, disabled and outlined-icon actions, field actions, a second header badge and an opt-in Cancel on drawer forms.
  
  A drawer row action can name `headingFields`: row fields that fill `{name}` placeholders in its title and subtitle without being prefilled or sent.
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: Detail drawer polish, field actions, disabled actions, secondaryStatus, cancelInDrawer
  detail: `RowActionDrawer.headingFields` lists row fields that only fill `{name}` placeholders in title and subtitle, never the form values or payload; a prefill param of the same name wins, a missing value is empty text, boot checks the names against the row. `RowAction.disabled` shows an action but blocks the click while its `FieldCondition` holds. `display: "icon"` with `style: "secondary"` is an outlined icon button. `header.secondaryStatus` renders a second status badge, text and tone resolved like `status` (it shares `statusTones`). `EditFieldSpec.actions` puts buttons beside the value of a projectionDetail fields-section field, also when it is empty; boot rejects them on other screens and validates the actions. A file field with actions shows an outlined Download button. In a drawer only the record content scrolls and the footer writeForm stays pinned; the footer variant shows the fields, then a bordered row of right-aligned buttons. actionForm `cancelInDrawer: true` adds a Cancel button to its drawer that closes with the unsaved-input prompt. An unprocessable error with an untranslated `details.reason` now shows a non-empty `details.message`.
  -->
  
  An entityList can drop its automatic Edit action, a relatedList tones rows with a rule list and hides its row actions by parent record, row action buttons can show a pressed state, and a drawer action can show a back arrow.
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: entityList allowEdit
  detail: `EntityListScreenDefinition.allowEdit: false` suppresses the automatically added "Edit" row action; declared `rowActions` are unaffected. Default `true`.
  -->
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: relatedList rowTone rule list
  detail: `EditRelatedListSection.rowTone` also accepts an array of rules; the first matching rule decides the row tone. `fill: true` on a rule adds a light background in the tone color (`DataTableProps.rowFill`, table rows and cards; pinned cells carry the tint too) next to the left stripe. Boot checks the fields of every rule against the section's row query.
  -->
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: Row action active state
  detail: `active: { when, style? }` on writeHandler and drawer row actions draws an inline button (display button or icon) pressed while the row matches `when`: `aria-pressed="true"`, accent tint, or with `style: "danger"` filled destructive. A pressed and disabled button keeps its full colour but stays unclickable. `aria-pressed` only exists when `active` is declared. Boot checks the `when` field against the row fields.
  -->
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: relatedList rowActionsWhen
  detail: `EditRelatedListSection.rowActionsWhen` is a condition on the parent record, like `visibleWhen`. While it does not match, the list draws no row-action column, no bulk actions and no inline cell editing. Boot checks the field against the detail query's outputSchema.
  -->
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: Drawer row action back arrow
  detail: `RowActionDrawer.back: true` shows a back arrow left of the drawer title instead of the close cross on the right; it closes only this drawer and returns to the one underneath. With `width: "wide"` the stacked drawer covers a wide detail drawer completely. `DrawerProps.back` is the matching primitive prop. Field labels in forms and detail views no longer clip descenders.
  -->
  
  A projectionDetail writeForm file field uploads through a host entity, a stale action error banner clears, and a danger footer action is outlined.
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: projectionDetail writeForm file upload via uploadEntity, action error banner, outlined danger footer action
  detail: A file, image, files or images field in a projectionDetail writeForm section (tab section or footer) now needs `uploadEntity`: the entity whose file field of the same name the upload is stored as (`entityType` + `fieldName`, no record id), so a write handler that saves the file through that entity's executor (`executor.update({ id, version, changes: { attachment } })`) binds it and other record readers can download it. Boot rejects a form file field without `uploadEntity`, an unknown entity, and an entity without a file field of that name (`projection-detail/write-form-upload-entity-invalid`). Such a field always failed with 400 `unresolvable_field` before, so no working screen breaks. The detail's action error banner clears on the next successful write of that detail (footer or header action, related-list row action, inline cell edit). A footer action with `style: "danger"` is an outlined button with destructive text; its confirm rule is unchanged.
  -->
  
  A projectionDetail opened from a list row can fill a large popup, edit in place and show its file field as a box.
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: Popup drawer, flat detail header, in-place edit, file box, fill tint
  detail: `RowActionDrawer.width` and `ToolbarAction` drawer width take `"popup"`: the panel keeps 24px to every window edge, fills the rest (no 85vw cap), is rounded with the card colour; `"wide"` and the phone full screen stay. A drawer that hosts a projectionDetail with a `header` (and no `slots.header`) has no title bar: the detail shows its title, badges, subtitle and metrics as one flat block without a card (metrics left-aligned under the title), the tab strip below it with a full-width underline, header actions on the right next to the close cross, the tab content scrolls with 24px padding; summary, guidance, breadcrumb and the action error banner stay. The action error banner now also shows when the header has no card. The full page is unchanged. A drawer row or header action with `back: true` inside such a detail shows its form in place of the tab content (back button with outlined chevron, title and subtitle beside it, Cancel and Submit pinned below, fields side by side) instead of a second drawer; the tabs and the footer form stay mounted, so an unsent footer note survives. Back, Cancel, Escape and a tab click ask the same "discard unsaved input?" question when the form has input; Escape closes only the form, the cross closes the popup (with that question when the form is dirty); focus moves to the back button and returns to the trigger. Outside such a detail `back` still opens a drawer. The pinned footer form has 24px padding and the card colour in a drawer, no separator above its field row, and its buttons show an icon only when the action declares one (an id-derived icon, e.g. a chevron, no longer appears). A file field with field actions and a file shows as a bordered box (file icon, bold name, outlined Download and the actions on the right, wrapping on phones); without a file it shows a dash beside the action. A row tone rule with `fill: true` tints the row 4 % of the tone into the card colour and draws no stripe; a native select in a bad or critical filled row takes the tone as border, text and light background; the row hover colour now also covers the sticky actions cell.
  -->
  
  Typed footer input of a projectionDetail survives a tab switch and travels with a footer drawer action.
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: Footer drawer action carries the footer input, tab switch keeps it, icon optional on footer and field actions
  detail: A `kind: "drawer"` action of the detail's footer writeForm opens with the current footer input on top of its own prefill values, asks no "discard unsaved input?" question for that input, and after its submit the footer form takes the reloaded record as its new base. Switching tabs no longer asks that question for unsent footer input, because the footer form stays mounted; leaving the record and an in-place edit form still ask. Boot no longer requires an `icon` on footer and field actions, they render as labelled buttons. A default form inside a popup detail sits flush in the drawer body instead of adding its own card padding. Boot applies the footer rules to drawer actions too (`projection-detail/footer-write-form-invalid`): the id must differ from the screen's actions, `params` keys must not equal a footer field, and the target actionForm needs no `load`, must list every footer field in its layout (`visible: false` is enough) and must not mark one sensitive or password, since the submit stands for sending the footer input. A bad field reference in a field action now names the field and the action.
  -->
- 7996893: A projectionDetail can pin one writeForm as a footer under every tab, and a relatedList select column can be edited in place.
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: Footer form on a detail screen and an editable select cell in related lists
  detail: A writeForm section with `placement: "footer"` renders as a fixed footer under the tab content on every tab, is no tab of its own and sets no `handler`, `submitLabel` or `submitWith`. Each writeHandler action in its `actions` validates the form and sends its own payload plus the form values in one write. Boot rejects a second footer, a footer in a wizard layout, and a footer without a registered writeHandler action. A relatedList column can set `edit: { handler, when?, required? }` on a select field of the section's entity: where `when` holds the cell is a select, a choice writes `{ id, [field] }` through the handler and reloads the list and the host. `edit.field` names another select field of the entity: the column's cell then shows that field's dropdown, options and value, and writes `{ id, [edit.field] }`. A struck row does not strike the select. Native tables show the value instead of the select.
  -->
- 184b0f3: A list row action `kind: "drawer"` can open a `projectionDetail` in a wide drawer instead of a page.
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: Open a projectionDetail in a drawer from a list row
  detail: A rowAction `{ kind: "drawer", screen: "<projectionDetail id>", rowClick: true, width: "wide" }` opens the record's detail (tabs, related lists, header actions) in a drawer over the list; the row `id` is the record id. Related-list row actions of kind drawer open their actionForm in a second drawer. Closing the detail reloads the list. The `entity-list/detail-without-navigate` rule accepts such a rowClick drawer as the detail entry; `screen/drawer-target-not-action-form` allows a projectionDetail target from a rowAction.
  -->
- 4096b8d: document-draft editor returns to its caller, and drafts an app prints itself can no longer be finalized.
  
  <!-- kumiko-changes
  feature: document-draft
  type: improvement
  title: Draft editor returns to the calling screen; unfinalizedTemplates for app-printed drafts
  detail: Opened with `returnTo`, the editor shows a Back button and goes back there after finalize or discard, ahead of `subjectScreens`. The new option `unfinalizedTemplates` lists template slugs whose drafts stay open because the app prints them itself (for example one letter per recipient at send): `finalize` answers 422 `document_draft_not_finalizable`, the `blocks` query reports `finalizable: false` and the editor hides Finalize.
  -->
  
  <!-- kumiko-changes
  feature: document-draft
  type: improvement
  title: subjectAccess adds a role rule per subject type
  detail: The new option `subjectAccess` maps a subject type to an `AccessRule` that create, patch, save, finalize, revise, discard, blocks and by-subject check on top of `access`. A user who misses the rule gets the same 404 as for an unreadable subject. Keys must be in `subjectTypes`, otherwise boot fails; subject types without an entry stay governed by `access` alone.
  -->
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: returnTo can point back to an actionForm opened for one record
  detail: `resolveReturnTarget` now accepts an entity id for an `actionForm` screen as well as for `entityEdit` and `projectionDetail`, so a screen opened from a record's action form (such as the document-draft editor opened from a send mask) gets a Back button to that form.
  -->
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: A form's input survives a returnTo round trip
  detail: `navigateWithReturnTo` takes the host form's current values as an optional fifth argument `carry`. They stay in memory, come back when the opened screen jumps home through returnTo, and win over the loaded record, so the jump leaves without the "discard changes?" question and the form can be submitted right away. Without `carry` nothing changes, and a navigation without it drops carry left behind by an earlier visit.
  -->
  
  <!-- kumiko-changes
  feature: document-draft
  type: fix
  title: A rich text placeholder chip shows its text instead of HTML
  detail: In the draft editor a filled `richText` variable showed its raw markup in the chip, for example `<p>hiermit erhalten Sie …</p>`. The chip now shows the plain text; the printed document is unchanged.
  -->
  
  <!-- kumiko-changes
  feature: letter-foundation
  type: improvement
  title: Shorter file name for the merged letter PDF
  detail: The merged PDF is stored as `letter-<last 8 characters of the id>.pdf` instead of the full uuid, so a file column in a letter list no longer crowds out its neighbours. Existing letters keep their stored name.
  -->
- 4096b8d: `slots.sidebar` puts a component in a column next to the form of an edit screen.
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: slots.sidebar renders a column right of the form
  detail: On entityEdit, actionForm and configEdit screens, `slots.sidebar` shows a component in a sticky column from `xl`; the form column keeps its width, and the section navigation is dropped. Below `xl`, and outside the padded screen form, it renders under the sections. The component receives the live form values.
  -->
- 7996893: `FieldCondition` gains an `all` form that combines conditions on several fields with AND.
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: Field conditions can combine several fields with all
  detail: `{ all: [{ field: "stage", in: ["won", "partial"] }, { field: "approval", eq: "pending" }] }` holds while every entry holds, so a row action's `visible`, `visibleWhen`, `requiredWhen` and `lockedWhen` can depend on more than one field. Entries nest, boot rejects an `all` with fewer than two entries and checks every referenced field like a single condition.
  -->
- a32bd27: A form's sidebar column stays within the screen width on phones and tablets.
  
  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: Form sidebar no longer wider than the screen on phones
  detail: Below the xl breakpoint the sidebar stacks under the form and now takes the form's width. Before, it sized itself to its content, so a PDF preview in the sidebar pushed the card past the right edge of the screen.
  -->
- 853f844: Log redaction, the custom CSS filter, string trims and text parsing no longer slow down quadratically on long runs of the same characters; results are unchanged.
  
  <!-- kumiko-changes
  feature: framework
  type: fix
  title: Log redaction, CSS filter and string trims scan long inputs once
  detail: URL and email redaction in logs, the custom CSS function check, trailing slash, dash, equals and newline trims, and several parsers in the CLI, dev server and guards rescanned long runs of the same characters once per character. They now scan each run once. Output is unchanged.
  -->
- 0eec1dd: Origin and path trailing-slash trimming, sender address parsing and document text conversion run in linear time; master key versions in error messages sort numerically; the generated deploy/Dockerfile.dockerignore excludes .env* (except .env.example), .pem and .key files.
  
  <!-- kumiko-changes
  feature: framework
  type: fix
  title: Linear-time string trimming and parsing, numeric key versions in errors, .env* excluded from the image build context
  detail: Trimming trailing slashes from origins and routed paths, parsing the inbound sender address and converting document HTML to text no longer backtrack on long slash, whitespace or angle-bracket runs. The master key provider lists keyring versions in numeric order in its error messages, so version 10 follows version 2. The managed `deploy/Dockerfile.dockerignore` excludes `**/.env*` (except `.env.example`), `**/*.pem` and `**/*.key` from the build context; `kumiko sync-managed --write` refreshes the file.
  -->
- e86a633: Row and header actions explain why they are disabled, destructive actions can ask for a typed confirmation, and an entityList can show a trash. All opt-in.
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: Actions take disabledReason and typeToConfirm, entityList takes a declarative trash
  detail: A rowAction or header action (not a toolbar action) takes `disabledReason` (an i18n key, only valid together with `disabled`) shown as tooltip and accessible description while the action is disabled. A row, toolbar, header or bulk action with `confirm` takes `typeToConfirm`: `{ field }` (row actions: the row's value of that field) or `{ value }` (the only form for toolbar and bulk actions); the confirm dialog gets an input and the confirm button stays locked until the input matches exactly. An entityList takes `trash: {}` on a softDelete entity: a toolbar chip "Trash" lists only the deleted rows (server-side `onlyDeleted`, search is off in that view), the row action becomes "Restore" (the entity's restore verb), and the view shows the tenant's soft-delete period (`soft-delete:config:grace-days`, default 30) as "Permanently deleted after N days": the list query returns it as `retentionDays` with `onlyDeleted`, and the framework's cleanup job forgets the rows after that period. Boot fails for disabledReason without disabled, typeToConfirm without confirm, `{ field }` on a toolbar or bulk action, and trash on an entity without softDelete. The disabledReason and typeToConfirm checks also cover section actions (relatedList rowActions and toolbarActions, section `actions`, field actions). Boot also fails for a bulk action that points at a row action with typeToConfirm and sets none itself (set `confirm` and `typeToConfirm: { value }` on the bulk action), and for typeToConfirm on a bulk action that opens a form screen. Custom native primitives must render the new DataTableRowAction.disabledReason, DataTableRowAction.typeToConfirm and DialogProps.typeToConfirm themselves.
  -->
- 909e7da: List screens take `createIcon` to pick the symbol of the create button.
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: entityList and projectionList take createIcon for the create button symbol
  detail: `createIcon` (an IconKey) replaces the fixed "plus" on the list's create buttons: the header button (compact and normal) and the one in the empty state. Default stays "plus".
  -->
- 96f313f: Row menus show the action icons and stand out from the page; disabled menu entries show their reason readable below the label.
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: row menus show action icons, disabled entries show their reason readable below the label
  detail: The row actions menu now renders each action's icon and gets a stronger shadow and a minimum width, so it reads as a menu on a white list. A disabled entry with a reason, in the row menu and in the header overflow menu, stacks the label (still dimmed) and the reason (full opacity, wrapping, at most 18rem wide) instead of dimming both in one line. Entries without a reason render as before. Nothing to do for apps.
  -->
- 4c23c5e: `namedFilterFacet.allChip` adds a leading "All" chip to the chips display.
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: Named filter chips can lead with an "All" chip
  detail: `namedFilterFacet: { display: "chips", allChip: true }` puts an "All" chip first that clears the named filter, with its own hit count under `showCounts`. Select display always had it. Boot rejects `allChip` together with `defaultNamedFilter`, because the default would apply again right after "All".
  -->
- 0363ef6: Forms opened with initial values from the app shell (agent "open form", slash-command prefill) are prefilled again.
  
  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: Forms opened with initial values from the app shell are prefilled again
  detail: The browser route provider around the routed screen now only swaps the nav API and keeps the app's initial-values handoff slot, so `useNavigateWithInitialValues` called from the shell (agent "open form", slash-command prefill) reaches the form again.
  -->
- e86a633: optionsQuery rows can be disabled, carry a hint and a card aside.
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: Disabled, hint and aside on optionsQuery rows
  detail: A row of an `optionsQuery` result takes `disabled?: boolean` and `hint?: string` (select and multiSelect) and `aside?: string` (select only), all ready text from the query (no i18n key, the server computed it). A disabled row is not choosable in the dropdown, the radio list, the radio card and the checkbox list, and `hint` shows under its label like the description of a static availability hint (it replaces `description`). The value already stored stays choosable, and a disabled `default` row is not suggested. `aside` is the right-aligned text at the top of a radio card (e.g. a price) and only shows on a select with `display: "radio"` and `radioVariant: "card"`; multiSelect has no place for it. The renderer only mirrors the rule: a write whose payload holds a disabled option is not stopped by it, the write handler has to refuse it.
  -->
- c3994b1: A page head resolver's robots value reaches the HTML and the X-Robots-Tag response header.
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: Page head resolvers can set robots, sent as meta tag and X-Robots-Tag
  detail: PageHeadMeta takes robots (for example noindex, nofollow). The index HTML gets the robots meta tag and the production static server also sends an X-Robots-Tag header, so crawlers that skip the HTML obey it.
  -->
- e86a633: A plan card can list why it is blocked, and the plan catalog fills the reasons from the tenant's stock caps.
  
  <!-- kumiko-changes
  feature: billing-foundation
  type: improvement
  title: Blocked reasons on plan cards, filled from the catalog's stock caps
  detail: `PlanCard` takes `blockedReasons?: readonly string[]` (ready text): the card lists them and its button is disabled; a `ctaLink` renders as a disabled button with the link's label instead of a link, and the compact variant shows the reasons as a tooltip on that button. A `BillingPlanView` of the billing plans query takes the same optional `blockedReasons`, and the billing plans panel passes it on. `catalog.fit` (built with `defineBillingPlanFit({ capsForTier, stockCaps })`, the `StockCapSpec`s the app's write guards already use) fills it: a tier whose limit is below the rows the tenant already has lists "You use 5 apps, this plan allows 1." (the label is the translation of the spec's optional `label` key, else the field name), and `start-plan-checkout` and `switch-plan` answer 422 `plan_does_not_fit` for that tier. Without `fit` nothing changes.
  -->
- 51ea6b3: A pressed button gets the primary tint everywhere; the app tsconfig preset declares asset modules.
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: Readable pressed state on every button
  detail: A pressed button (chips, toolbars, facet chips) gets the primary tint (`border-primary bg-primary/10 text-primary`) from `DefaultButton` itself. On the default theme the former `bg-accent` looked like the idle secondary fill.
  -->
  
  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: Asset module types in the tsconfig preset
  detail: `presets/tsconfig.app.json` now ships declarations for `*.md`, `*.txt`, `*.woff`, `*.woff2`, `*.ttf` and `*.otf` imports through the Bun loader, so an app that extends the preset typechecks them without its own `.d.ts`. App-owned declarations of the same modules keep working.
  -->
- 81b60cf: actionForm preview: phone cards label every value, right-align labeled amounts, and the preview list columns get `emphasize` and `hideZeroOnCard`.
  
  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: Preview cards on a phone read like a small calculation
  detail: The preview table of an actionForm turns into cards on a narrow screen, where no column header is visible. Each value now shows its column label. Every `cardLabel` column of number or money type on its own card line, in any DataTable including entityList screens, now puts the name left and the figure right-aligned, like the totals card; labeled text and narrowInline values keep "Label: value". Two new options on a preview list column: `emphasize` draws the row's result bold with a rule above it on the card, `hideZeroOnCard` leaves a zero amount off the card while the table keeps it. Put signs in the labels ("− Paid", "= Open") and a card reads as rent minus payments equals open.
  -->
- 034add9: A projectionDetail layout takes `sectionStyle: "cards"` and its sections take `width: "half"`.
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: projectionDetail sections as cards, two side by side
  detail: `layout.sectionStyle: "cards"` draws every section as a framed card with its title in the card header instead of an unframed block with an uppercase label, also in tabs mode and for a section alone in its tab. `width: "half"` on a section puts two consecutive visible half sections in one row from `lg` up; a lone half section stays half width on the left. Boot rejects `width` without `sectionStyle: "cards"`, `width: "half"` together with `showOnNarrowOnly`, `sectionStyle: "cards"` together with `photosBeside`, and `sectionStyle` or `width` on an entityEdit screen, where they have no effect. The "on this page" navigation is not shown in cards mode.
  -->
- 4096b8d: projectionList `defaultNamedFilter` opens the list with one named filter active.
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: projectionList can open with a default named filter
  detail: `defaultNamedFilter` names one id of `namedFilters`. While the URL carries no filter, that chip is active and the filter is sent with every list and count query, also when the list is embedded as a dashboard screen panel. The user switches to another chip; the default itself cannot be switched off. Boot fails when the id is not in `namedFilters`.
  -->
- 39aca71: Drop dependencies nothing imports: `i18next` from the framework and `jsdom` from the renderer (DOM tests run on happy-dom). The root no longer pins `undici` and `js-yaml`; the versions the lockfile resolves without the pins carry no known advisory.
  
  <!-- kumiko-changes
  feature: framework
  type: fix
  title: Unused dependencies removed
  detail: The framework package no longer depends on i18next and the renderer package no longer depends on jsdom. Neither was imported. Apps that use i18next themselves keep their own dependency on it.
  -->
- 51ea6b3: Select fields take `radioVariant: "card"` for radio cards.
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: Explicit radio cards for select fields
  detail: A select with `display: "radio"` takes `radioVariant: "card"` for card choices with static or query options; an `aside` on optionsQuery rows no longer switches to cards by itself. Boot validation rejects `radioVariant` without `display: "radio"`. On multiSelect, optionsQuery rows take `disabled` and `hint`; `aside` is select only.
  -->
- 4c23c5e: A projectionDetail scopes metrics and the summary to tabs, places the metric band after the guidance on wide screens, stacks the banner title, shows a busy banner, resolves row-text labels on record and banner actions, and explains disabled overflow items.
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: Record detail: tab-scoped metrics and summary, banner layout and busy state, ref labels, disabled reasons in menus
  detail: `MetricSpec.showOnTabs` and `RecordSummarySpec.showOnTabs` show a metric or the summary only on the listed tabs (hidden while no tab is active, like header actions); boot rejects unknown section ids and non-tabs layouts. `metricsPlacement.wide: "after-guidance"` puts the metric band below summary, banner and steps on every viewport. `RecordBannerSpec.layout: "stacked"` draws the title bold above the text, and `RecordNotice.busy` swaps the icon for a spinner (still under `prefers-reduced-motion`). `RowAction.label` accepts `{ key, params }` like `confirm` and `disabledReason`, on record, banner and step actions; boot rejects it on list row actions (`screen/row-action-label-ref`). `ActionMenuItemSpec.disabledReason` shows under the label of a disabled overflow or page-header menu item. `showTitleInTab: true` on a section keeps its title as the card heading on a single-section tab, where it is otherwise hidden behind the tab name. `stepList.titleField` takes the section title from a record field (empty falls back to `title`; boot checks the field is in the query output). `header.secondaryStatusFormat` formats the second badge like `statusFormat` does the first, so no hidden translated field is needed.
  -->
- c3994b1: A related list reloads after a row write when the host's refreshToken stayed the same.
  
  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: Related list refetches itself when the host did not reload
  detail: After a row write the list refetches itself unless the host reload actually changed the refreshToken, so a skipped or failed host reload no longer leaves stale rows.
  -->
- 8e8e08d: A row action in a related list section now reloads the host record, so header actions follow the row change.
  
  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: Related list row actions reload the host record
  detail: A writeHandler row action in a relatedList section of a projectionDetail or edit screen now triggers the host's reload. Header actions and fields that depend on a value the row write changed on the host record no longer stay stale.
  -->
- 8e8e08d: A related list section can declare `struckWhen`, which greys out and strikes through the rows matching a field condition.
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: Related list rows can be struck through with struckWhen
  detail: `struckWhen: { field, eq | ne | in | notIn }` on a relatedList section draws matching rows muted and line-through, for example a lost offer line. The row-action column stays readable so an undo action is still legible. `DataTableProps` gains `rowStruck`; renderers without it ignore it.
  -->
- c3994b1: Input typed while a row write runs is kept; the host is not reloaded over it.
  
  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: Host reload after a row write checks unsaved input when the write finishes
  detail: RenderEdit decided at render time whether to reload the host after a related-list row write, so input typed while the write ran was dropped by the reload. The check now runs when the write completes.
  -->
- 5ee6f36: Renderer gaps from studio#629: `submit-prefilled-hidden-required` now counts drawer row actions with `params` as a source of the hidden required field, like navigate actions; translatable server hints, preview banner and submit lock, disabled toolbar actions, fact-label params, row params, copyable and chips columns, cap card sub-label, record-less dashboard header links and custom-panel visibleWhen.
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: Translatable hints, preview lock, disabled toolbar actions and more
  detail: All additions are optional. RecordNotice, RecordStep and RecordProgressStep take `i18nKey` (and `textI18nKey`/`detailI18nKey`) plus `params`; the literal stays the fallback. ActionFormPreview takes `bannerField`, `submitDisabledField` and `submitDisabledReasonField`. ToolbarAction takes `disabled: true | { query, field, eq }` and `disabledReason`. ActionFormSuccessFact takes `labelParams`. A row action's `confirm` and `disabledReason` may be `{ key, params: { placeholder: "rowField" } }`; code that indexes a catalog with `action.confirm` now needs a `typeof === "string"` narrowing. List columns take `copyable: true` and the format `chips` for a string[]. cap-overview rows take `subLabel`. A dashboard takes `headerNavigation` (navigate actions without a record) and a custom panel takes `visibleWhen`; `billingPlansPanel({ visibleWhen })` passes it through. Fix: a projectionDetail without tabs now also hides sections whose `visibleWhen` is false (before, only tabs mode honoured it).
  -->
- f71b685: Translations resolve the preferred locale across all bundles before falling back to the next locale, so an English-only feature bundle no longer beats a later German bundle. At the root URL the shell header and nav tree now see the rendered fallback screen as the active route.
  
  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: German apps no longer show English feature texts; root URL shows header and active menu entry
  detail: The translation lookup now asks every bundle for the current locale before trying the next locale stage, keeping bundle order (app overrides first) within a stage. Opening the app on `/` exposes the screen it renders there as `nav.route` for the shell header and nav tree (non-workspace apps).
  -->
- 473cd81: Tab strip: rounded inset focus ring, hover wash and a sliding active underline.
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: Tab strip gets a rounded focus ring, hover wash and a sliding underline
  detail: The default tab strip no longer leaves a square, clipped ring on a tab after a mouse click (Radix focuses the trigger from script, which Chromium treated as keyboard focus). Tabs get a soft hover background and a rounded inset focus ring for keyboard use only, and the active underline glides to the newly selected tab (not on resize or count loads, and disabled under reduced motion).
  -->
- bd5748a: New `useOnKeyChange` hook: runs a callback once per key change (a mutation or refetch) without a raw useEffect.
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: useOnKeyChange runs a callback once per key change without a raw useEffect
  detail: `useOnKeyChange(key, run, { initial })` calls `run(key)` when the key changes; `null` means not ready and keeps the last seen key, `initial: "skip"` only remembers the first key. Use it to fire a mutation or refetch once per key from app code that the no-raw-hooks guard keeps free of useEffect.
  migration: Effects that run once per key change (a mutation or refetch triggered by an id or status) should switch to `useOnKeyChange`; app repos need this to pass the no-raw-hooks guard.
  -->
- c3994b1: Carried host input is protected by the leave question while the target is open; the carry is consumed in an effect instead of during render.
  
  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: Carried form input is no longer lost silently when leaving the target
  detail: A form that jumps to another screen with its input carried (navigateWithReturnTo) now makes that target count as unsaved input, so leaving it any way but the jump back asks first. useCarriedReturnInput reads in its initializer and consumes in an effect, so a StrictMode double initializer keeps the carry.
  -->
- aa89fa9: The changelog of 0.426.0 no longer promises a fact test id.
  
  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: Changelog of 0.426.0 no longer promises a fact test id
  detail: The 0.426.0 entry for action form facts claimed a single-line fact row keeps its `...-fact-<n>` test id. It does not; tests select the row by its label and value text.
  -->
- 0ef8b2e: A `document` field with `formatting: "text"` keeps a value that holds only an image, divider or table, and drops such blocks from pasted content.
  
  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: Text-formatted document fields keep image-only values and filter pasted blocks
  detail: A `document` field with `formatting: "text"` treated a value without text as empty, so a document holding only an image, divider or table was stored as "". Only a value without text and without such blocks is empty now. In the template-resolver editor, pasted images, dividers, buttons, page breaks and step blocks are dropped in text mode and pasted tables keep their cell text as paragraphs; blocks already in the stored value stay untouched.
  -->
- 5ec3481: Row actions and previews hold up under review findings: a `rowClick` row action whose `disabled` condition matches no longer fires from a click on the row body (entityList, projectionList, relatedList), and a relatedList locked by `rowActionsWhen` ignores the row-body click of its `rowClick` action. An actionForm preview with `submitDisabledField` keeps the submit locked while the answer for the current values is pending. A cell editor select shows the chosen value at once and is locked while its write runs. The name column of a `display: "list"` preview and the dynamic submit label are translated once.
  
  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: Row-click, preview gate and cell editor review fixes
  detail: A rowClick row action honors `disabled` on the row body in entityList, projectionList and relatedList; a relatedList locked by `rowActionsWhen` ignores the rowClick action's row-body click. ActionFormPreviewPanel locks the submit while a `submitDisabledField` answer is pending (debounce window and in-flight query). DataTableCellEditor gains `disabled`; the relatedList cell editor shows the chosen value optimistically and locks the select during the write. The display "list" preview translates its name column like `titleField`. RenderEdit gains `submitLabelText` for already translated submit labels, so dynamic labels are no longer run through `translate` twice.
  -->
- dc0bceb: Renderer review fixes: facet counts follow the trash view, copy buttons use their own text keys and copy only text fields, a disabled button is wrapped only for a `disabledReason`, a drawer detail without a record id shows a record-not-found state, progress params must be strings or numbers, boot validation covers `amountIn` and fraction digits of list formats, highlighted bars fade without dimming their value labels, the one-line dashboard list shows `emptyLabel`, bundles in the user's language keep their order before the fallback language, and forgot-password and signup use a rate-limit text instead of the account-locked one.
  
  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: Renderer review fixes for trash facets, copy buttons, disabled buttons, charts and dashboard lists
  detail: Facet value counts ask for deleted rows only in the trash view. Copy buttons use the new keys kumiko.copy.copy and kumiko.copy.copied (locale packages updated) and a copyable detail field copies only text values. Button takes a disabledReason prop; a plain title on a disabled button is no longer wrapped. A list format with an unknown amountIn or invalid fraction digits fails boot. A new key auth.errors.rateLimitedRetry replaces accountLockedRetry on forgot-password and signup.
  -->
- d440709: New optional screen options for actionForm previews, confirmations, step lists and banners. Every option defaults to today's behaviour; the only visible change is the warning icon on warn, bad and critical record banners.
  
  - actionForm: `typeToConfirm` (fixed text or `{ field, inputField? }`) locks the submit until the text is typed, with `inputField` into an existing text field instead of an extra input; a field's `markRequired: true` draws the asterisk without the required gate; reference values in `fieldDescriptions` placeholders show their display label.
  - actionForm preview: banners take `title`/`titleI18nKey`; `bannerAction` adds a link to a `bannerField` banner that sets `showAction: true` (boot checks the target screen); `assistField` honours `tone`; `lockedWhileIncomplete` locks the submit while required fields are empty, with a reason panel or as `true` without one; the list takes `emptyText` and `showHeader: false`; `display: "list"` accepts a third column as a type prefix.
  - Lists and records: `confirmTitle` (text, or `{ key, params }` from the row like `confirm`) on row, toolbar, bulk and record actions; `headingFields` on the toolbar drawer; `inMenu: true` keeps the row click action in the row menu; column `concealed: true` shows a lock.
  - projectionDetail: `summary.placement: "after-metrics"`, step list `subtitle`/`subtitleField`, section `tabBadge`, steps `disabledReasonVisible`.
  - cap-overview: `CapSpec.tierLabels` passes the tier's display name as `{tierLabel}` in `subLabelParams`.
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: New optional screen options for actionForm previews, confirmations, step lists and banners
  detail: actionForm knows typeToConfirm, the required asterisk without the required gate, banners with title and action, and preview lists without header row or empty text. projectionDetail knows the AI hint below the metrics, step list subtitles, text badges on tabs and the warning icon on warning banners. Lists take confirmTitle, inMenu: true and concealed columns.
  -->
  
  <!-- kumiko-changes
  feature: cap-overview
  type: improvement
  title: Tier display names in caps usage
  detail: A cap spec takes tierLabels; caps:usage passes the tier's display name as {tierLabel} next to {tier} in subLabelParams.
  -->
- 909c26c: kumiko-upgrade no longer stops with "invalid codemod path" on apps older than 0.418: changelog entries whose codemod script was removed no longer carry a codemod path.
  
  <!-- kumiko-changes
  feature: framework
  type: fix
  title: kumiko-upgrade no longer aborts on removed codemods
  detail: Changelog entries whose codemod script was deleted no longer carry a codemod path, so `kumiko-upgrade --apply` from an older marker runs through instead of stopping with "invalid codemod path". Breaking entries among them show up as manual steps. Nothing to do.
  -->
- Updated dependencies [c3994b1]
- Updated dependencies [4c23c5e]
- Updated dependencies [9c25606]
- Updated dependencies [4c23c5e]
- Updated dependencies [e86a633]
- Updated dependencies [af73a16]
- Updated dependencies [e86a633]
- Updated dependencies [341f713]
- Updated dependencies [726c8b6]
- Updated dependencies [50c4902]
- Updated dependencies [268beed]
- Updated dependencies [0963398]
- Updated dependencies [e86a633]
- Updated dependencies [3ecf59e]
- Updated dependencies [7996893]
- Updated dependencies [184b0f3]
- Updated dependencies [4096b8d]
- Updated dependencies [23e3d73]
- Updated dependencies [c3994b1]
- Updated dependencies [7996893]
- Updated dependencies [c3994b1]
- Updated dependencies [23e3d73]
- Updated dependencies [fef2abd]
- Updated dependencies [23e3d73]
- Updated dependencies [0963398]
- Updated dependencies [c3994b1]
- Updated dependencies [f42def8]
- Updated dependencies [c3994b1]
- Updated dependencies [853f844]
- Updated dependencies [0eec1dd]
- Updated dependencies [e86a633]
- Updated dependencies [909e7da]
- Updated dependencies [c3994b1]
- Updated dependencies [ee0e378]
- Updated dependencies [4c23c5e]
- Updated dependencies [24673cd]
- Updated dependencies [e86a633]
- Updated dependencies [623e88d]
- Updated dependencies [e7a3b4b]
- Updated dependencies [51ea6b3]
- Updated dependencies [81b60cf]
- Updated dependencies [f71b685]
- Updated dependencies [034add9]
- Updated dependencies [4096b8d]
- Updated dependencies [23e3d73]
- Updated dependencies [42c9d22]
- Updated dependencies [39aca71]
- Updated dependencies [51ea6b3]
- Updated dependencies [4c23c5e]
- Updated dependencies [8e8e08d]
- Updated dependencies [5ee6f36]
- Updated dependencies [3e00c72]
- Updated dependencies [3c4d3bd]
- Updated dependencies [7789ce5]
- Updated dependencies [a316ed9]
- Updated dependencies [e5e2407]
- Updated dependencies [b1eb9f1]
- Updated dependencies [f64d166]
- Updated dependencies [a77f453]
- Updated dependencies [195af25]
- Updated dependencies [dc0bceb]
- Updated dependencies [5a1fe99]
- Updated dependencies [d440709]
- Updated dependencies [1fff5d3]
- Updated dependencies [909c26c]
- Updated dependencies [e4d3302]
  - @cosmicdrift/kumiko-framework@0.427.0
  - @cosmicdrift/kumiko-types@0.427.0

## 0.426.1

### Patch Changes

- 9ccb3c0: actionForm fact rows keep emphasize, a submitThrough handoff wraps one submit only, aiAssist gets the handoff prefill, and a document field without an editor keeps an HTML value.
  
  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: actionForm facts, submitThrough and document fallback fixes
  detail: `Metric` (tile) and `StatCard` accept `emphasize`, so an emphasized preview fact is highlighted in tiles. A `submitThrough` handoff applies to the first successful submit only; a form that stays open writes to its own handler afterwards. With `load.passPrefill`, an aiAssist query receives the same prefill (drawer or handoff values) as the load query. A `document` field without a registered document editor edits plain text in the textarea and still stores and reports HTML.
  -->
- 2377b8b: Renderer layout review fixes: the focus rail "More" tile follows ancestry, collapsible sections report late `defaultOpen` openings, ruled legend terms wrap, pageHelp docs match the button.
  
  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: Focus rail More state, collapsible onOpenChange and ruled legend wrapping
  detail: The focus rail's More tile is active only when a hidden group holds the active screen outside every shown tile. CollapsibleSection calls onOpenChange(true) when defaultOpen flips to true after mount (the mount-time value still does not). In a ruled legend grid the term cells now wrap (min-w-0, break-words) instead of overflowing the fixed 13rem column. pageHelp docs and JSDoc describe the labelled Explanations button and the page-help/unsupported-site rule. Tests added for focus rail entries, workspace-less screen links, intro box branches and referenceLabelText.
  -->
- Updated dependencies [56161fd]
- Updated dependencies [ac3d140]
- Updated dependencies [c1387f3]
- Updated dependencies [70b9411]
- Updated dependencies [70345d9]
- Updated dependencies [86afac6]
- Updated dependencies [2377b8b]
- Updated dependencies [35806b4]
  - @cosmicdrift/kumiko-framework@0.426.1
  - @cosmicdrift/kumiko-types@0.426.1

## 0.426.0

### Minor Changes

- 2e9782d: The key figures of an action form preview and success box now line up as a name-value list with the values in one column, and a figure marked `emphasize` (such as a total) is bold with a rule above it. A preview table can carry footer rows (`list.footer`, such as a sum row and the total claim) inside the table, and the preview panel is now a normal titled section instead of a beige hint banner.
  
  <!-- kumiko-changes
  feature: renderer
  type: breaking
  title: Action form facts render as a name-value list
  detail: Single-line `facts` of an actionForm preview or success box render through the new core primitive `KeyValueList` (label left, value right-aligned) instead of one text line "Label: Value". `ActionFormSuccessFact` gains `emphasize`. A fact row keeps its `...-fact-<n>` test id; its text is no longer "Label: Value". `ActionFormPreviewList` gains `footer` (rows of label plus column-to-result-field cells, optional `emphasize`), rendered through the new `DataTable` prop `footerRows` in the table's tfoot. The preview panel renders as a `Section` (white surface, title, table) instead of `Banner variant="hint"`; error and loading states stay banners. Boot rule `action-form-preview/footer-column-unknown` rejects a footer cell for a column the list lacks.
  migration: A custom primitive set adds `KeyValueList: ComponentType<KeyValueListProps>` (rows with key, label, value, optional emphasize and testId) and renders `DataTable` `footerRows`. Tests that read the old "Label: Value" text read the label and value cells instead; tests that expect the preview in a hint banner expect a section.
  affects: renderer, ActionFormSuccessFact, KeyValueList, CorePrimitives, ActionFormPreviewFooterRow, DataTable footerRows
  -->

### Patch Changes

- e1940a6: A dashboard list panel column applies its declared `renderer` FormatSpec.
  
  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: Dashboard list panels format dates and other FormatSpec columns
  detail: A list panel column with `renderer: { format: "date" }` (or any other FormatSpec) showed the raw value, such as the ISO date `2026-11-16`. The table, the card view and the one-line panel now format it in the user's locale, as an entityList column does.
  -->
- 2e9782d: An empty read-only field with a format renderer shows "—" instead of nothing.
  
  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: Empty read-only fields with a format renderer show the placeholder
  detail: A readOnly field with a FormatSpec renderer (date, timestamp, enumOption and the other built-in formats) rendered an empty string for a null, undefined or empty value, so its label stood alone on a detail page. It now renders EMPTY_VALUE_PLACEHOLDER like a read-only field without a renderer. priority keeps its own emptyLabel; list cells are unchanged. Nothing to do for apps.
  -->
- 2e9782d: `ExtensionSectionProps.reloadHost` lets an extension section reload the host record after its own write.
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: Extension sections can reload the host record
  detail: ExtensionSectionProps gains the optional reloadHost(). Wherever the host screen can refetch its record (entityEdit and projectionDetail sections and slots: header, titleAction, afterForm, afterSection, footer), it refetches the detail query, so derived host content such as next-step guidance updates after the section wrote data itself. It is undefined in list-header and dashboard mounts. Additive, nothing to do for apps.
  -->
- 2e9782d: A trailing row-action column of a wide list stays visible at the right edge from md.
  
  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: Row-action column of wide lists no longer scrolls out of view
  detail: A list whose last column is a row action (rowActionLink or display button) now pins that column to the right edge from md, with the same background as the "⋯" column, so the action stays reachable when the columns are wider than the screen. When the list also has a "⋯" column, that column keeps the edge and the row-action column scrolls in flow. Nothing to do for apps.
  -->
- Updated dependencies [2e9782d]
- Updated dependencies [1f0d1da]
  - @cosmicdrift/kumiko-types@0.426.0
  - @cosmicdrift/kumiko-framework@0.426.0

## 0.425.1

### Patch Changes

- e960a41: The release writes changes.json in Biome's format, so a version commit with `affects` lists passes the lint step.
  
  <!-- kumiko-changes
  feature: framework
  type: fix
  title: The release writes changes.json in Biome's format
  -->
- Updated dependencies [e960a41]
  - @cosmicdrift/kumiko-framework@0.425.1
  - @cosmicdrift/kumiko-types@0.425.1

## 0.425.0

### Minor Changes

- 34cf35e: Removes four deprecated aliases: `MoneyRead.amountMinor`, the `{ subjectField }` event PII form, `injectSchema` on host dispatch results and `billing.stripe.webhookPath`.
  
  <!-- kumiko-changes
  feature: core
  type: breaking
  title: Deprecated money, PII, schema and webhook aliases removed
  detail: Rehydrated money values no longer carry `amountMinor`; `amountScaled` holds the same value. `r.defineEvent` `piiFields` no longer accepts `{ subjectField: "<field>" }`. `HostDispatchResult` and `DevHostDispatchResult` no longer have `injectSchema`. `runProdApp` billing no longer reads `stripe.webhookPath` as a fallback for the webhook route.
  migration: Read `amountScaled` instead of `amountMinor`. Write `piiFields: { x: { personal: { of: "<field>" } } }` instead of `{ subjectField: "<field>" }`. Drop `injectSchema` from host dispatch results. Move `billing.stripe.webhookPath` to `billing.webhookPath`.
  affects: amountMinor, subjectField, injectSchema, webhookPath
  -->
- 34cf35e: The `currency` cell format takes an ISO 4217 code and formats the amount with Intl in the UI locale.
  
  <!-- kumiko-changes
  feature: renderer
  type: breaking
  title: Currency cells format with Intl and an ISO currency code
  detail: `{ format: "currency", currency: "EUR" }` renders an integer amount in the currency's minor unit (`4250` or `"4250"` for 42.50 EUR) through `Intl.NumberFormat` with the currency's decimals, grouping and symbol position of the UI locale, for example `1.234,50 €` in German and `€1,234.50` in English. An optional `locale` overrides the UI locale. The old `symbol` option is gone: it only appended the symbol to the raw value without grouping or decimals. A missing or malformed currency code or a non-numeric value renders the raw value.
  migration: Replace `renderer: { format: "currency", symbol: "€" }` with `renderer: { format: "currency", currency: "EUR" }` (ISO 4217 code). The value is an integer in the currency's minor unit: multiply a major-unit amount by 10^decimals of its currency (×100 for EUR, ×1 for JPY, ×1000 for KWD).
  affects: "currency"
  -->
- 34cf35e: `SenderFrame` is removed; `SenderSheet`, `DrawnFilter`, `DrawnPanel` and `DrawnWand` are no longer exported from `@cosmicdrift/kumiko-renderer/web`.
  
  <!-- kumiko-changes
  feature: renderer
  type: breaking
  title: Unused web exports removed
  detail: `SenderFrame` had no user in the framework, enterprise or any app and is deleted. `SenderSheet` and the icons `DrawnFilter`, `DrawnPanel` and `DrawnWand` stay as internals of the message thread, the data-table toolbar, the sidebar and the AI text field but leave the public `/web` entry. `PhotoSlots` and `PreviewWidthFrame` stay public.
  migration: No known app imports these names. An app that does wraps a letter in its own `Card`, and picks icons through the `icon` props of the primitives.
  affects: SenderFrame, SenderSheet, DrawnFilter, DrawnPanel, DrawnWand
  -->
- 34cf35e: The props type of the `Drawer` widget from `@cosmicdrift/kumiko-renderer/web` is renamed to `DrawerPanelProps`.
  
  <!-- kumiko-changes
  feature: renderer
  type: breaking
  title: Drawer widget props type is DrawerPanelProps
  detail: `@cosmicdrift/kumiko-renderer/web` exported a `DrawerProps` type that differed from the `DrawerProps` primitive contract of `@cosmicdrift/kumiko-renderer`. The widget type is now `DrawerPanelProps`; the contract keeps its name.
  migration: Replace `import type { DrawerProps } from "@cosmicdrift/kumiko-renderer/web"` with `DrawerPanelProps`.
  affects: DrawerProps
  -->
- 34cf35e: `formatMoney(amountMinor, currency, options)` and `formatMoneyValue(value, options)` take an options object with `locale`, `minimumFractionDigits`, `maximumFractionDigits`, `signDisplay` and `notation` instead of positional `locale` and `fractionDigits`. An unknown currency code now formats the amount as a plain decimal instead of printing the raw minor integer.
  
  <!-- kumiko-changes
  feature: renderer
  type: breaking
  title: formatMoney takes an options object
  detail: Apps wrote their own money formatters for whole-euro display, compact notation and hiding the sign of a rounded zero. formatMoney now covers these through Intl options.
  migration: Replace `formatMoney(minor, currency, locale, digits)` with `formatMoney(minor, currency, { locale, minimumFractionDigits: digits, maximumFractionDigits: digits })` and `formatMoneyValue(value, locale)` with `formatMoneyValue(value, { locale })`. Replace own compact or no-sign-zero money formatters with `notation: "compact"` and `signDisplay: "negative"`.
  affects: formatMoney
  -->
- 34cf35e: Money is an integer in the currency's minor unit on every path. `createMoneyField` write payloads, zod schemas, events and read rows all carry `{ amount, currency }` with `amount` in minor units (cents for EUR, 0 decimals for JPY, 3 for BHD); `flattenMoney` no longer multiplies by 100 and rejects non-integer amounts and bare numbers, read rows drop `amountScaled`, and form derivations no longer convert. `toMinorUnits`/`toMajorUnits` take the currency and scale by `currencyDecimals`; `MINOR_UNIT_SCALE`, `moneyPayloadToMinorUnits` and `moneyAmountToMinor` are removed.
  
  <!-- kumiko-changes
  feature: framework
  type: breaking
  title: Money amounts are integers in minor units everywhere
  detail: Top-level money fields used major units on write and read while embedded rows, aggregates and template variables used minor units, and the database scaled by a flat 100 regardless of currency. Now every path carries the same integer in the currency's minor unit; only input widgets and formatters convert.
  migration: Multiply every top-level money amount you send or seed by 10^decimals of its currency (×100 for EUR). Stored events and rows of two-decimal currencies need no change: they already hold minor units. Amounts stored before this release in a currency without two decimals (JPY, KRW, BHD, KWD and others) were scaled by a flat 100 and now read wrong by that factor (JPY 100 times too large, BHD 10 times too small); correct them once through the entity executor before upgrading. Replace reads of `amountScaled`/`amountMinor` with `amount`. Remove own ×100/÷100 wire helpers. Pass the currency to `toMinorUnits(amount, currency)` and `toMajorUnits(amount, currency)`. Replace `moneyAmountToMinor(x, c)` with `toMinorUnits(x, c)` from `@cosmicdrift/kumiko-types`.
  affects: all
  -->
- 34cf35e: All CorePrimitives are required; tests build their primitives with `createStubPrimitives` from `@cosmicdrift/kumiko-renderer/testing`.
  
  <!-- kumiko-changes
  feature: renderer
  type: breaking
  title: Every CorePrimitive is required, createStubPrimitives replaces partial test stubs
  detail: The 25 primitives that were optional only so partial test mocks kept compiling (Drawer, Tabs, PageHeader, StatusBadge, Metric, FillContainer, StepBar, ActionOverflowMenu and others) are now required in `CorePrimitives`. The renderer no longer carries fallback branches or "primitive not registered" warnings for them; screens always render through the registered primitive. `createKumikoApp({ primitives })` still takes a partial override merged over `defaultPrimitives`, so apps that only use createKumikoApp change nothing. `createStubPrimitives(overrides)` from `@cosmicdrift/kumiko-renderer/testing` returns a complete registry whose entries render nothing, with the overrides on top; it needs no DOM.
  migration: Replace hand-written `CorePrimitives` objects in tests (`const p: CorePrimitives = { ... }` or `{ ... } as unknown as CorePrimitives`) with `createStubPrimitives({ ... })`. Code that builds a full `CorePrimitives` value outside createKumikoApp must supply all 43 entries. Remove checks like `primitives.Drawer !== undefined`.
  affects: CorePrimitives
  -->

### Patch Changes

- 49e723e: `CollapsibleSection` reports when the user opens or closes it through the new optional `onOpenChange` prop.
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: CollapsibleSection gets onOpenChange
  detail: The callback receives true or false whenever the user opens or closes the section, so a screen can defer expensive content until the section is open. defaultOpen does not trigger it, and children are still always rendered.
  -->
- 34cf35e: The approval list shows who requested a change to approvers who are no admins, and its phone card puts the current and the new value on their own labelled lines. An open request stays visible at its field after a reload and names the requested value, and an empty approval list says that nothing awaits approval. The approval screen and its nav entry now also reach the roles that may file a request, so more people see the "Approvals" entry.
  
  <!-- kumiko-changes
  feature: field-approval
  type: fix
  title: Requester name for every approver, readable phone card, open request at its field
  detail: field-approval:query:pending-changes now returns requestedByName, the requester's display name (never the email), so the list no longer depends on the admin-only member directory and shows the name to every approver; requestedBy stays in the row. On the phone card the field label stands above the record, current and new value each take a labelled line, and requester and date share one; the date keeps date and time together. The edit form asks pending-changes for the record's open requests when field-approval is mounted and shows "Awaiting approval" at each such field, also after a reload; the requester sees their own requests, approvers see all they may read. A requester who may write but not read the field sees that the request is open, never its value. A requester's second request on the same field replaces their own open one. When the caller may read the requested value, the field says "Requested: DE89… · awaiting approval" (key kumiko.form.fieldApproval.pendingValue, formatted like the field's read-only value, a document field as plain text); a writeOnly field, a reference field (its value is a record id, not a label) and a request without a readable value keep "Awaiting approval". pending-changes masks writeOnly fields like every other read: currentValue, the requested value and the record label come back as true (set) or null, never in plaintext, also for approvers. The approval screen and its nav entry are listed for the union of approverRoles and the feature's access roles (before: approverRoles only, when set), so requesters can find and withdraw their requests; who sees the nav entry changes accordingly, while each row stays filtered (requesters see their own requests, approvers all they may approve, other roles none). The empty approval list reads "No changes awaiting approval." (de, es, fr, it translated). Nothing to do for apps; screenshot tests of the edit form and the approval list change.
  -->
  
  <!-- kumiko-changes
  feature: field-approval
  type: fix
  title: A request no longer silently replaces someone else's open request
  detail: field-approval:write:request-change overwrote another user's open request on the same field and made the caller its requester, so the first requester lost the request without notice. It now fails with reason field_change_request_pending_by_other (i18n key errors.fieldApproval.requestPendingByOther, en, de, es, fr, it); the caller's own open request can still be changed, and approvers still write the field directly. Re-filing pins the version the handler checked, so two requests filed at the same moment on a decided request end in a version conflict for the second instead of one replacing the other. On a record (pending-changes with an entityId) a writer who would have to request the field gets a row for another user's open request without value, current value, requester or name (canApprove and filedByCaller false); the approval list without an entityId is unchanged. The edit form shows "A change request for this field is awaiting approval" (key kumiko.form.fieldApproval.pendingByOther) at such a field instead of "Request change", and the request drawer leaves the field out. Apps whose tests expect no rows from pending-changes for such a writer on a record now get that one row without value.
  -->
  
  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: Withdraw runs once, a refused config reset shows its error
  detail: "Withdraw request" is disabled while its call runs, so a double click no longer sends a second reject-change that failed after the first had withdrawn the request. A config screen reset that is written at once (an override equal to the inherited value) ignored a refused write and reloaded the cascade; it now shows the error like a refused save and reloads nothing. RenderEditControls gains showSubmitError(error), which shows the failure of a write the host ran outside submit the way a failed save shows. Nothing to do for apps.
  -->
- 34cf35e: Field approval gets its UI. A form keeps one Save: a user who may write but not approve a gated field sees it read-only with "Request change", and a drawer files the changed gated fields in one batch with "Submit for approval". An open request shows "Requested: <value> · awaiting approval" under the field and, for its requester, "Withdraw request". Approvers edit the field directly. A save the server still refuses shows a field error only. The `field-approval` feature ships the screen `field-approval:screen:field-change-requests` with approve, reject and withdraw row actions and a nav entry in the tenant admin area.
  
  <!-- kumiko-changes
  feature: field-approval
  type: fix
  title: Approval-gated fields are read-only with a request drawer
  detail: Approval-gated fields are read-only with a request drawer. A user who may write but not approve a gated field sees it read-only with 'Request change'; the drawer lists all such fields of the form and files only changed ones in one batch with 'Submit for approval'. An open request shows 'Requested: <value> · awaiting approval' and, for its requester, 'Withdraw request'. pending-changes returns gatedFields for an entityType; entityId null answers for a record not created yet. A denied save shows a field error only. createFieldApprovalFeature registers the list field-approval:screen:field-change-requests (record, field, current and new value, requester, time; approve and reject for approvers, withdraw for the requester) and the nav entry field-approval:nav:field-change-requests in the tenant admin area. Values only show to callers who may read the field. Nothing to do for apps; approverRoles adds approver roles to the list and nav: { parent, order, workspaces, adminArea } moves the entry.
  -->
  
  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: Request drawer: own field ids, no toast over Save
  detail: A form rendered inside another form (the request drawer, the create-reference dialog) gives its fields ids of their own (`kumiko-edit-<scope>-<field>`), so a label in the drawer names the drawer's field and not the locked one behind it; top-level forms keep `kumiko-edit-<field>`. A field locked only by the approval keeps the cell it has while editable instead of taking the whole row. The pending hint and its links wrap as one row with a gap. Filing a request shows no toast any more (it covered the form's Save); the hint at the field is the answer and is announced to screen readers (`role="status"`, new `Text` prop `announce`). Apps whose tests select a drawer or dialog field by `kumiko-edit-<field>` select it by label or by the field's test id instead.
  -->
- 34cf35e: List columns can label their phone card line with `cardLabel: true`, e.g. "Current value: DE02…".
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: cardLabel puts the column label in front of a phone card line
  detail: A list column with cardLabel: true starts its phone card line with the column label ("Current value: …"); the value moves below the label as a whole before it breaks inside. The table keeps the label in the header only. Works for entity and projection lists.
  -->
- 34cf35e: The sidebar scrolls the active entry into view when it opens and when the route changes, so a long navigation no longer hides where you are.
  
  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: Sidebar scrolls the active entry into view
  detail: NavTree calls scrollIntoView({ block: "nearest" }) on the active entry on mount and when the active screen changes, also after it opened a collapsed container to show the entry. The list only moves when the entry is out of view, and collapsing another container afterwards does not pull it back. Nothing to do for apps.
  -->
- 49e723e: Lists and tables with many amounts and numbers render faster because the number formatters are reused.
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: Number and money formatting reuses its formatters
  detail: formatMoney, the number and unit cells of applyFormatSpec, formatDocumentPercent, read-only number fields and the number value chips of a form field keep one Intl.NumberFormat per locale and option set instead of building one per value, and remember the resolved locale per input. The cache is capped and cleared when full, because locale and currency can come from user data. Output is unchanged.
  -->
- 34cf35e: Forms save through their one Save button. A note typed into the notes section of an edit form is written with the form's Save. Resetting a config value to its inherited value marks the field and saves with the form. A failed footer action no longer leaves its values in the form. The layout editor blocks publishing and applying while the layout has unsaved changes. Actions on a projection detail ask before they discard input typed into a write form.
  
  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: Forms save through their one Save button
  detail: The notes section inside an edit form has no own add button any more; a typed note counts as unsaved input and is written by the form's Save (addNote), a standalone notes section keeps its button. On a config edit screen "Reset" sets the field to the inherited value and the reset is written with Save (config:write:reset), typing after a reset writes the typed value instead; a reset to a value equal to the current override changes nothing visible and is not saved. A footer action with a patch (for example "Save as urgent") sends its patch with this one submit only; when the write fails the patch is not kept in the form, so the next Save does not send it. The layout editor disables "Publish drafts" and "Apply to templates" while the layout has unsaved changes and says to save first (key documentDesigner.usedBy.saveFirst, de, es, fr, it translated). On a projection detail, an action that does not submit a write form asks "You have unsaved changes in this form…" while a write form section holds typed input, as entityEdit does; the action named in submitWith sends the input without the question. Nothing to do for apps.
  -->
- 34cf35e: Display fixes found on app screenshots: phone cards, tabs, nav labels, result tables, month values and file links.
  
  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: Active tab stays visible when the tab bar grows
  detail: When tab counts load later and the tab bar gets wider, the active tab is scrolled back into view on every size change, not only when the tab changes.
  -->
  
  <!-- kumiko-changes
  feature: framework
  type: fix
  title: A column hidden on phones no longer becomes the card badge
  detail: `cardColumnRoles` skips `hideOnNarrow` select columns in the status fallback, as it already did for `cardBadge` columns.
  -->
  
  <!-- kumiko-changes
  feature: template-resolver
  type: fix
  title: Shorter nav labels, translated content folders and layout presets
  detail: The all-tenants audit log nav label is shorter in every locale so it fits the sidebar. The template-resolver content tree labels its folders and its root through `template-resolver.folder.<segment>` and `template-resolver.nav.content`; a `TreeNode` can carry a `labelKey` that the nav tree translates, falling back to the raw label; the sidebar search matches the translated label. The branding layout preset select shows translated option labels. All texts ship in English, German, Spanish, French and Italian.
  -->
  
  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: Result tables keep the data table cell padding
  detail: `ResultTable` and `ComparisonTable` without `card` pad their cells with `px-2` like `DataTable`, so neighbouring columns no longer run together.
  -->
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: Month format for year-month text
  detail: The new cell format `{ format: "month" }` shows a `YYYY-MM` value as month and year in the user's locale ("June 2026"). An entityList text field declared with `format: "month"` uses it by default; other values stay as they are. The list-table-options recipe shows it.
  -->
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: File links in lists read as downloads
  detail: A file cell in a list shows a download icon before the file name and is labelled "Download: <name>" (`kumiko.field.file-list.downloadNamed`, in all locale packages).
  -->
  
  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: Boot warning for a file column a phone cannot reach
  detail: Boot warns with `list/hidden-file-column` when an entityList hides a file column on narrow screens (`hideOnNarrow`) and its rows open nothing that shows the file: no rowClick action, no `detailFor` screen and no entityEdit screen for the entity with that field in its layout. A single reference column counts too when its target entity has exactly one file field, since its cell links that file; an edit screen does not make it reachable, because its form shows the reference picker. The relatedList sections of projectionDetail and entityEdit screens are checked as well, where only the section `rowClick` or a rowClick action opens a row. An app-wide `createKumikoApp({ onRowClick })` is client code the boot cannot see. It is a warning, so existing apps keep booting.
  -->
  
  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: Phone card layout: title first, date ranges, no empty lines
  detail: On the phone card the title keeps its line and a long status badge wraps below it. Exactly two unlabelled dates on one line above the title (`cardAbove`) read as a range with a dash. Empty file lists no longer leave a blank meta line. With a row menu (and no leading image, checkbox or expand toggle) the menu sits beside the title line without making it taller, the status badge stays at the right edge, and the lines above and below the title use the full card width.
  -->
  
  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: Progress lists name an entry above its bar, translated notification region
  detail: `ProgressList` shows name and value first and the bar right below, with more space between two entries than inside one, so a reader from the top pairs each name with its own bar. The toast region is labelled through `kumiko.toast.viewport-label` (Radix fills in the hotkey) instead of the fixed English "Notifications (F8)", in all locale packages.
  -->
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: A reference to a record with one file links that file
  detail: A list cell of a single reference (`createReferenceField` or a column with `refEntity`) whose target entity has exactly one `file` field and no `files` field shows the reference label as a download link to that file, with the PDF view in a drawer like the file column of the documents list. The file link takes the place of the link to the referenced record. The file id comes from the rows of the reference lookup query, so tenant and field read access apply: an unreadable file field, an unreadable target or an empty file keep the plain label. The name shown is the reference label, never the stored file name. A target with several file fields, a `files` field, a multi reference or an author renderer stays text, and so do reference columns of dashboard list panels. The documents recipe shows it with an offer that references a filed document.
  -->
  
  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: The comma between phone card values stays at the value before it
  detail: In plain phone cards (`plainPhoneCards`, related lists) two `narrowInline` values on one line are joined by a comma that now sits in the same item as the front value, and the space after it is the line's column gap. An app stylesheet that widens that gap no longer leaves the comma standing alone with space on both sides ("980,00 €  ,  29.10.2026" becomes "980,00 €, 29.10.2026"). The front value takes its line height from that item, so an app rule on the line's direct children (`[data-testid^="card-vals-"] > div`) still reaches both values. A date range above the title keeps its dash flush between the dates.
  -->
  
  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: Related lists sort money, located times and empty values like the standalone list
  detail: A relatedList sorts its loaded rows in the client. A money column (`{ amount, currency }`) now orders by its amount, like the server's column sort, which ignores the currency; before, every money value compared equal and the rows kept the server's id order. A `locatedTimestamp` column orders by its instant, and timestamps within one second order by their fraction whatever its digit count. Empty values sit where the standalone list puts them: last ascending, first descending, or where the field's `sortNulls` says. Rows with the same value follow the id, the standalone list's second key. `sortByAccessor` takes optional `nullsFirst` and `tieBreaker`; without them it behaves as before.
  -->
  
  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: Related lists let their query sort, so the first page holds the right rows
  detail: buildAppSchema derives `serverSortFields` on every relatedList section and entityList `expandableRow` from the bound query: nothing without a `sort` param, the enum literals of a hand-written query, the fields the SQL sort of an `<entity>:list` query orders by for every caller (no locatedTimestamp, no encrypted field, no field or reference label with its own `access.read`, a reference only with `sortable: true` and a label), plus `insertedAt` where the query can order by it. An open `sort: z.string()` is trusted for the sortable columns, except a reference of the section's `entity` without such a label sort. A value written by the app is overwritten. The section sends `sort`/`sortDirection` for a `defaultSort` or header click on such a column and reloads, so a section with more rows than `pageSize` shows the smallest or largest values instead of sorting only the loaded page. Text columns sorted this way follow the database collation, like the standalone list, instead of the client's locale collation (numeric, case-insensitive): "W 10" now sorts before "W 2". Without a sort it asks for `insertedAt` ascending, so child rows with random (v4) ids come in creation order across commands; rows written in one transaction share `insertedAt` and keep id order among themselves. A column the query cannot order keeps the client sort over the loaded rows; a reference column the query cannot order by its label offers no sort at all, since the client only has its uuid. Apps that marked such a reference `sortable` in the section lose that header sort until the entity field gets `sortable: true` and a `labelField`.
  -->
  
  <!-- kumiko-changes
  feature: framework
  type: fix
  title: pageRows orders empty values and instants like the SQL list
  detail: `pageRows` puts missing values last ascending and first descending, like the server list (`nullsSortFirst`), and compares ISO instant strings by time whatever their fraction digit count (`instantSortKey`, now exported from `ui-types` and shared with the relatedList client sort). Lists that page through `pageRows` and sort descending by a nullable column now show the empty rows first: publicstatus sysadmin users (`globalRoles`, `locale`) and tenants (`customDomain`), and the bundled tenant-caps and readiness-run lists.
  -->
  
  <!-- kumiko-changes
  feature: framework
  type: fix
  title: Sorting and filtering by a companion column respect the field's read access
  detail: Money, located timestamps and lookupable text store companion columns (`<name>Currency`, `<name>Utc`, `<name>Tz`, `<name>Bidx`) that have no field entry of their own. A list `sort` or `filter` on such a column skipped the field-level read check, so a caller who could not read the field could learn its order, or which rows share a value, through it. These columns now carry the read rule of their field: the sort drops to id order, the filter matches nothing, as for the field itself.
  -->
- 34cf35e: On a phone the toast starts below the shell header on an opaque surface, so it no longer covers the title bar or lets its text show through.
  
  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: Toast below the header on narrow screens
  detail: Below the `sm` breakpoint the toast viewport starts at `--shell-header-height` instead of the top edge, so the header and the bottom save bar stay visible. The toast tones use the opaque status surface tokens instead of a 10 to 15 percent tint. From `sm` up the toast stays bottom right. Nothing to do for apps; screenshot tests that show a toast on a phone change.
  -->
- 34cf35e: Edit screens can fill their form from loaded data without a hand-written effect.
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: useDraft fills the draft from query data once per key
  detail: `useDraft(defaults, { initialFrom: { key, values } })` copies `values` into the draft the first time they arrive for a `key`, keeps the user's edits when the same key refetches, loads again for a new key and resets to `defaults` when `key` is `null`. It returns `loadedKey` for the record the draft belongs to. The no-raw-hooks lint message now points to this option instead of a `useEffect` with a loaded-ref gate.
  -->
- 34cf35e: x-axis labels on the left or right edge of the numeric charts stay inside the plot instead of overflowing half their width.
  
  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: Numeric chart edge tick labels stay inside the plot
  detail: `NumericLineChart` and `HistogramChart` centered every x-axis label on its tick, so the labels at the left and right edge stuck out of the plot by half their width and could be clipped. A label exactly on the left edge now starts at its tick and one exactly on the right edge ends at it. Every other label stays centered, so a first or last tick inside the plot and the `SignedBarChart` labels under their bars keep their position. The y-axis label column now takes the width of its widest label instead of a fixed 3rem and never wraps a label, so long or negative values such as `-€2,000.00` stay on one line and are no longer cut off at the left.
  -->
- 34cf35e: Document text, the PDF frame and the signature page escape HTML through the shared renderer escape.
  
  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: Document text escapes quotes through the shared HTML escape
  detail: `textToDocumentHtml` used its own escape that left `"` unescaped; it now uses `escapeHtml` from `@cosmicdrift/kumiko-renderer/headless`, so quotes become `&quot;` and `documentHtmlToText` turns them back. The PDF frame in renderer-puppeteer-client and the signature page in bundled-features drop their private copies for the same shared `escapeHtml` and `escapeHtmlAttr`; their output is unchanged.
  -->
- 34cf35e: A config edit screen keeps its form and the user's input when reloading the values after a save fails; the error shows above the form with a retry.
  
  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: Config edit keeps the form when the refetch fails
  detail: After a save the config edit screen reloads its values. When that reload failed, the screen replaced the whole form with an error banner, so input in other sections was lost after a short network drop. The full-screen banner now appears only when the first load has no data, as on list screens; a failed reload with values on screen shows the error with a retry button above the form, which stays mounted.
  -->
- 34cf35e: Apex pages render links with an unsafe URL scheme as `#`.
  
  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: Apex links only keep safe URL schemes
  detail: `renderApexPage` and `renderApexHeader` check every link href (CTAs, header brand and nav, dropdown items and footer, footer columns) with `isSafeHref`, the same check as the Link primitive and the markdown renderer. A `javascript:`, `data:` or `vbscript:` href, also entity-encoded or in mixed case, renders as `#`; relative paths, anchors, http(s), mailto and tel links stay. `metaHtml` and feature or menu icons are still rendered verbatim and must stay app-authored.
  -->
- 34cf35e: Infinite entity lists keep showing live changes to their first page after more pages were loaded, and a write no longer jumps them back to the top.
  
  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: Infinite lists stay live after loading more pages
  detail: A list with `pagination: "infinite"` keeps its first page as the live query and loads further pages separately. A live event refreshes the first page and merges it into the loaded rows: changed rows update, rows deleted or filtered out of the first page disappear, and rows of later pages stay. Before, a live event after the first load-more only refetched the last page, so changes and deletions on earlier rows never arrived. After a write action the list reloads exactly the pages it has loaded instead of resetting to page 1, so the scroll position and the rows beyond page 1 stay up to date. `InfinityList` uses the same merge helpers and the shared live refetch scheduler; its behavior is unchanged.
  -->
- 34cf35e: Apps built with `createKumikoApp` show a hint while the server is unreachable, and live updates reconnect as soon as the device is back online.
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: Offline hint and immediate live reconnect
  detail: `createKumikoApp` mounts a status banner (role status, aria-live polite) next to the update checker. It shows while the dispatcher status is `offline` or the browser reports no network, with the new key `kumiko.network.offline` in English, German, Spanish, French and Italian. `createEventSourceLiveEvents` reconnects on the window `online` event instead of waiting out the backoff; the new option `networkOnline` replaces that signal in tests or non-browser runtimes. After the reconnect every live list refreshes through the usual resync.
  -->
  
  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: Offline banner pushes the header down instead of covering it
  detail: The offline banner now stands in the page flow above the app header. Its height is published as `--kumiko-offline-banner-height`, so full-height layouts (`data-kumiko-fill`) shrink by it and nothing is hidden behind the banner.
  -->
- 34cf35e: Polling queries and presence heartbeats pause while the browser tab is hidden.
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: Polling and presence pause in hidden tabs
  detail: `useQuery` with `refetchIntervalMs` skips its ticks while the page is hidden and fetches once as soon as it is visible again. `usePresence` sends no heartbeat and ignores presence signals while the page is hidden and beats once when it becomes visible, so a hidden tab drops out of the roster after the presence expiry instead of reporting a user nobody sees. `usePresenceList` pauses its polling and signals the same way. `createKumikoApp` and `createPublicSurface` read the state from `document.visibilityState`; without them (React Native, tests) the page counts as always visible.
  -->
- 34cf35e: Button gets a plain variant for clickable rows and tiles, Link a download option, and FilePickButton picks files without uploading them.
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: Plain button variant, Link download and FilePickButton
  detail: `<Button variant="plain">` renders a button without the fixed height, padding, centring and background of the other variants and keeps the focus ring and the disabled state, so a multi-line row or an image thumbnail can be the click target; `width="full"` stretches it. `<Link download="name.png">` saves the target as a file and then also accepts `blob:` and `data:image/` hrefs, which a plain link still blocks. `FilePickButton` from `@cosmicdrift/kumiko-renderer/web` is a Button that opens the file picker and hands the picked files to `onFilesPicked` without uploading them (`accept`, `multiple`, `capture`). Apps can replace their raw `<button>`, `<a download>` and hidden `<input type="file">` exceptions for these cases.
  -->
- 34cf35e: `useDebouncedValue` is exported from `@cosmicdrift/kumiko-renderer/web`, the raw-hooks lint names it, and the app lint warns about a plain vertical flex with gap.
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: useDebouncedValue in /web and a Stack hint in the app lint
  detail: `useDebouncedValue(value, delayMs)` is now also exported from `@cosmicdrift/kumiko-renderer/web` and listed in the widget reference. The no-raw-hooks message names it for a debounced search instead of a hand-written effect. The raw-ui-in-app lint warns on `className="flex flex-col gap-2|4|6"` and points to `Stack` with `gap="sm"|"md"|"lg"`.
  -->
- 34cf35e: List screens navigate rows by keyboard by default; `table.keyboardNavigation: false` turns it off.
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: Keyboard row navigation is on by default in list screens
  detail: `entityList`, `projectionList` and `relatedList` screens now make their rows one tab stop with ArrowUp/ArrowDown, Home/End and Enter, without a `table` block. Set `table: { keyboardNavigation: false }` to keep the old behaviour. A free `DataTable` outside a list screen stays opt-in.
  -->
- 34cf35e: `AccentScope` tints a subtree with a tenant accent color from runtime data.
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: AccentScope applies a tenant accent color
  detail: `<AccentScope color={accent} className testId>` from `@cosmicdrift/kumiko-renderer/web` renders a div that sets `--color-primary`, `--color-ring` and a readable `--color-primary-foreground` (white or near-black, whichever contrasts more with the accent) for its children. Only hex colors (`#rgb`, `#rrggbb`, `#rrggbbaa`) apply; any other value keeps the theme colors. `accentColorVars(color)` returns the same variables as data. Apps no longer need an inline `style` with a lint suppression for branding colors.
  -->
- 34cf35e: `useNow(intervalMs)` gives screens a ticking clock without a raw effect.
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: useNow hook for a ticking clock
  detail: `useNow(intervalMs)` from `@cosmicdrift/kumiko-renderer` returns the current time in epoch ms and re-renders every `intervalMs`. It reads the server-aligned clock, so countdowns and "x ago" texts agree with server timestamps. `null`, zero or a negative interval stops the ticking and keeps the last value; switching back on refreshes the value at once. `PresenceNotice` uses it for its minute clock. The no-raw-hooks lint message now names `useNow(intervalMs)` for clock ticks and `useQuery` with `refetchIntervalMs` for polling.
  -->
- 34cf35e: The demo-mode payload type and schema live in `@cosmicdrift/kumiko-types/demo-mode-types`, and `useDemoMode()` from `@cosmicdrift/kumiko-renderer/web` reads it.
  
  <!-- kumiko-changes
  feature: server-runtime
  type: improvement
  title: Shared demo-mode payload and a useDemoMode hook for the browser
  detail: Apps with the demoMode boot option mirrored the payload type of GET /demo-mode and cast the response. `@cosmicdrift/kumiko-types/demo-mode-types` now holds DEMO_MODE_PATH, DemoModePayload and demoModePayloadSchema, server-runtime re-exports DemoModePayload, and `useDemoMode()` from `@cosmicdrift/kumiko-renderer/web` fetches the route once per page, validates the answer and returns null while loading or when the server runs without demo mode.
  -->
- 34cf35e: A business-rule rejection shows its translated reason instead of the generic "request could not be processed" text when the app has a translation for the reason.
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: Translated reason for unprocessable errors
  detail: A write that fails through `failUnprocessable(reason)` arrives with code `unprocessable`, the generic i18nKey `errors.unprocessable` and the slug in `details.reason`. `dispatcherErrorText` (and with it every toast, action form and list action) and the entityEdit error banner now translate `details.reason` as a key when the error carries that generic key and a bundle knows the reason, from `r.translations` or a client feature's translations. Without such a translation they show the generic text as before, and an explicit i18nKey on the error still wins.
  -->
- 34cf35e: `Input kind="file"` can pick one or several files without uploading them.
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: Pick-only file input with multiple
  detail: `Input kind="file"|"image"` now only picks whenever `onFilesPicked` is set: the picked files go to the callback and nothing is uploaded to `/api/files`, with or without `directory`. The new `multiple` prop lets that pick-only input take several files. Without `onFilesPicked` the input uploads one file as before.
  -->
- 34cf35e: `renderer: { format: "money" }` formats a money value `{ amount, currency }` in its own currency, so projectionDetail fields, headers and metrics can take the raw value from the query.
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: FormatSpec "money" for money values
  detail: A projectionDetail query that returned a money field as read by the executor (`{ amount, currency }`, `amount` an integer in the currency's minor unit) had no format to show it: `format: "currency"` needs a fixed currency code and a number, and the synthesized display entity types every field as text. `{ format: "money", locale? }` formats such a value with Intl in the value's own currency and the UI locale, on layout fields (`renderer`), header `statusFormat`, metric `format` and list column renderers. Values that are not a money value render as their text, an object renders empty.
  -->
- 34cf35e: Apps with static marketing pages per locale can route apex requests through their locale router instead of a hand-written path matrix.
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: Locale router dispatches static pages
  detail: `createLocaleRouter(...)` from `@cosmicdrift/kumiko-renderer/headless/locale-routing` now returns `staticPageDispatch(pathname, fileFor)`. A canonical page path (with or without trailing slash) answers `{ kind: "html", file }` from `fileFor(page, locale)`, or `null` when `fileFor` returns `undefined`. A `localeHints` path and a path carrying the unprefixed default locale's prefix (for example `/en/features` when `en` is the default) answer a 301 redirect to the canonical path. Every other path answers `null`, so the host dispatch can fall through to the app.
  -->
- 34cf35e: `@cosmicdrift/kumiko-renderer/testing` exports a typed `createMockDispatcher` for component tests.
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: Typed mock dispatcher for component tests
  detail: Component tests built their own dispatcher stubs and cast every handler with `as unknown as Dispatcher[...]`, which hid wrong shapes such as a status store without `getSnapshot`. `createMockDispatcher(options)` from `@cosmicdrift/kumiko-renderer/testing` takes plain handlers for `write`, `query`, `batch` and `stream` (`MockWriteHandler`, `MockQueryHandler`, `MockBatchHandler`, `MockStreamHandler`), answers unset ones with an empty success, starts with `initialStatus` (default `online`) and exposes a writable `statusStore`. Handlers are checked against the dispatcher result types, so no cast is needed. The framework's own renderer, bundled-features and document-designer tests and the in-memory dispatchers of the renderer and recipe e2e fixtures use it.
  migration: Apps with local `makeDispatcher` stubs or `as unknown as Dispatcher` casts in tests switch to `createMockDispatcher` from `@cosmicdrift/kumiko-renderer/testing`.
  -->
- 34cf35e: Bulk failure and cancel states are tested in the DOM instead of the browser.
  
  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: Bulk cancel and failure banner covered by DOM tests
  detail: The DataTable bulk DOM test checks the warning variant of the result banner after a failed row and a cancel run (four writes in flight, cancel button disabled with "Cancelling…", succeeded and not-run tallies, unstarted rows stay selected). The two renderer e2e tests for a rejected row and for cancel and the in-memory dispatcher's `rejectWriteIds`, `holdWrites` and `releaseWrites` controls are removed. No runtime behavior changes.
  -->
- 34cf35e: The boot-validator tests are split by rule into separate files.
  
  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: Boot-validator tests split by rule
  detail: The single 7,400-line `boot-validator.test.ts` is split into one test file per checked area under `engine/boot-validator/__tests__/`, next to the rule modules. Test names drop internal task references, and the env-dependent cases set their variables through `withEnv`. Runtime behaviour does not change.
  -->
- 34cf35e: `enforceCap` and `assertBelowHardCap` take an optional `scope` ("tenant" or "subject"); when set, `CapExceededError` carries it as `details.scope`, so a client can tell a per-user limit from the tenant limit. Parallel `reportIngestProgress` calls for a new file no longer fail on the primary key: the progress row gets a random id and the unique index on tenant and file is the only key in play. The live-events `online` listener is removed through its own window reference, so a cleanup after teardown no longer throws.
  
  <!-- kumiko-changes
  feature: cap-counter
  type: improvement
  title: Cap errors carry an optional scope
  detail: `enforceCap` and `assertBelowHardCap` take an optional `scope` ("tenant" or "subject"); when set, `CapExceededError` carries it as `details.scope`, so a client can tell a per-user limit from the tenant limit.
  -->
  
  <!-- kumiko-changes
  feature: document-ingest-foundation
  type: fix
  title: Parallel first progress reports of a file no longer collide
  detail: Parallel `reportIngestProgress` calls for a new file no longer fail on the primary key: the progress row gets a random id and the unique index on tenant and file is the only key in play.
  -->
  
  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: Live-events cleanup after teardown no longer throws
  detail: The live-events `online` listener is removed through its own window reference, so a cleanup after teardown no longer throws.
  -->
- 34cf35e: The Link primitive keeps a `data:text/calendar` href when it carries `download`.
  
  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: Calendar downloads work through the Link primitive
  detail: `DefaultLink` with `download` replaced every href except `blob:` and `data:image/` with "#", so an .ics download built as a `data:text/calendar` URL needed a raw anchor. A download link now also keeps `data:text/calendar,…` and `data:text/calendar;charset=utf-8,…`. Only that exact media type passes; `data:text/html`, look-alike subtypes such as `data:text/calendar-x` and `javascript:` stay blocked, and without `download` every `data:` href stays blocked as before.
  -->
- 34cf35e: The scroll container of a `scrollBody` list and of the dashboard list keeps sr-only cell labels inside, so a wide table no longer widens the page.
  
  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: Wide list tables no longer widen the page
  detail: The scroll container of a list with `scrollBody` (`<testId>-scroll`, default `render-list-scroll`) and the horizontal scroll container of the dashboard list panel had no positioning. Absolutely placed sr-only labels in cells, for example of a boolean cell or a link icon, then took the page as their containing block, so a table wider than its container made the whole page scroll sideways. Both containers are now `relative`. Apps that set `position: relative` on `render-list-table-scroll` themselves can drop that rule.
  -->
- 34cf35e: The shared renderer layer (app/, components/) no longer uses DOM tags or `[&…]` selector variants; the renderer-boundaries guard enforces both.
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: Shared renderer layer styles through primitive props instead of DOM selectors
  detail: New primitive props replace the selector hacks in the platform-neutral layer: `FormWidth` "settings" (940px column, used by configEdit `compact`), RenderEdit `fieldIcons: false`, `CardOptions.headerPadding: "flush"`, `DataTableProps.headerTone: "muted"`, `MetricBandProps.splitPart`, `SectionProps.titleOnNarrow: false` and `FillContainerProps.dataAttributes`. The renderer-boundaries guard now also catches a lowercase JSX tag whose opening spans several lines and reports `[&…]` arbitrary variants in app/ and components/. The look stays the same.
  -->
- 34cf35e: Chip facets with counts ask the list once per facet instead of once per chip.
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: Facet chip counts come from one grouped query per facet
  detail: An entityList facet with `showCounts` or `hideEmpty` now sends one list request with `aggregate: { groupBy: <field> }` instead of one `limit: 1, totalCount: true` request per chip; a chip's count is the sum of its values' groups, a chip without values counts every row, and an answer cut at 200 groups shows no numbers. Reference chips get counts too. A counted chip facet on a multiple reference or an encrypted, personal or secret field is the new boot error `list-table/count-facet-not-groupable`. Named filter counts are unchanged.
  -->
- 34cf35e: Dashboard panels read one field of a shared query answer with `resultField`, so several panels load with one request.
  
  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: Dashboard panels share one query through resultField
  detail: Every query-backed dashboard panel (stat, stat-group child, chart, list, feed, progress-list, text) takes `resultField`. The panel reads `answer[resultField]` instead of the whole answer, so one screen query that returns for example `{ stats, recent, deadlines }` can feed several panels. Panels with the same `query` and the same merged params share one request on load, on refresh, on live events and on refetchAll; a panel with its own `params` or `ignoreScreenFilter` keeps its own request. Boot validation checks that `resultField` names a field of the query's outputSchema and checks the panel's fields (valueField, columns, row links) against that field's schema. The dashboard-stats recipe shows an overview screen fed by one query.
  -->
- 34cf35e: `@cosmicdrift/kumiko-renderer/web` exports StackedAreaChart and four numeric charts: NumericLineChart, SignedBarChart, HistogramChart and DivergingBarChart.
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: Numeric line, signed bar, histogram and diverging bar charts
  detail: Apps no longer need a chart library for numeric axes. NumericLineChart draws several series over a numeric x axis (for example years) with y ticks, horizontal or vertical reference lines and a `renderTooltip(x)` slot. SignedBarChart stacks positive values above and negative values below a zero line. HistogramChart draws numeric bins with x and y ticks and vertical reference lines such as breakeven. DivergingBarChart draws signed horizontal bars around zero, sorted by absolute value (tornado chart). StackedAreaChart and its types (ChartSeries, ChartMarker, ChartLine, StackedAreaRanges) are now exported from `@cosmicdrift/kumiko-renderer/web`.
  -->
- 34cf35e: useQuery hooks with the same type and payload share one request and one result under a DispatcherProvider.
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: useQuery shares one request and one result per query key
  detail: All useQuery hooks under one DispatcherProvider with the same type and payload now read one shared state. Mounting joins a running request, polling ticks and live refetches send one request per key instead of one per hook, and refetch() called by several hooks in the same tick sends one request; a later refetch() aborts the running request and starts a fresh one. A refetch from any hook updates every hook on that key, and live events open one subscription per key. The state is held only while at least one hook is mounted, so there is no cache: returning to a screen loads fresh data. The new useQuery option `resultField` reads one top-level field of the answer, so several hooks can read different parts of one query result with one request.
  -->
- 34cf35e: Handler contracts type dispatch: `queryContract` and `writeContract` declare a handler's payload and result once, and dispatch on server and client infers both from it.
  
  <!-- kumiko-changes
  feature: framework-core
  type: improvement
  title: Typed dispatch through handler contracts
  detail: `@cosmicdrift/kumiko-types/handler-contract` is client-safe and exports `queryContract<TPayload, TResult>(qualifiedName)` and `writeContract<TPayload, TData>(qualifiedName)`. `ctx.dispatch.query`, `queryAs`, `write` and `writeAs`, the job dispatch, the server `Dispatcher`, the extra-route and httpRoute deps (`query`, `write`, `systemQuery`) and the renderer hooks `useQuery` and `useMutation` accept a contract in place of the qualified name, check the payload against it and return the declared result type without a cast. The string form stays for qualified names built at runtime. Auth routes map handler error statuses through one helper instead of casting them.
  migration: None required. Replace `result as X` and `useQuery<X>(qn, payload)` with a contract exported next to the feature's constants.
  -->
- 34cf35e: `enumOption` takes `optionsOf: "<feature>:<entity>.<field>"`, and boot checks that the field exists.
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: enumOption names its select field with optionsOf
  detail: `{ format: "enumOption", optionsOf: "orders:order.status" }` shows the option labels of that select or multiSelect field from the `<feature>:entity:<entity>:field:<field>:option:<value>` keys, so query columns no longer spell out the key prefix by hand. Boot fails with `screen/enum-option-label-source-invalid` when the field does not exist or is not a select or multiSelect field, and when an enumOption sets both or neither of `keyPrefix` and `optionsOf`. `keyPrefix` stays for labels outside the field-option convention. Columns of an entityList or relatedList on a select field already get their labels without a renderer.
  -->
- 34cf35e: multiSelect form fields can load their options from a query.
  
  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: multiSelect supports optionsQuery on actionForm and configEdit fields
  detail: `createMultiSelectField({ options: [], optionsQuery, optionsQueryPayload })` loads the checkable options from a query handler, with `{ field }` payload refs to sibling fields like a select. Stored values missing from the result stay visible, and a payload change drops values the new rows no longer contain. Boot rejects the same misconfigurations as for select, and entity multiSelect fields reject optionsQuery. The write handler still checks every submitted value against the same source.
  -->
- 34cf35e: An actionForm can reuse an entity's field labels and option labels via `labelEntity`.
  
  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: actionForm labelEntity
  detail: `labelEntity` on an actionForm names an entity of the same feature. Every form field that entity also declares takes its label from `<feature>:entity:<labelEntity>:field:<name>` and its select option labels from `...:field:<name>:option:<value>`, both in the renderer and in the required i18n keys. An entry in `fieldLabels` still wins; fields the entity lacks keep the `__action-form__` keys. buildAppSchema derives `labelEntityFields`; a `labelEntity` that is not an entity of the feature fails the boot with `form/label-entity-unknown`. Without `labelEntity` nothing changes.
  migration: Optional. Set `labelEntity` on forms whose fields mirror an entity, then delete the `fieldLabels` entries that only point at that entity's field keys and the duplicated `__action-form__` translations.
  -->
- 34cf35e: `useQuery({ live: true })` now refetches on events of the query handler's own entity, also for camelCase entities, and `useLiveRefetch` brings the same live refetch to hooks that fetch a query themselves.
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: Live refetch for entity queries and custom fetch hooks
  detail: The app schema's `queryLiveEntities` now lists, for every query handler mapped to an entity (`<entity>:<verb>` names and r.crud queries), that entity next to the declared `liveEntities`. A live `useQuery` on `driverNode:list` therefore listens on `driverNode` events, where the client previously derived `driver-node` from the kebab query name and never matched the SSE frame. Handlers that read other entities still declare them via `liveEntities`. New `useLiveRefetch(queryType, refetch, { enabled })` from `@cosmicdrift/kumiko-renderer` subscribes a self-fetching hook (for example an all-pages loader) to the same entities and coalesces bursts like `useQuery`.
  -->
- 4bc40f3: An actionForm `redirect` with `handOff: true` lets the target form prefill those fields; a `timestamp` cell takes `emptyLabel`; an actionForm takes `valueDisplay`.
  
  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: A multi-step actionForm hands values to its next step with redirect handOff
  detail: `redirect: { screen, searchParams, handOff: true }` lets the target actionForm prefill the same-named fields from the URL and makes the redirect win over a `returnTo` the form was opened with, so step one can pass a checked value (for example a code) to step two. Opt-in: redirects without `handOff` behave exactly as before.
  -->
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: A timestamp column can show text for an empty value
  detail: `renderer: { format: "timestamp", emptyLabel: i18nKey }` renders the translated text (for example "never") when the cell is empty; without it the cell stays blank as before.
  -->
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: An actionForm can show its read-only fields as plain text
  detail: `valueDisplay: "text"` on an actionForm renders read-only fields as their value instead of a disabled input, as projectionDetail already does. Read-only fields no longer count toward the "All fields are required" summary, so a form with one editable required field keeps its asterisk.
  -->
- 6f043fa: The connector list says why a satellite is not syncing when its upload was refused for lack of storage; the pairing link a satellite shows opens the pair screen in an app with workspaces.
  
  <!-- kumiko-changes
  feature: connectors
  type: improvement
  title: The connector list shows "Storage full, uploads paused"
  detail: When an upload is refused with `507 storage_quota_exceeded`, the device remembers it (`quotaRejectedAt`) and the "Details" column of its connector says "Storage full, uploads paused" until the next upload of that device is accepted. The server decides this, so no satellite update is needed. New column on `store_connector_devices`: run the migration `0073_connectors-quota-rejected`.
  -->
  
  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: A link to a screen without workspace prefix opens that screen
  detail: In an app with workspaces, `/<screenId>` (for example the connectors pairing link `/connector-pair`) was read as an unknown workspace and ended on the default screen. The shell now moves it to the active workspace and keeps the query.
  -->
  
  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: A form screen can name the fields a plain link may fill
  detail: An `actionForm` takes `linkPrefillFields: ["userCode"]`. A link such as `/pair?userCode=AB12-CD34` then fills exactly these fields, each value coerced by its field type; every other query key is ignored, and nothing is submitted by the link. Until now only navigate `params` and `redirect.handOff` could allow URL prefill. Boot rejects a name that is no field of the form (`form/link-prefill-unknown-field`).
  -->
  
  <!-- kumiko-changes
  feature: connectors
  type: improvement
  title: The satellite can offer a link that opens the pair screen with the code filled in
  detail: `POST /v1/device_authorization` also answers `verification_uri_complete` (`verification_uri` plus `?userCode=<code>`, RFC 8628 section 3.3.1). The pair screen fills the code from it; the admin still presses Check, and confirming stays bound to that Check by the same admin within 5 minutes.
  -->
  
  <!-- kumiko-changes
  feature: connectors
  type: fix
  title: The confirm step shows the requesting address readably
  detail: A request from an IPv6 address is shown as its /64 prefix in compact form (`2001:db8:1:2::/64`), and a request from this very server as "local (this server)", instead of `0:0:0:0::/64`. IPv4 is unchanged. Action form facts take `valueIsI18nKey` to show a translated value.
  -->
- a44b984: Eager-loaded references in `_refs` now carry money and located timestamp fields in the same shape as the referenced record's own detail, and a money field the caller may not read no longer leaves its currency behind. A reference label that is money or a located timestamp shows the formatted value.
  
  <!-- kumiko-changes
  feature: framework
  type: breaking
  title: _refs carry money and located timestamps in the detail shape
  detail: A referenced row in `_refs.<field>` used to hold a money field as the raw minor-unit amount (a `bigint` in process) next to a separate `<field>Currency`, and a located timestamp as `<field>Utc` plus `<field>Tz`. A handler result carrying such a `_refs` row failed in `JSON.stringify`. The row now has the shape the referenced entity's detail query returns: `{ amount, currency }` for money, `{ at, tz, utc }` for a located timestamp, without the companion columns. A money or located timestamp field the caller may not read is absent as a whole; before, its `<field>Currency`, `<field>Utc` or `<field>Tz` column still came through.
  migration: Code that reads `_refs.<ref>.<money>` as a number or `_refs.<ref>.<money>Currency` reads `_refs.<ref>.<money>.amount` and `.currency`; code that reads `_refs.<ref>.<ts>Utc` or `<ts>Tz` reads `_refs.<ref>.<ts>.utc` and `.tz`.
  affects: _refs, enrichWithReferences, enrichRowWithReferences, EagerloadedRow
  -->
  
  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: Reference columns format a money or located timestamp label
  detail: A reference column or reference field whose label field is a money or located timestamp field showed "[object Object]", both for eager-loaded `_refs` rows and for labels from the lookup query. It now shows the formatted amount or timestamp.
  -->
- 4bc40f3: A table row action's `confirm` can be a function of the row, so the dialog names what is about to be deleted.
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: Row action confirm text can come from the row
  detail: `DataTableRowAction.confirm` accepts `(row) => string` besides a plain string; the confirm dialog shows the returned text for the clicked row. `QueryTable` also takes `sort`/`onSortChange` with per-column `sortable`, a column `renderer` (a client plugin's `columnRenderers` entry) and `screenPadding={false}` for a table inside a screen that pads itself. A plain string keeps working; nothing to do for apps. Visible in every app: the sort arrow of a sortable table header now shows at rest (faint) instead of only on hover.
  -->
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [cdbf386]
- Updated dependencies [cdbf386]
- Updated dependencies [cdbf386]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [f144056]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [f144056]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [4bc40f3]
- Updated dependencies [4bc40f3]
- Updated dependencies [4bc40f3]
- Updated dependencies [6f043fa]
- Updated dependencies [a44b984]
- Updated dependencies [007d227]
- Updated dependencies [a44b984]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [3f3bb46]
  - @cosmicdrift/kumiko-framework@0.425.0
  - @cosmicdrift/kumiko-types@0.425.0

## 0.424.1

### Patch Changes

- 3116b76: The focus rail shows listed nav entries that sit inside a group.
  
  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: focus rail shows listed entries that sit inside a group
  detail: `focusRailNavQns` only matched top-level nav nodes, so a listed entry below a group was missing from the rail. The rail now finds listed entries at any depth and shows them in list order. When a listed entry nests in another listed tile, only the inner one is marked active, and "More" stays plain when a shown nested tile holds the active screen.
  -->
- 557fd97: `load.passPrefill` also sends the values of a navigation handoff to the load query.
  
  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: actionForm load.passPrefill passes handoff values
  detail: An actionForm with `load` takes its values only from the load query. `passPrefill` sent the drawer's prefill values there but not the values of a navigation handoff (`useNavigateWithInitialValues`), so a form opened from an assistant step lost the step's values. The handoff values now travel in the load payload the same way; the query's schema must accept them.
  -->
- Updated dependencies [557fd97]
- Updated dependencies [3bcef0e]
  - @cosmicdrift/kumiko-types@0.424.1
  - @cosmicdrift/kumiko-framework@0.424.1

## 0.424.0

### Patch Changes

- acd7c43: An action-form preview that shows facts no longer adds the "No entries yet." box under them when its list is empty; a preview with only a list keeps the empty state. The shared editor workbench also drops the duplicate save button in its header (the footer carries it) and, below the `md` breakpoint, scrolls editor and rail as one surface.
  
  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: Action-form preview hides an empty list next to facts
  detail: `preview.list` renders only when it has rows or the preview has no `facts`, so a preview with facts and an empty list (for example a contract PDF with no rent steps) no longer shows a dashed "No entries yet." box. `EditorWorkbench` no longer renders save buttons in the page header (they were a second copy of the footer's, shown from 1280px up); `EditorHeader` takes `actions` as optional.
  -->
- acd7c43: A PDF document can be edited per object before it is printed: the new `document-draft` bundle keeps one draft per object (for example a lease contract), created from a PDF template or one of its variants, changed with the same structured operations as `patch-draft` and finalized to a stored PDF. The template stays unchanged. The shared editor workbench stacks its rail under the editor below the `md` breakpoint and its footer wraps the message above the buttons on narrow widths; the document editor's toolbar rows scroll sideways instead of wrapping there.
  
  <!-- kumiko-changes
  feature: document-draft
  type: improvement
  title: document-draft bundle for per-object PDF drafts
  detail: `createDocumentDraftFeature({ subjectTypes, pdf: { render, store }, retention?, access?, authorizeSubject?, unscopedRoles?, subjectScreens? })` adds the entity `documentDraft` (table `read_document_drafts`, so apps that mount it need a schema migration) and the handlers `create`, `patch`, `save`, `finalize`, `revise`, `discard` and the queries `blocks` and `by-subject`. `create` copies a template or one of its variants (placeholders stay in the body) and freezes the `variables`; `patch` takes the ops of `template-resolver:write:patch-draft` except `setVariable`, `setMeta` and `setResource` (`op_not_allowed`); `finalize` prints the draft body and stores the PDF. `{ render: renderPdfBeforeTransaction, store: storeRenderedPdf }` from renderer-puppeteer-client fits `pdf` without an adapter. Body, variables and last change are personal data of the draft row; `forgetDocumentDraftsOfSubject(ctx, subject)` purges the drafts of an erased object and erases their keys. The bundle requires `user-data-rights`. The editor is the dormant custom screen `document-draft:screen:document-draft-editor`, mounted with `documentDraftClient()` from `@cosmicdrift/kumiko-bundled-features/document-draft/web`: it opens with the draft id, edits the text, lists the deviations from the template, saves, finalizes or discards (then opens `subjectScreens[subjectType]` with the subject id) and reopens a finalized draft. The subject scope (`createSubjectScope`) moved from signature to the shared barrel and is used by both bundles.
  -->
  
  <!-- kumiko-changes
  feature: template-resolver
  type: improvement
  title: document ops, sanitizer and block diff are exported
  detail: The barrel exports `applyDocumentOps`, `documentOpsSchema`, `documentBlocksOf`, `allowedBlocksFor`, `parseDocumentJson`, `serializeDocumentJson`, `diffTemplateBlocks`, `splitTemplateBlocks` and `VARIANT_UNKNOWN_REASON`, so a bundle that keeps its own copy of a document can edit it with the same operations.
  -->
  
  <!-- kumiko-changes
  feature: renderer-puppeteer-client
  type: improvement
  title: renderPdfBeforeTransaction and renderPdfBytes print a stored draft body
  detail: `RenderPdfArgs` and the args of `renderPdfBytes` have `draft?: DocumentPdfDraft` (`{ content, meta, variableSchema? }`). It is printed instead of the stored template; the stored template of the slug still supplies images, layout and variable schema. Used by the document-draft bundle's `finalize`.
  -->
  
  <!-- kumiko-changes
  feature: template-resolver
  type: fix
  title: form-field document editor keeps tables in frame, scrolls its toolbar and leaves room for the repeat strip
  detail: Under md the toolbar rows of the form-field editor are one line that swipes sideways instead of wrapping. Wide tables scroll inside their wrapper instead of leaving the editor frame, and a table with a repeat strip gets a line of room above it so the strip no longer covers the previous paragraph. The document-draft editor shows the template's variable label (or the company-data name) on a placeholder chip that has no value yet.
  -->
  
  <!-- kumiko-changes
  feature: document-designer
  type: breaking
  title: system placeholder labels moved to the template-resolver namespace
  detail: The labels of the system placeholders (tenantName, company data, page, imprint and so on) are now `template-resolver.systemPlaceholder.<name>` instead of `documentDesigner.placeholder.<name>`. The locale packages are already updated.
  migration: An app that overrides a `documentDesigner.placeholder.<name>` translation renames the key to `template-resolver.systemPlaceholder.<name>`.
  -->
- acd7c43: A required select whose options load from a query no longer keeps its "required" error after the default row is seeded: submitting before the options had loaded showed the error, and the suggestion that filled the field afterwards left it standing.
  
  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: Seeding the default row of a required optionsQuery select clears its required error
  detail: Seeding the suggestion (`row.default`) into an empty select now clears that field's issues the same way a typed value does, so a submit before the options query had loaded no longer leaves "required" next to a filled field.
  -->
- acd7c43: An actionForm redirect or success link to a custom screen now carries the record id when it sets `idFrom`, so a custom screen that reads its record from the route opens on it. The caller's `returnTo` no longer overrides such a redirect, and the boot validator accepts `idFrom` on a custom screen.
  
  <!-- kumiko-changes
  feature: framework
  type: fix
  title: A redirect with idFrom opens a custom screen on its record
  detail: `redirect: { screen, idFrom }` and success links with `idFrom` to a custom screen pass the payload field as the route id (`nav.route.entityId`) and win over the caller's `returnTo`, like a redirect to an entityEdit or projectionDetail screen. Without `idFrom` a custom target stays id-less and `returnTo` still wins. The boot rule `screen/redirect-id-from-on-idless-target` no longer rejects `idFrom` on a custom screen.
  -->
- Updated dependencies [acd7c43]
  - @cosmicdrift/kumiko-framework@0.424.0
  - @cosmicdrift/kumiko-types@0.424.0

## 0.423.0

### Patch Changes

- ed97ac9: The "This page is not available" state now always offers a primary "Go to start page" button (the start page comes from the new `HomeScreenProvider`, mounted by `createKumikoApp`, so drawers and `KumikoScreen` get it too) and a second line telling the user whom to ask (new key `kumiko.screen-missing.contact`). The hint reads "Either it is not enabled for your account or it no longer exists."
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: The "page not available" and "record not found" pages are a calm empty state with a way back
  detail: New optional primitive `EmptyState` (`icon` "unavailable" or "not-found", `title`, `description`, `actions`) renders a centered page with an icon in a soft circle; custom primitive sets without it keep the plain card. "This page is not available" now always offers a primary "Go to start page" button (start page from the new `HomeScreenProvider`, mounted by `createKumikoApp`, so drawers and `KumikoScreen` get it too) and a line telling the user whom to ask (new i18n key `kumiko.screen-missing.contact`, en/de/fr/es/it). The "record not found" page uses the same look.
  -->
- Updated dependencies [ed97ac9]
- Updated dependencies [900d7b0]
  - @cosmicdrift/kumiko-framework@0.423.0
  - @cosmicdrift/kumiko-types@0.423.0

## 0.422.0

### Minor Changes

- 8231064: `useNavigateWithInitialValues` takes `{ submitThrough: { handler, wrap, valuesKey } }` so an app can open a prefilled actionForm whose submit goes through another write handler (`{ ...wrap, [valuesKey]: values }`) while server field errors still land on the form's fields. The wrapper handler must return the inner handler's response data unchanged (extra fields allowed), because the screen's redirect id field and success facts are read from it. An actionForm preview list column may have `type: "file"` and then shows the file behind a FileRef id with name and download link.
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: Submit an actionForm through another write handler
  detail: `useNavigateWithInitialValues(target, values, { submitThrough: { handler, wrap, valuesKey } })` opens the prefilled actionForm as usual but submits `{ ...wrap, [valuesKey]: values }` to `handler`. Server field errors under `<valuesKey>.<field>` appear at the field. entityEdit and secretMint ignore the option. A preview list column may have `type: "file"` (FileRef id shown with name and download link).
  -->

### Patch Changes

- bc3e5fd: When a form's title sits in the shell header, its subtitle (`screen.description` or `screen:<id>.subtitle`) renders as an info banner (`testId="render-edit-intro"`) at the top of the form instead of a bare muted line under the missing title. The "All fields are required." hint moves into that banner. Forms without a shell header, drawers and wizards with a step rail keep the old layout.
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: Form intro as an info banner
  detail: With the title in the shell header, the form subtitle shows as a primary info banner at the top of the form, with the all-fields-required hint inside it. Other layouts are unchanged.
  -->
- Updated dependencies [8231064]
  - @cosmicdrift/kumiko-types@0.422.0
  - @cosmicdrift/kumiko-framework@0.422.0

## 0.421.0

### Patch Changes

- Updated dependencies [94ce33c]
  - @cosmicdrift/kumiko-framework@0.421.0
  - @cosmicdrift/kumiko-types@0.421.0

## 0.420.0

### Minor Changes

- ac5f57f: An action-form preview fact or success fact can take `type: "file"`: the value is a stored file id (or an array of them) and shows with name, download link and PDF preview, so a user can open a mail attachment before sending.
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: Action-form facts can show a stored file
  detail: A preview or success fact with type "file" reads a FileRef id or an array of ids from the result and renders the file list with name, download link and inline PDF preview.
  -->
- cc4aeb4: A `longText` form field takes `editor: "document"` and then uses the rich-text editor registered for "document" (value: HTML string), falling back to the textarea without one. An actionForm `preview` takes `section: "<section-id>"` to render at the end of that layout section instead of below the form. A form field with `editor: "document"` shows text formatting only (new `ContentEditorProps.formatting: "text"`), and the document editor hides the placeholder button when it has no variables. `aiAssist.autoRun: false` stops the query from re-running on every `contextFields` change; chips and the instruction field still run it with the context values. A URL or handoff prefill of a multi-reference field now accepts a single id, a comma list or a JSON array (a single id used to give an empty selection).
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: Document editor for longText fields, preview inside a section
  detail: Field option `editor: "document"` (longText only; works with `aiAssist`: the text is inserted as paragraphs) renders the registered document editor instead of a textarea; boot rule `form/editor-field-type`. New fields-section option `flow: false` gives a screen form or drawer section a grid of `columns` equal cells; without it the flow layout (field width by type) stays as before. `ActionFormPreview.section` places the preview panel at the end of a fields section with that id (boot rule `action-form-preview/section-unknown`); without it the panel stays below the form, and without `title` it has no title row.
  -->
- c8da12e: PDF templates can express a typical business letter: images with a print width, alignment and a full-bleed header or footer image, hard line breaks in paragraphs and table cells, table rows after the repeat row, divider color and weight, a table line color, DIN 5008 fold marks, a header or footer that starts on page 2, per-table cell padding, width and alignment, row lines above and below a row, a short or long date format per placeholder, corner marks on every page, and a paper color for the whole page.
  
  <!-- kumiko-changes
  feature: template-resolver
  type: improvement
  title: PDF templates cover typical business letters
  detail: patch-draft accepts image `widthMm`, `align` and `bleed` (bleed only in the header or footer of a pdf-layout, otherwise `bleed_not_allowed`), the run `{hardBreak:true}`, table `rowsAfterRepeat`, and divider `color` and `weightPt`. Layout meta gains `tableLineColor`, `foldMarks` (none, din-a, din-b) and `headerOnFirstPage` / `footerOnFirstPage`, plus `cornerMarks` (boolean, angles 10 mm from the paper edge, drawn by pdf-lib like the fold marks) and `paperColor` (`#rrggbb`, pdf-lib fills each page with it underneath all content, bleed images included; absent means white). Tables take `cellPaddingMm` (0 to 10), `widthMm` and `align`; table rows take `lineAbove` / `lineBelow` `{color, weightPt}` that beat `tableLineColor` on that edge, also on the repeat row and `rowsAfterRepeat`; a text run takes `dateStyle` (`short` 15.01.2026 or `long`, the default) for the placeholders in it, which `{{date x dateStyle="short"}}` renders in PDFs and mails. Filled cells in the outer columns keep a small inset so their text no longer sticks out of the fill, and the footer region's table cells are top-aligned like the body. The editor schema loads and writes the new attributes unchanged. renderer-puppeteer-client prints a header or footer that skips page 1 as a second render merged with pdf-lib and draws fold marks on every page. The full-bleed rule is now scoped per region, because Chromium shares one document for header and footer and an unscoped rule moved the footer image to the top edge.
  -->
- cb56293: An entityList or a projectionDetail can mount a general page help: `pageHelp: { sections }`, each section either `{ kind: "status", field, entity? }` (explains every option of a select field with its badge and the sentence from the i18n key `<option label key>:help`; `entity` is bare or `<feature>:<entity>`) or `{ kind: "text", title, text }` (i18n keys). A button labelled "Explanations" (key `kumiko.pageHelp.buttonLabel`, soft primary tint, icon only below `sm`) in the shell header, left of the assistant button, opens a drawer with one card per section; a status card is headed with its optional `title` key, else the tab title of a relatedList section, else the screen title. relatedList sections take `pageHelp` too but render no button: their sections join the help of the projectionDetail around them, after its own, so a page with several tabs gets one help. The boot rules `page-help/status-field-invalid` and `page-help/option-help-missing` check every status section, and `page-help/unsupported-site` rejects pageHelp on a relatedList of an entityEdit, where nothing shows it; text keys join the required surface keys. `PageHeader` takes a `help` node that sits at the end of the header actions. `Button` takes `collapseLabel` (icon only below `sm`, the label stays the accessible name), a `legend` `Grid` takes `ruled` (fixed term column and hairlines between rows), `Dialog` takes `hideCancel`, and the icon key `help-circle` joins the icon vocabulary.
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: General page help
  detail: Set `pageHelp: { sections: [{ kind: "status", field: "status" }] }` on an entityList or a projectionDetail (with `entity` on the detail) and the page gets an "Explanations" button in the shell header. Its drawer shows each option of the select field with the same badge as the list and a sentence from the i18n key `<option label key>:help`; `{ kind: "text", title, text }` adds free text. relatedList sections contribute their sections to the page's help instead of rendering a button. Boot fails when a status field is not a select field or an option has no help text in a locale its label has. New `PageHeader.help`, `Dialog.hideCancel` and icon key `help-circle`.
  -->

### Patch Changes

- 253b33a: Navigate targets given as a screen QN or a short id now resolve through one shared boot-validator helper, an unparseable 2xx `/rasterize` body is a final `RendererError` instead of being retried, a `null` field value no longer blocks AI-assist regeneration, and `isCurrencyOnlyMoney` is exported from the renderer headless barrel.
  
  <!-- kumiko-changes
  feature: framework
  type: fix
  title: Navigate targets resolve through one shared boot-validator helper
  detail: Navigate targets given as a screen QN or a short id now resolve through one shared boot-validator helper.
  -->
  
  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: A null field value no longer blocks AI-assist regeneration
  detail: A `null` field value no longer blocks AI-assist regeneration. `isCurrencyOnlyMoney` is exported from the renderer headless barrel.
  -->
  
  <!-- kumiko-changes
  feature: renderer-puppeteer-client
  type: fix
  title: An unparseable /rasterize response is a final error
  detail: An unparseable 2xx `/rasterize` body is a final `RendererError` instead of being retried.
  -->
- Updated dependencies [ac5f57f]
- Updated dependencies [cc4aeb4]
- Updated dependencies [cb56293]
- Updated dependencies [cce0ca1]
- Updated dependencies [253b33a]
  - @cosmicdrift/kumiko-types@0.420.0
  - @cosmicdrift/kumiko-framework@0.420.0

## 0.419.0

### Minor Changes

- 9d30dab: PDF templates get print styling in the content editor.
  
  <!-- kumiko-changes
  feature: template-resolver
  type: improvement
  title: Frames and text styles in PDF templates
  detail: A PDF body can hold positioned frames (address window at DIN 5008 form B or A, free text frame, as `div[data-frame]` with `data-x`, `data-y`, `data-width`, `data-height` in mm) and text styles (`span[data-text-style]` with font, size in pt and colour, plus line height and paragraph spacing on blocks). Both go through the sanitizer and compile to inline CSS. The font catalog is Arial, Times New Roman, Courier New, Calibri and Cambria; the puppeteer-service image needs the metric-compatible fonts (Carlito, Caladea) next to the Liberation ones, so rebuild it.
  -->
  
  <!-- kumiko-changes
  feature: template-resolver
  type: breaking
  title: signature and imprint are no longer placeholders, company* names are reserved
  detail: In `document-pdf` and `pdf-layout` templates, `signature` and `imprint` are no longer placeholders; a template that uses them fails on save and publish. The ten `company*` names (`companyAddress`, `companyPhone`, `companyEmail`, `companyWebsite`, `companyRegister`, `companyVatId`, `companyManagement`, `companyBank`, `companyIban`, `companyBic`) are now reserved, so a notification variable with such a name fails at boot.
  migration: Remove `signature` and `imprint` from PDF templates and layouts. Rename notification variables that collide with a reserved `company*` name.
  -->
  
  The PDF layout carries its own look.
  
  <!-- kumiko-changes
  feature: document-designer
  type: improvement
  title: Layout appearance, ruler and company data rail
  detail: A PDF layout sets font, size, text colour, table style, table header colour and page margins in its `meta`. The editor paper shows them with a cm ruler and the margin zones; a template inherits the layout margins ("Aus Layout: ...") and can override them. Footer and header accept a columns block. The company data rail lists the tenant's company settings next to the placeholders and inserts them on click; a placeholder without a value is flagged by the validate query (`emptyCompanyData`). Company placeholder names (`companyAddress`, `companyIban`, ...) are reserved and cannot be declared as template variables.
  -->
  
  Header and footer print like the editor shows them.
  
  <!-- kumiko-changes
  feature: template-resolver
  type: improvement
  title: Header and footer use the layout font size
  detail: PDF header and footer take the layout's `fontSizePt` and fall back to 10.5pt, the size the editor always showed; before they printed at 9px. Paragraphs in header and footer no longer carry margins. Existing PDF layouts therefore change on the next render: a footer taller than the bottom margin minus 4mm reaches into the page body, so check multi-line footers.
  -->
  
  A layout can be the tenant default or be applied to templates.
  
  <!-- kumiko-changes
  feature: template-resolver
  type: improvement
  title: Default PDF layout per tenant, apply-layout and publish-templates
  detail: The tenant config key `template-resolver:config:default-pdf-layout-slug` picks the layout of PDF templates that name none. `template-resolver:write:apply-layout` sets it (mode `all`, no copies) or writes the layout into a tenant draft per chosen template (mode `selected`, text unchanged); `template-resolver:write:publish-templates` activates drafts together and reports per template what failed. The usage query lists the templates a layout serves, with `hasOwnLayout` for those that follow the default.
  -->
  
  PDF bodies follow a line grid and stay flush with the text margin.
  
  <!-- kumiko-changes
  feature: template-resolver
  type: breaking
  title: Line grid, flush tables and the address window in PDF bodies
  detail: PDF bodies print at line height 1.2. Paragraphs, lists, headings and tables are spaced by one body line (`--doc-line`, font size times 1.2) instead of 6pt after a paragraph and browser heading margins; the last element in a cell, list item, frame or the document has no bottom margin. Tables are flush with the text margin: the outer cells lose their left and right padding unless the layout table style is `grid` or the header has a background. Address paragraphs start at the text margin, have no spacing between lines, and the sender line prints at 7pt and wraps instead of being cut off. Flow text below a frame that reserves space starts 8mm under it. In the editor, cells are top-aligned, header cells print like body text, and rules appear only where the layout table style prints them; an untouched layout shows the table style "plain", as the PDF always printed it; a dashed outline marks cells while editing. Frames snap to page margins and other frames while moving or resizing (hold Alt to move freely).
  migration: Render existing PDF templates once and check the page breaks. A template that relied on the 6pt paragraph gap sets the spacing per paragraph instead.
  -->
  
  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: Modal size, labelled action menu and menu item descriptions
  detail: `Modal` takes `size: "wide"` for content with lists beside actions. The action menu accepts `triggerLabel` for a labelled button instead of the three-dots icon, and a `MenuItemDef` can carry a `description` line and its own `testId`.
  -->
  
  <!-- kumiko-changes
  feature: document-designer
  type: improvement
  title: PDF paper opens once its layout and placeholders are known
  detail: The PDF template editor shows a loading state in the canvas until the first validate, preview and layout source answers are in, so the editor no longer rebuilds right after opening and drops the caret, and the text no longer shifts when the layout arrives. A tenant default layout that was archived or deleted falls back to the built-in letterhead in the PDF, the preview and the usage lists.
  -->
  
  <!-- kumiko-changes
  feature: document-designer
  type: breaking
  title: The template title is a rich-text field in front of the body
  detail: The title above the PDF template body is a contenteditable field now, so the first `[contenteditable]` of the editor is the title, not the body. While the editor loads, a read-only placeholder carries the body id `document-designer-content`.
  migration: In e2e specs, target the body with `#document-designer-content[contenteditable="true"]` instead of the first `[contenteditable]` of the editor.
  -->

### Patch Changes

- Updated dependencies [9d30dab]
  - @cosmicdrift/kumiko-framework@0.419.0
  - @cosmicdrift/kumiko-types@0.419.0

## 0.418.0

### Minor Changes

- e9a7d69: List bulk actions can open a form for the whole selection.
  
  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: Bulk action opens an actionForm with all selected ids
  detail: A list `bulkActions` entry `{ id, label, icon?, screen, idsField }` opens the actionForm `screen` once for the checkbox selection. The selected ids arrive as a `string[]` in `idsField`, so the form's handler runs once for all rows. `idsField` must be a `multiSelect` with the new `display: "count"`, which shows "n selected" read-only. The ids travel in memory, so only the 100-row selection cap applies. The `rowAction` form is unchanged. The boot validator checks label, screen, actionForm type, field and layout (rules `list-bulk/form-*`).
  -->
  
  An actionForm can show a preview of what the submit will do.
  
  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: actionForm preview from a query over the form values
  detail: An actionForm `preview` `{ query, fields?, title?, facts?, list? }` shows a panel above the submit button. The query runs over the current form values 300 ms after the last change, not while a required sent field is empty; empty optional fields stay out of the query payload, an untouched money field that holds only its currency included. Its result renders as facts and a table. A failing query shows a hint and never blocks the submit. The boot validator checks the query, the sent fields and the labels (rules `action-form-preview/*`). A form bulk action's write handler must bound the id list with `.max(MAX_BULK_SELECTION)` and check every id itself. Facts (also the success box ones) and list columns take an optional `type` (`number`, `money`, `date`, `timestamp`); a money value is `{ amount, currency }` in major units.
  -->

### Patch Changes

- 11bc811: Review fixes: signature ink check and signer email, field AI assist, shell accessibility and PWA scope, video setup tools, monotonic ingest progress, feature-ast parse errors, kms codemod hints, plural and formal-address checks, and tests.
  
  <!-- kumiko-changes
  feature: document-ingest-foundation
  type: fix
  title: Ingest progress only moves forward
  detail: Parallel `reportIngestProgress` calls for one file can land in any order; the progress row now keeps the highest `pagesDone`, a report whose progress is already stored stops early, and after 10 version conflicts the call throws instead of returning silently.
  -->
  
  <!-- kumiko-changes
  feature: signature
  type: fix
  title: Empty signatures are rejected on every background
  detail: The ink check treats an image as having a solid background only when all four corners are opaque and identical; a lone opaque pixel no longer counts the whole image as ink, and signer emails must be valid addresses.
  -->
- Updated dependencies [e9a7d69]
- Updated dependencies [d7d1009]
- Updated dependencies [11bc811]
- Updated dependencies [aa8ee93]
- Updated dependencies [01224e7]
  - @cosmicdrift/kumiko-framework@0.418.0
  - @cosmicdrift/kumiko-types@0.418.0

## 0.417.0

### Minor Changes

- b969c3e: New look for lists, forms, drawers, record pages, the shell and dashboards, plus options to match a design board without app CSS. The desktop sort dropdown of a list is now opt-in.
  
  <!-- kumiko-changes
  feature: renderer
  type: breaking
  title: Board look for lists, forms, record pages and the shell
  detail: Lists get a new header, empty state, pager, toolbar, row actions and phone cards; the "…" menu only shows for overflow actions. New list options: `mutedRowField`, column `ellipsis` and `emphasis`, `dateOnlyAfterDays` on date columns, `toolbarSort`, `hideCountFooter`. `ListBadgeTone` is exported from `@cosmicdrift/kumiko-types` and badge tones also take the SelectOptionTone words. Record pages: `pageNavigation: false`, `mobileSummary`, `metricsPlacement.narrow: "before-steps"`, `MetricSpec.visibleWhen`, `photosBeside`, `recordSections.omitFirstTitle`, field option `concealed`, banner `iconless`; read-only groups with explicit `columns` render as a facts grid. Forms: banner variant `assist`, `FormProps.topBanner`, compact ConfigCascade, booleans as an off/on segment in settings, pinned footer actions with `hideIcon`, no cancel button in the drawer footer, drawers full screen on phones. Dashboards: progress-list `labelParams`, stat tiles as one text line on phones, the bell only renders with unread notices. The emptyState action no longer needs an icon. The i18n key `kumiko.pager.goToPage` is replaced by `kumiko.pager.pageOf`. Form fields: layout field options `badge` (`{ label, tone }` or `{ field, tone }`, type `FieldBadge`) and `hintField` (value field shown as a muted hint under the field); the badge sits next to the label. Number and money fields show a `suffix`/currency symbol right behind the number on a full-width field; textareas are four lines tall by default; choice chips are 26px pills (primary border and light fill when chosen); the hint of a field with `aiAssist` stays directly under the textarea, before the chips and the AI input. Record pages show the summary directly under the title, the status chip next to the H1 and the mobile summary left-aligned under it; destructive header actions move into the "…" menu; groups of a fields section render as labelled grids; a fields section description sits muted under the data (first sentence bold) on record pages; with `photosBeside` the data column is 380px wide. `photoGrid` gets `badgeField` (row text shown as a warn badge on the image) and tiles without `captionField` read "Photo n" (new key `kumiko.photo-grid.fallback-caption`); tiles are edge-to-edge images with the caption below, and the tile's per-photo actions stand in the caption row on the right (they wrap below it when a phone tile is too narrow). Next-step buttons are 36px high without icon and the "Vorher klären" chips wrap. Dashboards: stat strip tiles are separate cards on desktop, panel subtitles sit right in the head, the progress-list takes `subtitleField` (answer field shown muted at the head's right), the bar sits above the label row, a deadline cell uses the warn tone when the row has tone warn, `hideOnNarrow` columns stay out of phone cards, a text panel starting with a lead gets a primary accent bar and `**bold**` in paragraphs renders bold, the assist banner has a primary left bar. A list hint detail (`plainSentence`) is always muted text, never a tone badge. configEdit takes `compact: true` (no origin icon or reset link, no accent bar, uppercase group labels, form column max 940px). New list column options `multiline: true` (free text: wraps instead of ending in "…" and a line break in the value starts a new line, table and phone card; the helpdesk reply message uses it). A function-rendered column (reference columns) now shows its string `emptyPlaceholder` through the shared empty cell (translated, muted). A configEdit whose keys all carry `mask.section` keeps the feature description on its first section. The key-looking heuristic for `emptyPlaceholder` is gone: every string goes through translate and `cardAbove: true` (phone card: the column's line stands above the title, muted). A relatedList in tabs mode sits in a bordered card with a grey header row inside the page margin. Settings rows (`layout="row"`) put the control beside the label from a 384px container width (label and control share the row 1:1; the generated settings hub with `compact` is 940px wide, so it reads as rows), below that they stack. The photo grid sets its column templates as arbitrary properties (two columns on a phone, three from md) so a missing utility cannot collapse it to one column. Record pages, round 2: every projectionDetail section takes `tabLabel` (i18n key of the tab name; the `title` stays the card heading), `after` (a `{ react: { __component } }` slot drawn directly under the section card, also beside `photosBeside`) and the phone options `hideOnNarrow: true`, `showOnNarrowOnly: true` (exclusive), `titleOnNarrow: false` (no section title below `sm`); fields and writeForm sections take `descriptionNarrow` (short description on the phone), an edit field `{ field, hideOnNarrow: true }` leaves the grid below `sm`, `layout.narrowTabs: false` drops the tab strip on the phone so the visible sections stand one under the other, `header.narrowTitle` (i18n key) is the short title in the phone top bar, `photoGrid.badgeFirst: true` sorts tiles with a badge to the front. A writeForm section takes `submitWith`: the id of a writeHandler action in the screen's `actions`; the section then has no submit button, and that action sends its own payload plus the current form values in one write after the form validates (a form field named like a payload key, a `submitWith` that is no writeHandler action and two forms for one action fail at boot). The `after`, `tabLabel`, `descriptionNarrow` and `narrowTitle` texts are i18n keys. A navigate action takes `icon: false` (no icon, not even the id-derived default). A dashboard list `footerLink.label` is optional: without it only `moreText` shows, as muted text without a link. List columns get `hideWhenDocked: true` (leaves a table whose container is narrower than `md`, the docked assistant panel, while the phone card still shows it). Behaviour change on the phone: with `mobileSummary` set, the record header shows no status chip row and no subtitle under the H1, only the H1, the mobile summary and then the AI text.
  migration: Lists that want the desktop sort dropdown set `toolbarSort: true`. Apps that override `kumiko.pager.goToPage` move the text to `kumiko.pager.pageOf`. Snapshot and DOM tests that assert old list, drawer or header classes need new expectations.
  -->
  
  <!-- kumiko-changes
  feature: renderer
  type: breaking
  title: List cells stay blank when empty, truncate, and phone cards follow the board
  detail: Empty cells render nothing by default (no more "—"); `emptyPlaceholder` is now `string | false` (an i18n key or literal shown muted in the empty cell; `false` keeps the cell blank). New column options `tone: "muted"` (whole column in the muted text colour) and `cardBadge: true` (the phone card shows the column right of the title as an outlined neutral pill; without one the first select column stays the badge). `RowActionDisplay` gains `"text"` (muted text without a button, e.g. a closed state). Table cells truncate with an ellipsis instead of wrapping (headers still wrap); a pill column shows its pill with a dot next to the cell text. Phone cards: a column with `emphasis` leads the card as a primary line with a sparkle icon and its pill on the right; `responsive` and `text` row actions sit in the card footer (the soft AI action on the left, links right); the card status pill sits right in the title row. A list facet bound to `namedFilters` is now appended after the other facets. A select facet reads only its label while unfiltered. The pager shows "0 of 0" (key `kumiko.pager.statusEmpty`) for an empty list, with an outlined page-size select and 32px outlined arrows. Stand-in screens (`visibleWhen` fallback) draw neither pager nor count footer. The phone sort line reads "Sorted by X ↓" without the count (key `kumiko.list.sort.summary` lost `{count}` and `{noun}`); the filter button shows a sliders icon. The new column option `hideWhenDocked: true` leaves a table whose container is narrower than `md` (docked assistant panel), measured with a ResizeObserver; `hideOnNarrow` only means the phone viewport. A list row (table and card) whose id equals the `ScreenFocus` record id is highlighted (light primary fill, 3px primary bar on the left). Relative times in lists (`relativeTime` format and the live formatter) read short and uniformly: "just now", "5 min. ago", "yesterday, 19:02", "2 days ago", an absolute date after 7 days, in all locales. A `hideOnNarrow` column is never the phone card title, the first visible column is; `cardAbove` columns do not count toward the three card meta lines; an `emphasis` column leads the card like a hint column, so a computed column with a renderer can be the "to do" line.
  migration: Tests and apps that expect "—" in empty list cells set `emptyPlaceholder: "—"` or update the expectation. Apps that override `kumiko.list.sort.summary` drop `{count}` and `{noun}`. Tests that assert `whitespace-normal` list cells or long relative texts ("5 minutes ago") need new expectations.
  -->
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: Dashboard labelNarrow, AI badges, compact settings hub, stand-in and header fixes
  detail: Dashboard stat `labelNarrow` (i18n key) replaces `label` below sm and resolves with `{ count: <stat value> }`, so a plural key gives "1 answer" / "2 answers". Dashboard list badge columns take `badgeIcon: "sparkles"` (soft blue AI pill with a sparkles icon, no dot); the "more" footer link is primary. `ConfigMask.compact: true` renders the generated settings screen like `configEdit` `compact: true` (no origin icon or reset link, no accent bar, large section labels). Behaviour change: every compact `configEdit` screen now also drops name-derived field icons (e.g. the phone icon) on all viewports, previously only below sm; `ConfigMask.section` (i18n key) groups keys under their own titled section. Number chips with a field `suffix` show "15.000 €" style text. The photo grid is 2 columns, 3 from md. Inline banners with a title show it as a muted label above the text. A form that only a record screen's `actions` (navigate or drawer) open now counts as reachable, so it no longer needs `dormant: true`. Stand-in screens no longer show a pager or count, empty lists draw no header row or frame, `HeaderActionPinned` takes `hideOnListScreens` (the KI trigger can leave list screens on phones), and related lists on phones render plain cards.
  -->
  
  <!-- kumiko-changes
  feature: renderer
  type: breaking
  title: submitWith actions never write without their form, relative "just now" is translated
  detail: A projectionDetail action that a writeForm section submits (`submitWith`) now refuses to write when that form is not mounted (other tab, hidden by `visibleWhen`) and shows an error instead of silently sending only its own payload. A form hidden by CSS (`hideOnNarrow`, `showOnNarrowOnly`) keeps its loaded values; when its validation fails the action shows an error naming the fields. Boot rejects a `submitWith` action in a tabs layout unless its `showOnTabs` lists only the form section's id. The "just now" text of relative times is the new key `kumiko.time.justNow` (en, de, es, fr, it) instead of a built-in table; `RelativeTimeOptions.justNow` is now the translated text (string) instead of a boolean.
  migration: Tabs layouts with a `submitWith` action add `showOnTabs: ["<form section id>"]` to that action. Callers of `formatRelativeTime` that pass `justNow: true` pass the translated text instead.
  -->
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: Board fixes round 3: header action placement, feed counts, docked columns, label sections
  detail: A projectionDetail action takes `placement: "menu"` (same as entityEdit): it goes into the header "…" menu instead of a button; without a header menu it stays inline. A feed panel takes `showTotal: true | { text }` (i18n key with `{shown}` and `{total}`, `{total}` is the query's `total`, else the rows returned), shown right in the panel head like a list panel's. `hideWhenDocked` now also applies while the shell reports a docked assistant panel (`--agent-panel-width` above 0), not only in a container narrower than 768px. configEdit `compact` is 940px wide (settings rows split 1:1), and the label of a settings row wraps instead of ending in "…". A writeForm section on a record page draws its title as the small uppercase label like the other sections. `photoGrid.badgeFirst` moves badged tiles to the front only below `sm`; from `sm` up the natural order stays. A fields section description sits above the data on a phone and under it from `sm`. An empty first cell of a clickable list row shows its `emptyPlaceholder`. The label-less "k more" text under phone dashboard cards is primary. A column with `emphasis` keeps bold foreground text in a muted row (`mutedRowField`) and in a phone card's `cardAbove` line.
  -->
  
  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: Board fixes round 8: docked columns, photo tiles, compact save bar, muted titles, record hints
  detail: `hideWhenDocked` also reacts when the shell sets `--agent-panel-width` after the table mounted (an overflowing table keeps its width, so the resize observer alone never fired). Photo tiles are 3:2 on a phone and flat 2:1 from md, cropped with object-cover. The save bar of configEdit `compact` is pinned at the page bottom with a separator line like on a record page; only the form column is capped at 940px. The clickable title of a muted row (`mutedRowField`) follows the muted colour; only a column with `emphasis` stays dark. A writeForm section's `hintField` and field badge fall back to the screen's record values for fields the form does not hold; only form fields are submitted. The content area (`<main>`) of both `DefaultAppShell` and `WorkspaceShell` makes room for a docked assistant panel (`--agent-panel-width`) like for a non-modal drawer, so lists and their row actions no longer sit under the panel; the top bar keeps the full width.
  -->
  
  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: Board fixes round 9: tab tables, phone dashboard, document-designer overview
  detail: A relatedList tab's table draws no count footer (hideCountFooter; the tab label already says how many rows there are). The phone stat line of a stat group spreads its items across the line and wraps between them, with the number semibold (as in every StatBoxCell), and a dashboard panel's subtitle and action group may shrink and wrap (on a phone it stacks under the title) instead of widening the page. The document-designer overview caps its slug, used-by and overridden-by cells narrower so the platform overview fits 1280px with the wider board padding. Concealed field values stay muted in the field grid instead of taking the value weight and colour. A text panel keeps an unpaired `**` as literal text instead of bolding the rest of the paragraph.
  -->
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: Text.narrow and Section.hint primitive props
  detail: The primitives contract gains `TextProps.narrow` (phone wording for a text line) and `SectionProps.hint` (`{ text, textNarrow?, testId }`, the muted hint a record section prints under its data, above it on phones). The web primitives render both; custom primitive sets can ignore them and fall back to the wide text.
  -->

### Patch Changes

- Updated dependencies [b969c3e]
- Updated dependencies [6d80f27]
  - @cosmicdrift/kumiko-types@0.417.0
  - @cosmicdrift/kumiko-framework@0.417.0

## 0.416.0

### Minor Changes

- 934172f: An actionForm redirect can carry search params from the result, so a submit can land on a custom screen such as `?cmd=<id of the new thread>`.
  
  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: actionForm redirect with searchParams to custom screens
  detail: The object form of `redirect` takes `searchParams` (`{ cmd: "threadId" }` opens the target with `?cmd=<threadId>`); each value names a flat field in the success payload and a missing or non-string field leaves its param out. `idFrom` is now optional (default "id" as with the string redirect), so a redirect to a custom screen needs no record id. Boot rejects `searchParams` on non-actionForm redirects and empty keys or fields; `idFrom` on a target without an id stays rejected.
  -->
- add54f1: More declarative screen options for boards. Dashboards take `layout: "main-side"` with `column: "side"` or `column: "top"` (full width above both columns) on panels, a text panel takes `icon`, a list column with `display: "button"` takes `variant: "primary"`, and a stat-group child with `hideOnNarrow` is now left out on phones (a group may not hide all of its children). The steps panel of a projectionDetail takes `moreActionsLabel` and `visibleWhen`, projectionDetail takes `initialTab`, `footerHint` and renders `slots.afterForm` (which receives `activeTabId`); `footerActions` stay in the phone footer instead of folding into the more-menu. Forms take `layout.allRequiredHint: false`, and actionForm `fieldLabels` and `fieldDescriptions` accept `{ key, params }` filled from form values. The AI prompt input submits with Enter (the Apply button is gone), `valueChips` show formatted values and mark the current one, and a client row action takes `successMessage: false`.
  
  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: Board options for dashboards, projectionDetail and forms
  detail: Dashboard `layout: "main-side"` lays panels out in a two-thirds main and a one-third side column (`column: "side"` on a panel; below sm one column in `narrowOrder`); a boot rule rejects `column` without that layout. Text panel `icon` (an extension-section component) leads the text. List column `variant: "primary"` (with `display: "button"`) draws the filled button. A stat-group child with `hideOnNarrow` is unmounted on phones; the boot rule now only rejects a group whose children all hide. projectionDetail `steps.moreActionsLabel` (i18n key before each step's further actions) and `steps.visibleWhen`, `initialTab: [{ when, tab }]` (first matching rule wins, else the first visible tab; an explicit `?tab=` wins over it), `footerHint` (i18n key, left of the footer actions, hidden on phones; needs `footerActions`) and `slots.afterForm` under the active tab's sections (the slot component gets `activeTabId`; it renders on every RenderEdit screen that declares it). `footerActions` are pinned in the phone footer next to the primary action instead of the more-menu. `layout.allRequiredHint: false` keeps the per-field asterisks instead of the all-fields-required hint. actionForm `fieldLabels` and `fieldDescriptions` take `{ key, params: { placeholder: "fieldName" } }`, filled from the form values including hidden fields; a description with an empty param value is not shown; a boot rule rejects params that name no field of the form. `aiAssist.prompt` submits with Enter and the Apply button and its `kumiko.field.aiAssist.apply` key are removed. `valueChips` format the text by field type (money with locale and currency, numbers with locale) and render the chip equal to the current value pressed with a check mark. Client row action `successMessage: false` shows no toast.
  -->
- add54f1: The relativeTime format takes style, withTime, absoluteAfterDays and timeZone, config keys can be shown read-only in the settings hub, projectionDetail metrics use the UI locale, and inline card meta wraps on phones.
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: relativeTime options style, withTime, absoluteAfterDays, timeZone
  detail: A column renderer or metric format { format: "relativeTime" } accepts style "short" (41 min. ago), withTime (yesterday, 10:18 and the absolute date with the clock time), absoluteAfterDays n (absolute date such as 29 Oct 2026 from n days on) and timeZone. Boot validation rejects a bad style, a non-integer absoluteAfterDays below 1 and a non-boolean withTime. Without options the text is unchanged.
  -->
  
  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: ConfigMask.readOnly shows a key without an input in the settings hub
  detail: mask: { title, readOnly: true } keeps the key on the generated settings screen as a read-only field. A readOnly key that is also required fails at boot, since nobody could fill it.
  -->
  
  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: projectionDetail metrics format relativeTime in the UI locale
  detail: A metric with format { format: "relativeTime" } fell back to the browser language ("42 minutes ago" in a German UI). The metric now passes the UI locale, unless the format sets its own locale.
  -->
  
  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: Inline card meta wraps instead of truncating equal-width columns
  detail: On phones, narrowInline list columns sit in a wrapping row with natural widths; only a single over-long element is truncated.
  -->
  
  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: Banner actions wrap below the text on phones
  detail: A banner with actions (such as the projectionDetail banner) squeezed its text into a narrow column next to the buttons on phone widths. Below sm the row now wraps: the text keeps the line and the actions take their own line. Desktop is unchanged.
  -->
  
  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: relativeTime counts calendar days and falls back to the browser language
  detail: "Yesterday" and the day count now come from calendar days in the format's timeZone (default: the runtime zone) instead of rounded hours, so a value from the day before yesterday no longer reads "yesterday, 22:00" shortly after midnight. Without a locale the format used en-US instead of the browser language.
  -->
  
  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: Read-only settings fields offer no reset button
  detail: A configEdit field marked readOnly in the layout (including keys with mask.readOnly) no longer shows the "reset override" button in its cascade display.
  -->
  
  <!-- kumiko-changes
  feature: framework
  type: fix
  title: Boot validation checks the relativeTime timeZone
  detail: A relativeTime format with an unknown timeZone such as Europe/Berln fails at boot instead of throwing when the cell renders.
  -->
- add54f1: New screen options for forms, lists and record details: `aiAssist` (stackable chips and a free instruction on a text field that call a configurable query) and `valueChips` (quick values on a number or money field) on form fields, `fieldDescriptions` and `formErrorOnTop` on actionForm, `pillField`/`pillToneField` and `format: "phone"` on list columns, `footerActions` on projectionDetail, `photoGrid` on relatedList, and `icon` on the record summary. The flaky Replace step of write-only fields is fixed. projectionDetail tabs can stack several sections (fields, relatedList, the new `stepList`) under one tab and hide a tab with `visibleWhen`; actionForm gets `infoBand`, `fieldBadges` and chip multi-selects (`display: "chips"`); an empty list no longer shows an entry-count footer; the drawer is a bottom sheet on phones.
  
  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: Form helpers, list pills, phone cells, pinned footer actions and photo grid
  detail: Form fields take `aiAssist: { query, resultField, chips: [{ label, params }], prompt: { param, placeholder } }` (an active chip's `params` and the typed text are sent to the registered `query` together with the form's load/prefill payload; chips stack, `resultField` of the result is written into the field; labels and placeholder are i18n keys) and `valueChips: { from }` (chips from an array field of the form). actionForm gets `fieldDescriptions` (field to i18n key, help text under the field) and `formErrorOnTop`. List columns get `pillField` and `pillToneField` (a second pill beside the value) and `{ format: "phone" }` (a tel: link). projectionDetail `footerActions` moves actions from the header into the pinned footer (`align: "start"` on a declared action sets it on the left), relatedList `photoGrid: { imageField, captionField }` draws rows as image tiles with their row actions (new optional `PhotoGrid` primitive), and `summary.icon` leads the record sentence with an icon. Boot rules reject unknown fields, wrong field types and invalid chips. Write-only fields no longer close an open Replace when the record reloads. projectionDetail: adjacent sections sharing one `id` form one tab (the first section gives label and count). New section kind `{ kind: "stepList", field, title? }` renders a numbered vertical step list from an array field of the detail query (`StepListItem`: title, status, statusTone, description; optional `StepList` primitive). Every projectionDetail section takes `visibleWhen: { field, eq | ne | in | notIn }` evaluated on the record; a hidden section drops out of the tab strip. actionForm `infoBand` (i18n key, banner with a sparkles icon above the fields) and `fieldBadges: { field: { label, tone } }` (badge next to the label); multiSelect `display: "chips"`; `aiAssist.contextFields` sends other form fields in the query payload and re-runs the query when they change. A list that shows its emptyState has no `0 entries` footer. DefaultDrawer is a bottom sheet (max 90% height) on narrow viewports. actionForm `summary.paramsFromLoad: string[]` fills summary placeholders from fields of the load result (boot rule: field must be in the load query's outputSchema). actionForm `load: { passPrefill: true }` sends the drawer's prefill values (e.g. `vehicleId`) in the load payload; `aiAssist.noteField` shows a short note from the query result under the field. Boot rules cover stepList field, visibleWhen field, unknown fieldBadges and contextFields.
  -->
- add54f1: WhatsApp templates can carry quick-reply payloads and a header image, and table columns can show a timestamp as relative time.
  
  <!-- kumiko-changes
  feature: channel-whatsapp
  type: improvement
  title: WhatsApp sendTemplate takes quickReplyPayloads and headerImageLink
  detail: quickReplyPayloads (1 to 10 entries, each non-empty and at most 256 characters) adds one quick-reply button component per entry, so a tap comes back with that payload. headerImageLink (https only) adds an image header. Components are sent as header, body, buttons; without the new fields the request is unchanged.
  -->
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: Column format relativeTime
  detail: A list column with renderer { format: "relativeTime" } shows an ISO timestamp or epoch ms as "5 minutes ago" in the user locale. The text is computed at render time and does not tick.
  -->

### Patch Changes

- add54f1: projectionDetail on a phone: with `metricsPlacement: { narrow: "after-guidance" }` in the screen form layout the metrics and tabs now stay above the tab content (the header parts get their own flex container), and `footerActions` that mix an `align: "start"` action with others stay visible in the pinned footer instead of folding into the "…" menu (nested footer fragments are flattened), the start group filling the row.
  
  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: projectionDetail on a phone keeps metrics above the tabs and start-aligned footer actions visible
  detail: With `metricsPlacement: { narrow: "after-guidance" }` the metrics and tabs stay above the tab content on a phone. `footerActions` that mix an `align: "start"` action with others stay in the pinned footer instead of folding into the "…" menu; the start group fills the row.
  -->
- add54f1: Row click ignores clicks from controls inside custom cells and from portaled content such as drawers.
  
  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: Row click ignores controls inside custom cells and portaled content
  detail: A list with a row click opened the row when a button, link or input inside a custom cell was clicked, and also on clicks inside a drawer or menu portaled from that row. Those clicks now stay with their control.
  -->
- Updated dependencies [934172f]
- Updated dependencies [add54f1]
- Updated dependencies [add54f1]
- Updated dependencies [d147995]
- Updated dependencies [add54f1]
- Updated dependencies [add54f1]
- Updated dependencies [add54f1]
  - @cosmicdrift/kumiko-types@0.416.0
  - @cosmicdrift/kumiko-framework@0.416.0

## 0.415.0

### Minor Changes

- b56f27a: Board gaps round 11: drawn icons for all apps, facet labels, empty list header, short forms for card sentence, step title and banner, bell in the menu.
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: board gaps round 11, drawn icons, facet labels, empty list header, short forms, bell in the menu
  detail: Visible change for all apps: the search, sparkles, wand and pencil icons (`Icon` keys `search`, `sparkles`, `wand`, `pencil`), the list search field, the nav search and the filter toggle use new drawn icons, exported from renderer/web as `DrawnSearch`, `DrawnSparkles`, `DrawnPencil`, `DrawnFilter`, `DrawnWand`, `DrawnPanel`. `navStyle` plain shows `DrawnPanel` on every width instead of the hamburger. Facet triggers split "Label: " grey from the value in its own span (`facet-<field>-value`), the sort select too (`<testId>-value`); with `narrowFacets` pills an empty select shows the label only. New options - `NamedFilterFacetOptions.hideEmpty` (zero-hit entries leave the select, "all" and the active entry stay; the counts are requested without `showCounts`), `ListColumnHint.narrowField` (shorter sentence on the phone card), `RecordStep.narrowTitle`, `RecordNotice.narrowTitle` and `narrowText` (also `BannerProps`), `WorkspaceShell.notificationBellPlacement: "header" | "overflow"` (overflow moves the bell into the always-visible "…" menu). `narrowPlacement: "behind-filter"` now works on lists that do not fill their height (search and filter toggle share one row below sm). A `frame: "card"` list from sm up keeps its header row when empty, with the empty state in the same card. Boot rule `query/output-field-missing` also checks `hint.narrowField`; the projectionList count-acceptance rule also applies to `hideEmpty`.
  -->
- 175e232: WorkspaceShell gets `contentSurface` and `navStyle`, and lists, dashboard panels and detail pages move closer to the KI-first boards.
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: WorkspaceShell contentSurface and navStyle, board look for lists, panels and detail pages
  detail: `WorkspaceShell` takes `contentSurface?: "card" | "background"` (default "card") and `navStyle?: "default" | "plain"` (default "default"). `plain` drops the leading icons of the expanded sidebar, styles groups, entries, active entry and search like the board, shows the create plus of an entry only on hover and focus (always on coarse pointers), renders a visible plus on a group's label, shows the hamburger in the header (also in the Akte header on desktop) and sets the header to 58px. Defaults changed for all apps: the notification bell has no border, its counter is a small destructive pill; the dashboard panel header has no divider and board spacing, the titled stat strip is a grid, panel stat tiles use the page background; the pager footer reads "1–10 von 26 · 10 pro Seite" (no noun, no arrow at the page size, plain page buttons); the summary and totals row of a table keep their background under the sticky actions column; select-facet triggers show the label grey and the value in foreground or primary when set; select-facet dropdown counters sit right and a chip can set `separatorAfter` (new on `EntityListFacetExtraOption`); tab counts are pills; metric tiles show `sub` on its own line; Fristen date cells are mono; button columns of a dashboard list are right-aligned. `kumiko.pager.status.noun` is removed (unused). Also new: `NamedListFilterRef.emptyState` takes `paramsQuery` (a registered query QN without payload, run only while the empty state is on screen; its result object becomes the translation params of `description`; without data the description is not rendered; boot rules `list/named-filter-empty-state-params-query-empty`, `...-without-description` and `query/not-registered`); `NamedListFilterRef.separatorAfter`; `narrowPlacement: "behind-filter"` on `EntityListFacetConfig` and `NamedFilterFacetOptions` (the remaining facets follow the usual phone rules, both clusters share one filter toggle); `prefix` on a detail header subtitle part; `MetricSpec.subFieldNarrow`; `steps.narrowMoreLabel`, a plural base key (`<key>.one` and `<key>.other` with `{count}`; default `kumiko.detail.steps.more`). Phone cards and dashboard cards draw the tone as an inner 4px stripe instead of a left border; table row tone stripes are 4px; further step actions are grey 12.5px; the phone stat strip has no tone border; the chain panel beside the steps stretches to their height. Phone detail pages and lists: new list column option `narrowInline` (consecutive columns with it share one line of values with a 12px gap on a phone card, no separator; other apps are unaffected until they set it); new `CardOptions.headerLayout: "stacked" | "inline"` (inline puts title, subtitle and actions on one row without a divider; the chain panel uses it); `StatCard` takes `boardPadding`; the pager of a phone card list is plain text on the page without bar or border and the sort sentence is a muted 12px line; the lead paragraph of a dashboard text panel is followed by a smaller dated hint line; the page heading is 20px on a phone, detail pages use 16px side insets there, steps are divided rows with a 4px tone stripe and a "more steps" toggle row, the record summary has a heading-face sentence with a left stripe, metric tiles use 2-column phone spacing with a short `narrowSub` beside the value, and tab strips scroll sideways with tighter spacing on a phone. `StepList` for a plan card: `StepListSelection.compact` (no select-all row, selection actions visible at 0 selected, muted header, left-aligned footer, the checkbox replaces the status icon of selectable rows), `StepSelectionAction.labelForCount(count)` (replaces the appended " (n)", the action is disabled at 0), `StepSelectionAction.ignoresSelection` (no counter, always enabled, `onClick` still gets the selection), `StepTag.side` (tag in the right column above a trailing link), `progress: "total"` ("n steps", keys `kumiko.widget.step-list.total.one` and `.other`) and `footerNote`. In a list or dashboard panel with row tones every narrow card now carries the stripe, grey for neutral rows, so all cards share one inset. A filter toggle on the phone is marked active while a facet behind it is set.
  -->
- 4e4a883: A named filter on an entity list now reaches the client with its full access rule, checked by `isUiAccessGranted`.
  
  <!-- kumiko-changes
  feature: framework
  type: breaking
  title: Named filter refs carry `access` instead of `roles`
  detail: `NamedListFilterRef.roles` is replaced by `access` (an `AccessRule`), set by the framework from the entity filter's rule; an authored `access` is dropped like `roles` was. The client offers a chip with `isUiAccessGranted(ref.access, userRoles)`, so `anySignedIn` and `openToAll` follow the same rules as role-gated screens: `anySignedIn` opens a rule only next to the `anonymous` role, and `openToAll` needs a non-empty reason. Before, every rule form other than a plain role list was offered to everyone. `isNamedFilterOffered` is removed from the renderer.
  migration: Remove `roles` from `NamedListFilterRef` literals in screens (it was framework-owned and dropped anyway); the restriction is declared once as `access` on the entity's `namedFilters` entry. Code reading `ref.roles` from a built app schema reads `ref.access` instead.
  -->

### Patch Changes

- 7d4d98b: The card meta limit counts lines: a run of `narrowInline` columns is one line, as the card draws it. `narrowPlacement` also works on the `facets` of a projection list.
  
  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: Card meta limit counts lines, projection list facets honour narrowPlacement
  detail: The boot rule `list/card-meta-overflow` counted every meta column, so a run of `narrowInline` columns that the card draws on one line failed the boot. It now counts lines. `ListFacetSpec` takes `narrowPlacement`, so a facet of a projection list can open behind the filter icon on a phone, as on entity lists.
  -->
- 936c2fa: A `Drawer` with `side="bottom"` stays a bottom sheet on a phone and keeps its `panelClassName` there.
  
  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: Bottom drawers stay docked on narrow viewports
  detail: Below the narrow breakpoint every Drawer went full-screen and ignored `side`. With `side="bottom"` the panel now stays at the bottom edge with the dimmed page behind it. Other sides keep the full-screen layout.
  -->
- e701e18: Detail pages no longer show two h1 for a moment, and the `warn` stat tone uses the status-warn token.
  
  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: detail pages show one h1 at a time, stat warn tone uses status-warn
  detail: DefaultPageHeader sets the bodyTitle flag in a layout effect, so the shell breadcrumb no longer paints its own h1 next to the page's h1 under a slow CPU. The `warn` tone of StatCard, StatStripCell and MiniStat used the destructive color; it now uses `status-warn` and `status-warn-surface` like the other widgets.
  -->
- 793b9df: An app that drops the `pwa` option no longer leaves its old service worker running in users' browsers.
  
  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: Dropping the pwa option retires the leftover service worker
  detail: Without the shell meta, the web client unregisters the service worker for its own scope when it is served as `/sw.js` and a cache with that scope's `kumiko-pwa-<scope hash>-` prefix exists, then deletes those caches. App-owned workers and other apps on the same origin have no such cache and stay untouched. `PWA_CACHE_NAME_PREFIX` now lives in the renderer headless entry and is re-exported by the server runtime script module.
  -->
- b018a5d: Row decoration in infinite lists asks only for the rows loaded since the last answer.
  
  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: Row decoration sends only new ids and keeps earlier answers
  detail: In an infinite list each decoration call carries only the ids that have no answer yet; answers are merged across calls and dropped when the list's filter or sort changes. A reload after a write still asks for every id. A decoration query can now cap `ids` at the page size without losing the decoration once more pages are loaded.
  -->
- 09348da: An entity list that is not searchable no longer sends `search` when `q` is in the URL.
  
  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: Non-searchable entity lists ignore a stale q in the URL
  detail: The entity list payload now gates `search` on the same searchable decision as the toolbar, like the projection list already did. A leftover `?q=` can no longer reach a query handler that does not accept it, and the keys sent match what the boot validator derives.
  -->
- ec48537: Renderer review fixes: the file View action no longer opens the clicked row, badge cells follow the column renderer, dashboard lists honour `emptyPlaceholder`, phone steps keep their further actions, guidance actions never send a step key as record id, summary footer keys are unique, and the page editor no longer asks to discard after a successful save.
  
  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: Renderer review fixes for file view, badge cells, dashboard lists, steps and the page editor
  detail: The PDF View action and its drawer stop click propagation so a row click does not fire. A badge or button column shows the same text as the cell without display (lookup renderer, FormatSpec) and only computes it when needed. Dashboard list columns honour emptyPlaceholder false. Steps keep their further actions in their own row below sm. Payload-less write and client actions of guidance items are left out when the shown record id is unknown. Summary footer cells get unique keys. The managed-pages editor reports clean right after a successful save and computes its initial draft once.
  -->
- 2891f68: The server clock header is stamped after the handler, the RLS boot catalog reads policies in one query, and the list boot rules check sort directions, summary params and badgeDot on hint columns.
  
  <!-- kumiko-changes
  feature: framework
  type: fix
  title: x-kumiko-now is stamped after the handler ran
  detail: The header was set before the handler, so freshly written timestamps looked up to the handler runtime in the future to the client. It is now read after next(). The RLS boot catalog reads all policy shapes in one query instead of one per table. Boot rules now reject sortOptions dirs the projection query's sortDirection enum lacks, summaryRow.params keys the summary query does not know, and badgeDot on a hint column. LIST_TOOLBAR_ACTIONS_PLACEMENTS is the single source for toolbarActionsPlacement. billing-foundation process-event takes the subscription lock before reading the current subscription.
  -->
- 50447ab: Renderer review fixes: topbar actions in their own shell context, screen focus survives the unmount of a second reporter, nav collapse state is cleared on logout, dashboard phone line and pager and sort summary format like the cells and in the app locale, DOM tests reset web storage after each test.
  
  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: Renderer review fixes for shell focus, logout and locale formatting
  detail: `ShellTopbarActionsProvider` carries the shell's topbar actions in a context of its own, so `ShellFocusContext` consumers no longer re-render with every shell render and `useShellFocusHost` takes no argument. `useSetScreenFocus` only clears the focus it set itself. `clearNavCollapseState` runs on logout. The dashboard list phone line uses `dashboardListCellText` (bar as percent, i18n keys translated, `renderValue`), and the pager and the sort summary format numbers with the app locale.
  -->
- 34e38a0: A titled dashboard stat strip no longer leaves an empty cell for a tile the user may not open; dashboard cards share the hint sentence style, and a few docs and types are corrected.
  
  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: Titled stat strip drops tiles the user may not open
  detail: The strip wrapped every stat in its own cell, so a gated tile left an empty cell with a dangling separator. Gated tiles are now filtered before the cell is drawn. The dashboard card headline reuses the table's hint sentence class, the createPlacement and rowActionMode docs match the code, and TEMPLATE_EDITOR_SCREENS is read-only.
  -->
- 4319b98: A segment label wider than its column ends in an ellipsis and stays readable as a tooltip.
  
  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: Long segment labels end in an ellipsis instead of being clipped by the group
  detail: A segment is now at most as wide as its group, cuts its label with an ellipsis and names the full label in title. Short labels look the same and segments still wrap to the next row.
  -->
- Updated dependencies [7d4d98b]
- Updated dependencies [936c2fa]
- Updated dependencies [9e86e17]
- Updated dependencies [0dde660]
- Updated dependencies [6f8efad]
- Updated dependencies [b56f27a]
- Updated dependencies [175e232]
- Updated dependencies [0c06c90]
- Updated dependencies [98e82ff]
- Updated dependencies [4e4a883]
- Updated dependencies [36c874d]
- Updated dependencies [b018a5d]
- Updated dependencies [939c0cb]
- Updated dependencies [cabb8f3]
- Updated dependencies [2891f68]
- Updated dependencies [34e38a0]
- Updated dependencies [a4e9adf]
  - @cosmicdrift/kumiko-framework@0.415.0
  - @cosmicdrift/kumiko-types@0.415.0

## 0.414.0

### Minor Changes

- d205705: Anonymous uploads are bound to a record only with the claim handle the upload returned.
  
  <!-- kumiko-changes
  feature: files
  type: breaking
  title: Anonymous file uploads need the claim handle to be bound
  detail: All anonymous visitors share one session user id, so "uploaded by me" proved nothing and any visitor could attach another visitor's pending upload to a record, or read and delete it. An anonymous `POST /files` now returns `handle` (`<fileRefId>.<claim>`, claim is 32 random bytes in base64url) next to `id`; only the sha256 of the claim is stored in the new nullable `file_refs.claim_hash` column. File and image fields accept a UUID or a handle, the executor resolves handles on create and update with a constant-time claim check (also for system users) and persists only the bare UUID. The save pipeline now rejects with `invalid_element` every pending file ref that the writer neither uploaded as a non-anonymous user nor proved by claim. Anonymous `GET /files/:id`, the meta routes and `DELETE` answer 404 before any app access guard runs. `SaveContext` gains the optional `claimedFileRefIds`; the renderer upload widget lifts the handle instead of the id when the server returns one.
  migration: |
    Clients that upload anonymously must submit `handle` from the POST response (not `id`) in the file or image field; a `writeAs` that passes a bare id of an anonymous upload now fails with `invalid_element`. Anonymous uploads from before the upgrade have no claim, can no longer be bound and are removed by the existing sweep of unbound uploads. Anonymous GET, meta and DELETE of files are blocked. Apply the generated migration that adds `file_refs.claim_hash`.
  -->
- d3e8558: Content editors share one edit/preview workbench and a preview registry. The renderer ships the shell (`EditorWorkbench`, `EditorFrame`, `EditorFooter`, rails) and a `contentPreviews` registry keyed by `pdf | mail | web | text`; managed pages, text blocks and collection entries open in it, with a Desktop/Mobil preview for pages.
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: editor workbench shell and a contentPreviews registry for editor previews
  detail: `@cosmicdrift/kumiko-renderer/web` exports `EditorWorkbench`, `EditorFrame`, `EditorInfoBar`, `EditorBody`, `EditorHeader`, `EditorFooter`, `EditorModeSwitch`, `EditorLocaleSwitch` and the rail parts `RailSection`, `RailField`, `RailRow`, `RailHint`; the shell moved out of document-designer. `ClientFeatureDefinition.contentPreviews` registers a `PreviewRenderer` per preview target (`pdf`, `mail`, `web`, `text`), merged last-wins in createKumikoApp with a warning on a collision. `PreviewPane` mounts the renderer for a target; a target without one previews as text (`TextPreviewRenderer`). `HtmlMailFrame`, `useDebouncedValue` and `dispatcherErrorTextWithFieldIssues` are exported. New locale keys `kumiko.editor.*` are in all locale packages.
  -->
  
  <!-- kumiko-changes
  feature: managed-pages
  type: improvement
  title: page mask on the editor workbench with a live preview of the unsaved body
  detail: `managedPagesClient()` registers the page mask and the shared `web` preview renderer from template-resolver (Desktop and 375 px Mobil), so the page preview works without `textBlocksClient`; the preview query lives in template-resolver. The `page-edit` screen is now a custom screen under the same id: settings in the right rail, body editor with the lossy-Markdown warning, one submit for both (create via `managed-pages:write:page:create`, update with only the changed fields). The page list has `createScreen: "page-edit"`. The extension section `managed-pages:page-body` and `PAGE_BODY_EXTENSION_NAME` are removed; an app that replaced `page-edit` with its own screen is not affected. New keys `managed-pages:editor.*` in all locale packages.
  -->
  
  <!-- kumiko-changes
  feature: template-resolver
  type: improvement
  title: text-block and collection-entry masks on the editor workbench, the preview toggle under the field is gone
  detail: The text-block editor and the collection-entry create form open on `EditorWorkbench` with an edit and a preview mode and the placeholder example values in the right rail. `previewTargetOfKind` and `previewTargetOfCollectionKind` map a template kind to its preview target: text-block previews as `web`, snippet and ai-prompt as `text`. New query `template-resolver:query:body-preview` (roles that may write a body: SystemAdmin, the `tenantEditable` roles and TenantAdmin) renders an unsaved body (`body`, optional `bodyFormat` markdown or document) to the HTML the public page serves, without saving; a document body the write rules reject answers with the field errors of a save. `WebPreviewRenderer` is exported from `template-resolver/web` and registered as `contentPreviews.web`; `contentPreviews.text` shows document-format entries with the example values filled in client-side (escaped, in the sandboxed mail frame, no server call), other formats stay plain text. Legal text previews work in apps that mount legal-pages without managed-pages. A text without placeholders shows no example-values section. `ContentField` and its inline Vorschau toggle are removed. New keys `template-resolver.editor.{infoEdit,infoPreview,localeLabel,rail*}` in all locale packages.
  -->
  
  <!-- kumiko-changes
  feature: document-designer
  type: improvement
  title: mail and PDF previews register in the preview registry
  detail: `documentDesignerClient()` registers `contentPreviews.mail` and `contentPreviews.pdf`; the mail, PDF and layout editors keep their look and mount their preview through `PreviewPane`. Their shell parts are adapters over the renderer's editor shell. Apps that mount the editors through `documentDesignerClient()` need no change; tests that render the editors without `createKumikoApp` wrap them in `ContentPreviewsProvider` with `documentDesignerClient().contentPreviews`.
  -->
- 92fe274: Work-queue lists and briefing dashboards: named filters as a counted select with their own sort and empty state, button and badge columns in lists, and a 12-column dashboard grid.
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: work-queue lists and briefing dashboards
  detail: projectionList and entityList take `namedFilterFacet: { display: "select" | "chips", showCounts?, label? }`; `select` shows one single-choice dropdown and `showCounts` asks the list query once per filter for its hit count (`totalCount`). `NamedListFilterRef` gets `sort: { field, dir }` (applies while the URL carries no sort of its own, wins over `defaultSort`) and `emptyState: { title, description? }` (shown instead of the generic text when that filter yields no rows and no search is set, with a reset button). `ListColumnSpec.display` gains "button" (a column with a screen link draws a small outline button, dashboard list panels only) and "badge" now also works in the RenderList tables of entityList and projectionList, not only on dashboards; a row button in those tables stays a rowAction with `display: "button"`. The named-filter counts send the list's own payload for each filter (same filters, search, static params; no sort or paging), and defaultFilters stay off while a named filter is active. `DashboardPanelSpan` gains "third" and "two-thirds" on a 12-column grid, `DashboardListPanel.showHeader: false` drops the column header row and stacks the cells of each row below the sm breakpoint (with the header, the table keeps its normal layout), text paragraphs take `emphasis: "lead"`, and `RenderEditAction`s with `display: "link"` render as link buttons. The "Why?" of a hint column or a step opens as an inverted reason box behind an info icon (`ReasonBox`), and the sticky row-actions cell of a toned row mixes the tint into its opaque surface instead of cutting it off. New boot rules `list/named-filter-facet-without-filters`, `list/named-filter-empty-state-title-empty`, `list/button-column-without-link`, `list/button-column-in-list-table` (display "button" on a column outside dashboard list panels), `list/named-filter-sort-not-listed` and `list/named-filter-sort-not-sortable` (an entityList filter sort now reports under these instead of the defaultSort rules); `dashboard/panel-span-invalid` now lists the four spans, `named-filter/projection-query-accepts-sort` rejects a projectionList filter sort when the query schema has no `sort` and `sortDirection`, and `named-filter/projection-query-accepts-count` rejects `showCounts` when the query schema takes no `limit` and `totalCount`.
  -->
- 49c6fc0: Board gaps round 10: select facets as compact pills below sm.
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: board gaps round 10, narrowFacets pills below sm
  detail: `narrowFacets: "pills"` on `EntityListScreenDefinition` and `ProjectionListScreenDefinition`: below sm the select facets (including the namedFilter facet) render as rounded pill triggers with a stronger border; from sm up and without the option nothing changes. Boot rule `list/narrow-facets-invalid` for any other value. The record-detail-layout recipe's orders list uses it.
  -->
- e1893c9: Board gaps round 4: phone variants for dashboards, lists and record details, plus plain hint sentences and an always collapsed hint reason.
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: phone variants for dashboards, lists and record details
  detail: Every dashboard panel takes `hideOnNarrow: true` and is left out below sm (640 px). `DashboardListPanel.narrow: { limit?, layout? }` shows only the first `limit` rows below sm, with subtitle and footer counting them ("3 of 11", "8 more"); `layout: "cards"` draws one card per row (tone stripe, badge column and `hint.detailField` on top, the bold hint sentence, other columns, button columns bottom right) and `layout: "line"` collapses the panel to one link "<label> · <first text> · <n> more" (i18n `kumiko.dashboard.list.line-more`) to `footerLink`. A text panel's query may answer `{ blocks, narrowBlocks? }` and the panel takes a static `narrowBlocks`; below sm they replace `blocks`. `DashboardStatGroupPanel.columns: 2 | 3 | 4` sets the column count of a `layout: "cards"` group from md up (one column below sm). `ListColumnHint.plainSentence: true` draws the hint sentence in the normal text color (bold) and leaves the tone to stripe, badge and detail. `showOnNarrowOnly: true` on a list column shows it on the cards only (it follows the md card switch, not sm). projectionDetail takes `summary.narrowField` (a shorter sentence below sm), `steps.narrowLimit` (the first n steps below sm and a "{count} more steps" toggle, i18n `kumiko.detail.steps.more.one`, `kumiko.detail.steps.more.other` and `kumiko.detail.steps.less`) and `progress.hideOnNarrow`; a chain placed `beside-steps` shows "Step k of n" (`kumiko.detail.progress.step-of`) under its title. `RecordSummaryProps.narrowText`, `RecordStepsProps.narrowLimit`, `moreLabel` and `lessLabel` carry these into custom primitives. Visible change: a hint's `reasonField` now stays behind its info toggle in the table, in the cards and in the row-open first cell (before, that cell showed the reason open); the first cell of a clickable row opens the row from the sentence only. Step and banner actions already honor `display: "link"` and `style`. New boot rules `dashboard/list-narrow-invalid`, `dashboard/list-narrow-line-without-footer-link`, `dashboard/stat-group-columns-invalid`, `dashboard/stat-group-child-hide-on-narrow`, `dashboard/text-narrow-blocks-without-blocks`, `list/narrow-only-conflict`, `projection-detail/steps-narrow-limit-invalid`; `query/output-field-missing` also checks `summary.narrowField`. The detail head now has a title block under the breadcrumb (title, status chip, grey subtitle), steps show a count and a small main action on the title row with further actions below the detail, banners get a tone icon and a small action, and card buttons are small and left-aligned. The shell header then shows the parent crumb instead of the record title (`PageHeaderProps.bodyTitle`), so the document keeps one h1. `table.summaryRow` items may omit `label` and show the value alone. `DashboardCustomPanel.span` sets the grid width like the other panels. Dashboard "As of" and relative times follow the server clock (every query answer carries the app clock `ctx.clock` as an ISO instant with whole milliseconds in the header `X-Kumiko-Now`, set before the body is read on every dispatcher route, so a fixed test or screenshot clock shows; the renderer falls back to the `Date` header, then to the device clock). A focused screen keeps the app's `headerActions` (assistant button) in the shell header; sidebar trigger and notification bell still leave. Step and banner actions take `hideIcon: true` (icon stays registered for the `screen/action-icon` rule, only not drawn). `DashboardStatPanel.labelField` and `MetricSpec.labelField` read the label from the query field (the static `label` stays the fallback); `query/output-field-missing` checks both.
  -->
- 1911d8d: Board gaps round 5: remaining differences between the boards and the apps, desktop and phone.
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: board gaps round 5, phone and desktop details
  detail: Dashboard "As of" is now the server date and hidden below sm (i18n `kumiko.dashboard.updated-at` is removed). A titled `stat-group` strip draws one box per stat from sm up; below sm one line "<title> · <n> <narrowLabel ?? label>" with the new `DashboardStatPanel.narrowLabel` (stats inside a group only) and `DashboardStatGroupPanel.icon`. Stat value and sub line share one baseline; metrics with `navigate` get a small arrow; `MetricSpec.hideOnNarrow`. Every panel takes `narrowOrder` (integer of at least 0, stable sort below sm). `DashboardListPanel.showTotal` is `true | { text?, narrowText? }` (`{shown}`, `{total}`); `footerLink.moreText` and `narrowMoreText` (`{count}`); `narrow: { layout: "line", field? }`; `rowLink: { screen, paramField?, icon?: "arrow" | "chevron" }` makes table rows links with a small icon at the right edge (cards get none; i18n `kumiko.dashboard.list.open-row`). `showOnNarrowOnly` is now allowed in dashboard lists; `ListColumnHint.narrowDetailField` replaces the detail on cards. Dashboard list cards below sm: badge plus one-line detail, bold sentence, `showOnNarrowOnly` columns left and a small button right, no info toggle. Entity and projection list cards: description, column picker and export are hidden below sm, a hint reason has no toggle on cards, each text column sits on its own line, row actions are small outlined buttons bottom left (also `display: "link"`). Visible change: the reason of a hint is no longer reachable on cards. `table.summaryRow` items take `column` and draw as a table row with the values under their columns. Shell below sm: app `headerActions` wrapped in `HeaderActionPinned` (new, from renderer/web) stay next to the bell; the other actions fold into the "…" menu. The record file shows "<parent> › <short title> + status chip" in the top bar from md (`header.shortTitle`, a query field, falls back to the record title); below sm the focus top bar reads "‹ <parent>" (the parent list title replaces the record title as the back label) and the breadcrumb line is gone. `header.narrowSubtitle` (query field) replaces the subtitle below sm. `RecordGuidanceAction.narrowLabel` (button text below sm), banners draw on one line (title, text, button right; title and button only below sm), `RecordStep.narrowDetail`, step subtitle hidden below sm, the main step action honors `display: "link"` and `hideIcon`, further actions sit as text links on the title row (hidden below sm). StepBar stage list gets a chain look (vertical connector, filled check when done, ring with dot for the current step in the warn tone, empty ring when open, no numbers). New boot rules `dashboard/list-narrow-field-unknown`, `dashboard/narrow-order-invalid`, `dashboard/stat-narrow-label-outside-group`, `dashboard/stat-group-icon-without-titled-strip`, `dashboard/list-row-link-invalid`, `list/narrow-detail-field-without-detail-field`; the rule that rejected `showOnNarrowOnly` in dashboards is gone. Visible change: banner icons are now "info" for every tone. Breaking: `StatStripCell.compact` is removed (public export of renderer/web). `StatCard` shows the arrow for every `link`, dashboard stats included. The `moreActions` of a step are not reachable below sm.
  -->
- 48cfcd4: Board gaps round 6: dashboard heads, strips and rows, list headers, filters and pagination, record file details.
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: board gaps round 6, dashboard rows, list headers, filters and pagination
  detail: Dashboard panel heads put title and description on one line from sm. A titled stat strip bundles its boxes on the left (12px gap) with the link at the right; below sm the numbers are bold in text color. Dashboard list rows from sm: a leading badge column sits inline before the title, the meta line below, 12px row padding. New list options: `rowLink: { screenField, paramsField?, icon? }` (target screen from a query field; `screen` and `screenField` exclude each other, so `DashboardListRowLink.screen` is now optional when read; no app in the workspace reads it), `DashboardListPanel.icon` (extension component for the phone line), `narrow.moreText` (`{count}`), `narrow.titleField` (card title below sm), `rowToneMarker: "bar" | "dot"`, `narrow.field` may be any query output field (not only a column) and `footerLink.narrowOnly` (no footer link from sm, but the target of the phone line). New boot rules for these fields (`footerLink.narrowOnly` needs `narrow.layout: "line"`; a query without `outputSchema` falls back to the panel columns for `narrow.*`, `rowLink.screenField` and `paramsField`; `dashboard/list-narrow-field-unknown` now checks the query output; `query/output-field-missing` covers `rowLink.screenField`, `paramsField`, `narrow.titleField`). The dashboard header date follows the app clock of the server answer. Tables: column headers in small caps from sm; a `linkScreenField` or `display: "button"` action column is right-aligned with a screen-reader-only header from sm; a `linkScreenField` column stays a text link in the table, on cards it draws as a small outline button. Select filters read "<label>: All" when empty (i18n `kumiko.list.filter.all`); below sm (not below md) select-only filters are wrapping chips under the search and the filter icon button is dropped; the card sort line below sm reads "Sorted by <option> ↓ · <n> <noun>" (i18n `kumiko.list.sort.summary`, the count in the locale's number format). Pagination from sm: "1–10 of 26 · 10 per page" left, "‹ 1 2 3 ›" with the current page marked right (i18n `kumiko.pager.goToPage`; the unused key `kumiko.pager.pageOf` is removed from the catalogs, the arrows are 28px from sm); below sm "1–10 of 26" with arrows. Record file: `hideIcon` holds for the narrow label variant of step and banner actions, the step (i) icons are hidden below sm, a step action with `display: "link"` draws as a text link (it was overridden by `style`). Serif body text (dashboard lead paragraph, record summary) is 16px below sm.
  -->
- cc4c9a5: Board gaps round 7: reason box, stat-group head and narrow tone, list toolbar options, compact steps below sm.
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: board gaps round 7, reason box, toolbar options, compact steps
  detail: Hint reason box: `ListColumnHint.reasonOpenField` (boolean row field) opens the `reasonField` text from sm as a dark box under the row across the full row width (the (i) stays and closes it; cards below sm keep the toggle), `ListColumnHint.reasonTitleField` adds a bold lead-in; `RecordStep.whyOpen` and `RecordStep.whyTitle` do the same under a step. The box uses the sidebar theme tokens, 12.5px text, an arrow at the top left; the opened toggle uses the same look. Boot rule `list/reason-option-without-reason-field`; the new fields are checked by `query/output-field-missing`. Stat-group: cards layout puts title and description on one line from sm; `narrow: { tone }` tints the one-line phone strip of a titled strip (boot rules `dashboard/stat-group-narrow-without-titled-strip` and `dashboard/stat-group-narrow-tone-invalid`); numbers in every narrow line are plain, not bold. `rowToneMarker: "dot"` centers the dot on the first text line. Badge columns take `badgeDot: false` for a pill without dot. Lists: `RowActionMode` "menu" puts all row actions in the kebab (cards below sm draw no kebab), `EntityListScreenDefinition.createPlacement: "toolbar"` moves the create button to the end of the filter row from sm (boot rule `entity-list/create-placement-without-create`), `EntityListScreenDefinition.toolbarSort: true` adds a "Sorted by" select to the filter row from sm (boot rule `entity-list/toolbar-sort-without-sort-options`), `itemNounKey` on `ProjectionListScreenDefinition` and `EntityListScreenDefinition` sets the noun of the card sort line. The card sort line below sm has no trailing chevron, and `summaryRow` is rendered only from sm. Record steps: the count in the steps header shows only below sm; below sm steps are compact rows with a 3px tone stripe, 14px title, 12px detail, a small outline action button and 10px gaps, the "more steps" line has a border-colored stripe. Every list row with a `reasonField` now owns its reason state: the opened toggle stands as a full-width row under the row (one look, replaces the in-cell box), with no divider line between row and box. The box is open by default only in the table view (entity/projection lists from `md`, dashboard lists from `sm`); cards keep the plain toggle. New public props: `StatusBadge.dot` (false leaves the dot out), `DataTableProps.toolbarSort`, `RenderListProps.toolbarSort`. Stat-group cards use the shared panel head (`PanelShell`) so title and description sit on one line from sm; frame and spacing follow the other panels. Between sm and md the sort select of the toolbar replaces the card sort bar when `toolbarSort` is set; the create button of `createPlacement: "toolbar"` starts at md (the compact header below md keeps its "+"). In "menu" mode a phone card without a row target keeps its kebab. Serif body text (dashboard lead paragraph, record summary) is 15.5px/1.5 below sm (was 16px).
  -->
- faecf4c: Board gaps round 8: list card frame, toolbar actions placement, toolbar sort for projection lists, row opener in the kebab.
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: board gaps round 8, list card frame, toolbar actions placement, opener in the kebab
  detail: `ListTableOptions.frame: "card"` (entityList, projectionList and relatedList `table` block): from sm the table, summary row and pager sit in one bordered, rounded card with the pager at the card's end (toolbar and description stay above it); below sm the cards of the card layout are bordered, rounded cards with a gap and the tone stripe inside the card. Default unchanged (table frameless over the page width, pager at the page end); boot rule `list-table/frame-invalid`. `toolbarActionsPlacement: "toolbar"` on `EntityListScreenDefinition` and `ProjectionListScreenDefinition`: from md the `toolbarActions` end the filter row after the "Sorted by" select and the create button (primary actions with a plus icon) instead of standing in the page header; below md they stay in the header; boot rule `list/toolbar-actions-placement-without-actions`. `ProjectionListScreenDefinition.toolbarSort: true` now exists like on entity lists (boot rule `entity-list/toolbar-sort-without-sort-options` covers both). `rowActionMode: "menu"` keeps the row opener (`rowClick: true`) as an entry in the kebab, so every row has a kebab even when the opener is the only action; "adaptive" and "inline" are unchanged. New density level `relaxed` (`table.density.default`, view menu entry "Weit"/"Relaxed"): body cells get `py-3` from sm, the header row is unchanged. The record-detail-layout recipe's orders list uses `frame: "card"`.
  -->
- 9e871cc: Board gaps round 9: right-aligned money in projection lists, per-column empty placeholder, toolbar action icon in related lists, dimmed neutral to-do sentence.
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: board gaps round 9, projection money alignment, emptyPlaceholder, toolbar icon, dimmed to-do sentence
  detail: projectionList and relatedList columns with `valueType: "money"` or `"number"` now synthesize a real number/money field, so header and cells are right-aligned like in an entityList (before, every projection column was typed as text and stayed left). `ListColumnSpec.emptyPlaceholder: false` leaves an empty cell blank instead of drawing the em dash (boot rule `list/hint-column-empty-placeholder` rejects it together with `hint`, which owns its own empty look). `ToolbarAction.icon` (an `IconKey`) is now honored by every toolbar action builder, so a relatedList tab toolbar draws the declared icon like the main list; without it the id-derived default (create, delete, ...) still applies. A hint column whose `toneField` row value is `neutral` draws the sentence muted and not bold, like `emptyLabel`, in the table, on the phone card (no tone stripe) and in dashboard list cards; `plainSentence: true` opts out.
  -->
- e979518: Board gaps: toned rows as a left stripe, list sort options and a summary row, richer dashboard list and stat-group panels, stat tone stripes with sub lines, self-sizing hint columns, card buttons, detail progress beside the steps, and `setupTestStack({ now })`.
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: board gaps in lists, dashboards and record details
  detail: A toned row (`rowTone`, `rowToneField`) now draws a 3px stripe on the left instead of filling the row. `sortOptions: [{ field, dir, label }]` on projectionList and entityList adds a "Sorted by" select to the toolbar (and the card layout, replacing the per-column entries; i18n key `kumiko.list.sort.prefix`). `table.summaryRow: { query }` (projectionList and entityList) shows a line of "label value" pairs from that query under the rows; the query gets the list's filters and search. A hint column's `width` and `minWidth` apply without `table.resizing`. Below 768 px a rowAction with `display: "button"` renders as an outline button at the bottom right of the card. `DashboardListPanel` gets `subtitle`, `showTotal` ("n of m" from the query's `total`) and `footerLink: { label, screen, namedFilter?, params? }`; `DashboardStatGroupPanel` gets `layout: "cards" | "strip"` (a labelless group with `layout: "cards"` renders the cards grid without a heading) and `link: { label, screen }`. Visible changes: a dashboard StatCard with a `tone` colours its value and draws the same left stripe (warn uses the status-warn colour), a toned table row draws its stripe as an inset shadow that also holds on a pinned first column, and the detail progress cards and banner share the summary's px-6 inset. The summary row sits in the same tfoot as the totals. A card with a tone stripe gives up 3px of left padding. Also, `setupTestStack` returns the manual clock as `stack.clock`, and an invalid `now` string fails with a clear message. `metricsPlacement.narrow` moves only the metric tiles, in both the page header and the head card. A dashboard stat tile with a `tone` draws the same left stripe, and `MetricSpec.subField` shows a second line under a metric value. A dashboard stat's `navigate` may target a custom screen (no `namedFilter`). projectionDetail takes `metricsPlacement: { narrow: "after-guidance" }` (below md the metrics follow the summary and steps) and `progress.placement: "beside-steps"` (the chains become a stacked stage list in a 4/12 column next to the steps from lg); `StepBar` gets `orientation: "stacked"`. `setupTestStack({ now })` starts the stack with a manual clock at that instant (string or Temporal.Instant); `extraContext.clock` still wins. New boot rules `list/sort-options-invalid`, `list/sort-options-default-not-listed`, `list/sort-option-not-sortable`, `list/summary-row-shape`, `list/summary-row-query-unknown`, `list/summary-row-query-accepts-list-keys`, `dashboard/panel-link-target`, `dashboard/stat-navigate-custom-with-filter`, `list/summary-row-on-related-list`, `list/summary-row-with-totals` (a table keeps summaryRow or totals, not both), `projection-detail/progress-beside-steps-without-steps`; `list-table/column-width-without-resizing` no longer applies to hint columns; `query/output-field-missing` also checks `MetricSpec.subField`.
  -->
- f47a9aa: Lists and record screens get guidance building blocks: row tint, a "to do" hint column, and breadcrumb, summary, banner and steps blocks on projectionDetail. The dashboard list panel, text panel and stat tile get matching options.
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: row tone, hint column and record guidance blocks
  detail: entityList and projectionList take `rowToneField` (row tint from a tone field). A column takes `hint: { detailField?, toneField?, reasonField?, emptyLabel? }` for a sentence cell with detail line, tone and a "Why?" toggle (shown open when the cell sits inside a row-open button), plus `linkParamsField` next to `linkScreenField`. projectionDetail takes `breadcrumb`, `summary`, `banner` and `steps`, each reading a field of the query row; `banner.actions` and `steps.actions` are evaluated against the notice or step like list rows. Dashboard list panels accept `rowToneField`, `hint`, `linkScreenField` and `linkParamsField`, text panels accept a `query` (static `blocks` stay as fallback), and `navigate.params` on stat panels. New optional web primitives `RecordBreadcrumb`, `RecordSummary`, `RecordSteps` (fallbacks from the core primitives), new i18n keys `kumiko.list.hint.empty|reason` and `kumiko.detail.steps.title|empty|reason`, `kumiko.detail.breadcrumb` (en, de, es, fr, it), new boot rules `list/hint-column-renderer`, `list/hint-column-display`, `list/hint-column-link`, `list/link-params-without-screen-field`, `list/guidance-field-empty`, `projection-detail/guidance-field-empty`, `projection-detail/guidance-action-show-on-tabs`, `dashboard/stat-navigate-params-invalid`.
  -->
- b766f7b: projectionDetail screens take a `progress` block that shows the process chains a record is part of.
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: Record progress block for projection detail screens
  detail: projectionDetail takes `progress: { field }`; the query returns `RecordProgress[]` (`title`, `steps` with `id`, `label`, `done`, optional `detail`, and `currentIndex`) in that field. Each chain renders as a step bar between the banner and the steps panel, with done steps marked and the current step as "up next". An empty array hides the block, and boot validation rejects an empty field name (`projection-detail/guidance-field-empty`).
  -->
- 9d88ba0: The unused `cardRenderer` field is removed from list screens.
  
  <!-- kumiko-changes
  feature: renderer
  type: breaking
  title: cardRenderer removed from entityList and projectionList
  detail: `cardRenderer` was declared and passed through but never rendered; the narrow layout always drew the default card from the column roles. The field is gone from `EntityListScreenDefinition` and `ProjectionListScreenDefinition`.
  migration: Remove the field; cards follow the column roles `highlighted`, `hideOnNarrow` and `hint`.
  -->
- 15412c7: DashboardTextPanel: blocks optional, text and items accept i18n objects
  
  <!-- kumiko-changes
  feature: renderer
  type: breaking
  title: DashboardTextPanel: blocks optional, text and items accept i18n objects
  migration: |
    Consumers that read panel.blocks or block.text as plain strings: use blocks ?? [] and check typeof text === 'string' (DashboardText is string | i18n object).
  -->
- 61b460a: Personal IMAP mailboxes only connect the caller's own address, locked named-filter chips are hidden, orphaned notification templates are removed at seed time, and a single imported mail can be forgotten.
  
  <!-- kumiko-changes
  feature: inbound-provider-imap
  type: breaking
  title: A personal password mailbox only connects the caller's own account address
  detail: `connect-my-mailbox` reads the email of the session user server-side and compares it case-insensitively with the submitted address before any login attempt. A different address is refused with `personal_address_not_own` (i18n `inboundMail.accounts.errors.personalAddressNotOwn`); nothing is created and the mail server is not contacted. The OAuth path needs no extra rule, its callback already binds the mailbox to the provider-authenticated account. The IMAP feature now reads the user through the user feature, which a stack must mount.
  migration: |
    Members who connected a personal mailbox with an address other than their account email must have an admin connect it as a shared mailbox instead. Stacks that mount `inbound-provider-imap` need the user feature.
  -->
  
  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: Named-filter chips and dashboard tiles hide filters the session roles may not use
  detail: `NamedListFilterRef` gains the optional `roles`, set only by the framework from the access rule of the entity's named filter when the client schema is built (open and signed-in-only filters carry none). The list chip row skips chips whose roles do not overlap the session roles, and a dashboard stat tile whose `navigate.namedFilter` targets such a filter is not rendered and sends no count query. Refs of projection-list screens carry no roles because their entity is unknown to the schema build.
  -->
  
  <!-- kumiko-changes
  feature: template-resolver
  type: fix
  title: Seeding removes system templates of notifications that no longer exist
  detail: `seedNotificationTemplates` deletes, through the event-based delete write, the system mail templates `<feature>:notify:<name>` whose feature is mounted but whose notification is gone, and those stored under a `renamedFrom` name. Tenant overrides of such slugs are kept and reported once per slug with a warning (slug and count only). Templates of features that are not mounted stay untouched.
  -->
  
  <!-- kumiko-changes
  feature: template-resolver
  type: improvement
  title: A template test mail is logged as a delivery attempt
  detail: `send-test` now writes one delivery attempt per test mail (notification type `template-resolver:test-mail`, channel `email`, the caller as recipient, status and error code of the send, address masked like every attempt), also when the send fails, so test mails show up in the delivery log. The attempt is written on the outside-transaction connection through the delivery attempt log, which the delivery feature now exports as `logAttempt`.
  -->
  
  <!-- kumiko-changes
  feature: inbound-mail-foundation
  type: improvement
  title: forget-message permanently removes one imported mail
  detail: The new write `forget-message` archives the stream of one mail, deletes its read row, the stored original and the attachment files, and keeps the seen anchor so the intake does not import the mail again. The owner of a personal mailbox or, for a shared one, an admin may call it (agent risk high); a mail of another tenant or of someone else's personal mailbox is reported as not found. The retention sweep shares the purge logic.
  -->
  
  <!-- kumiko-changes
  feature: auth-email-password
  type: fix
  title: Logout navigates once and no longer races a login redirect
  detail: In the browser `logout()` leaves the session state untouched and either assigns `postLogoutUrl` or reloads the page. Before, the reload path first flipped the state to unauthenticated, which let an `AuthGate` with `loginUrl` start its own redirect against the reload (aborted navigation, flaky e2e). Without `window` (native, SSR) the state is still set to unauthenticated.
  -->
- b8599af: Screens can report the record they show through a neutral screen focus, and the sidebar's expanded state is changed only by the user.
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: screen focus seam and user-owned sidebar state
  detail: `ScreenFocusProvider` (mounted by `DefaultAppShell` and `WorkspaceShell`), `useSetScreenFocus(focus)` and `useScreenFocus()` let a screen report `{ entityName, recordId, label, facts? }`, compared by value and cleared on unmount; the PDF template editor reports its template. `useShellFocusMode()` no longer collapses or restores the sidebar. The sidebar's open state is kept in localStorage (`kumiko.sidebar.open`) and changes only through the user's own clicks; a collapsed sidebar on a focus screen still shows the focus rail.
  -->

### Patch Changes

- 896dc21: The date picker follows the app locale and its navigation no longer overlaps the year select; buttons, tabs and menu items show the hand cursor.
  
  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: calendar uses the app locale and a non-overlapping header, interactive controls get a pointer cursor
  detail: `CalendarDayPicker` takes month and weekday names and the week start (de starts on Monday) from the renderer locale (de, en, es, fr, it; other languages fall back to en-US). Prev/next buttons sit beside the dropdowns via `navLayout="around"` instead of absolute positioning, and the chevrons use `fill-current` with token colors. A base rule in `styles.css` sets `cursor: pointer` on enabled `button`, `[role=button]`, `[role=tab]` and `[role=menuitem]`, because Tailwind v4 preflight resets it to default.
  -->
- 9d88ba0: Narrow list cards show the "to do" hint sentence above the title.
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: List cards lead with the hint sentence
  detail: `cardColumnRoles` returns a new role `lead`: the first text column with a `hint` that is neither title, status nor `hideOnNarrow`. It no longer counts as a meta column. Below 768 px the card shows the lead above the heading with the table's hint cell (sentence, detail line, "Why?"), only when the value is not empty; `rowToneField` still tints the card. The card order is now lead, title with status, up to three values, then the row action. Recipe: `samples/recipes/record-detail-layout`.
  -->
- 564fb1f: Cards keep their cell links tappable and focused screens show the shell's topbar actions on phones.
  
  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: Cards keep their cell links tappable and focused screens show the shell's topbar actions on phones
  detail: A cell link on a card with a row opener sat inside the opener button and was rendered as plain text. The MobileTopBar of a focused screen only received the overflow menu, so the shell's topbarActions were missing on phones.
  -->
- 896dc21: Create forms no longer block a required field that has an entity default.
  
  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: Required fields with an entity default no longer block create forms
  detail: The field-derived required check added for `RenderEdit` flagged an empty required field in create mode even when the entity declares a `default`, which the server applies on insert. Create mode now skips the presence check for such fields; update mode is unchanged.
  -->
- 896dc21: The documents list and the documents tab offer a View action for PDFs that opens the PDF viewer in a drawer.
  
  <!-- kumiko-changes
  feature: documents
  type: improvement
  title: documents list and tab show a View action for PDFs
  detail: The file renderer takes `viewInDrawer: true`; list cells then show a View button for PDFs (MIME from the batched `useFileMeta`, one `/api/files/meta` request per page) that opens `PdfPreview` in a drawer. `documents:screen:list` and the documents tab set it. New export `FileViewAction` for custom columns, new i18n key `kumiko.field.file-list.view` (en, de, es, fr, it).
  -->
- 896dc21: `useFileMeta`, the `FileMeta` type and `FileViewAction` are exported from `@cosmicdrift/kumiko-renderer/web`.
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: useFileMeta is public
  detail: `useFileMeta(fileId)` returns the file name and MIME type of a file. Lookups of all cells in one render are batched into one `GET /api/files/meta` request and cached for the session, so apps can decide per row (for example "is PDF") without their own per-row request. New exports: `useFileMeta`, type `FileMeta`, and `FileViewAction` (a "view" button that opens a PDF in a drawer).
  -->
- 3f340ae: List rows can get computed fields from an app query, and metric tiles can take their tone from a record field.
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: rowDecoration on entityList and projectionList, MetricSpec.toneField
  detail: entityList and projectionList take `rowDecoration: { query, params? }`. After every page answer the list calls `query` once with `{ ...params, ids }` (`ids` are the loaded row ids in row order; with infinite pagination all accumulated rows, in grouped mode the rows of the open groups) and merges the answer `{ rows: [{ id, ...fields }] }` into the rows; decoration fields win over same-named row fields, malformed entries and foreign ids are ignored. The list never waits for the decoration and shows plain rows while it loads or fails. `rowToneField`, column `hint`, `linkScreenField`/`linkParamsField`, rowAction `visible`/`params`/`payload` and entityList columns (plain text, label from `label` or the field label key) can read decoration fields. `MetricSpec.toneField` names a record field holding a SelectOptionTone that overrides `tone` (also at value 0; empty or unknown values fall back to `tone`). New boot rules `list/row-decoration-query-empty` and `list/row-decoration-ids-missing`; the decoration query must be registered (`query/not-registered`), its outputSchema fields count as known row fields, and `metrics.toneField` is checked like `summary.toneField`.
  -->
- b8599af: The sidebar navigation keeps the containers a user collapsed when the sidebar remounts or the screen changes; navigating into a collapsed container opens only that container.
  
  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: sidebar nav no longer re-expands collapsed containers on screen change
  detail: The collapsed set of `NavTree` was component state that reset whenever the shell remounted the sidebar (focus mode, mobile sheet). It is now kept in sessionStorage (`kumiko.nav.collapsed`, access wrapped in try/catch). Navigating to a screen opens the containers on its path and no other collapsed container; the search filter still opens everything temporarily and restores the stored state when cleared.
  -->
- 9d88ba0: The `pwa` option takes a `basePath`, so an app mounted below the origin root can be installed.
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: pwa option: basePath for apps served under a path prefix
  detail: `PwaOptions` gets `basePath` (default `/`, must start and end with `/`, same-origin, no empty, `.` or `..` segment, no `?` or `#`, otherwise the boot fails). The manifest is answered at `${basePath}manifest.webmanifest` and the worker at `${basePath}sw.js` (a worker only controls its own directory), `start_url`, `scope` and `id` are the base path, the shell precache and the offline fallback use `${basePath}`, and the head tags point at the prefixed paths; `/assets/*` stays at the root and cache-first, and so do the API paths (`/api`, `/sse`, `/auth`), so the ingress must route those to the app too. Each base path gets its own cache name prefix, so apps on one origin do not delete each other's precache. The web client registers the worker with the directory of the URL in `<meta name="kumiko-pwa-sw">` as scope instead of a fixed `/`. With the default base path nothing changes. `PWA_MANIFEST_PATH` and `PWA_SERVICE_WORKER_PATH` are no longer exported. Recipe: `samples/recipes/pwa-shell`.
  -->
- 2ac9914: Web apps can be installed as a PWA and keep their shell offline through one `pwa` option on `runProdApp` and the dev server.
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: pwa option: web manifest, own service worker, one-time install hint
  detail: `runProdApp`, `runDevApp` and `createKumikoServer` take `pwa: { name, shortName, themeColor, backgroundColor, icons: [{ src, sizes, type?, purpose? }] }` (type `PwaOptions` from `@cosmicdrift/kumiko-server-runtime/pwa`); pass it to both servers. Icon `src` must be a same-origin path, otherwise the boot fails; in production `pwa` needs `staticDir`. The server answers `GET /manifest.webmanifest` (`application/manifest+json`) and a generated `GET /sw.js` (`no-cache`), both ahead of app routes and files, and adds manifest link, theme-color, Apple home-screen tags, apple-touch-icon and `<meta name="kumiko-pwa-sw">` to every HTML shell. The worker precaches `/`, manifest, icons and the build's bundles under a cache name derived from build id, bundles and options, serves `/assets/*` cache-first, other shell files network-first, navigations network-first with the cached shell only when offline, and never handles `/api/`, `/sse/`, `/auth/`, SSE, non-GET or cross-origin requests; activate drops older `kumiko-pwa-` caches. The web client registers the worker only when the meta is present and shows a dismissible one-time install hint (iOS: Share then Add to Home Screen; elsewhere the deferred `beforeinstallprompt`), never when running standalone. New i18n keys `kumiko.pwa.install-hint`, `kumiko.pwa.install-hint-ios`, `kumiko.pwa.install`, `kumiko.pwa.dismiss` in en, de, es, fr, it. Without `pwa` nothing changes and existing service workers stay registered. `/manifest.json` remains the build's asset map. Recipe: `samples/recipes/pwa-shell`.
  -->
- 896dc21: `RenderEdit` checks the screen's required fields on the client, with or without its own `schema`.
  
  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: RenderEdit validates required fields, with or without a custom schema
  detail: Required fields were only checked client-side when the form schema came from `buildFormSchema` (default entity screens). Every other `RenderEdit` treated the form as valid, and a caller `schema` replaced the field checks, so an empty required field was submitted and failed on the server without a field error. `RenderEdit` now always runs the field-derived required checks and merges their issues with those of a caller `schema`, for `controller.submit()` and `customSubmit`; hidden fields stay exempt. The `valid` flag of `onChange` includes the required fields as well, so forms such as actionForms that relied on the handler to reject an empty required field now block on the client. Select fields with an entity `default` are exempt when creating, because the server fills an empty select from the default.
  -->
- f5e673d: Renderer race and input-loss fixes: stale async answers no longer overwrite newer state, running uploads are no longer lost silently, and dashboard reference columns link to their target.
  
  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: stale async answers, silent input loss and missing dashboard links
  detail: Notification inbox `loadMore`, presence heartbeats and related-list tab counts drop answers that a newer request or refetch superseded, and tab badges no longer show the previous record's numbers. A running upload in a draft wizard now asks before leaving. The SSE stall watchdog only arms on `open`, so a cold-start handshake is no longer aborted. A drawer redirect onto the open record of its own projectionDetail no longer navigates. Embedded-list stored references are looked up in one chunk within the list limit. Dashboard list reference cells link to the target detail screen. `StatusBadgeTone` now aliases `StatusBadgeOptionTone`; `isSessionEndedUploadError` is removed in favor of `isSessionEndedCause`.
  -->
- 227c31e: `InfinityList` live refresh no longer lets a superseded run re-query or leak state across effect restarts.
  
  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: InfinityList live refresh state is local to its effect
  detail: The disposed, in-flight and trailing flags of the live first-page refresh belong to one effect run, so a payload change or unmount no longer lets the previous run schedule another query.
  -->
- bbf126a: A table's bulk selection is now dropped when a filter yields an empty list, and the selection limit counts only loaded rows.
  
  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: bulk selection no longer keeps hidden rows after an empty result
  detail: `useRowSelection` skipped pruning whenever the list was empty, so rows selected before a filter hit zero results reappeared selected once the filter was lifted, and hidden ids counted toward the 100-row limit. Pruning now only skips the empty gap right after a bulk run retained its failed rows, and `isFull` and the toggle limit count loaded rows only.
  -->
- 2fc6e19: Boot validation reports bootCheck crashes, unknown screen types and column widths more precisely, and `kumiko-schema validate --json` matches its exit code.
  
  <!-- kumiko-changes
  feature: framework
  type: fix
  title: boot validator and schema CLI report crashes, unknown screen types and drift correctly
  detail: A runtime crash (TypeError and the like) inside `r.bootCheck` now surfaces as itself instead of a `boot-check/failed` finding, and a nested `BootValidationError` keeps its own violations. An unknown screen `type` is reported as such before the nav check can mask it. entityList rowActions share the list-action target validation, so navigate resolution lives in one place. Column `width` and `minWidth` above `LIST_COLUMN_MAX_WIDTH_PX` (2000, now in kumiko-types and shared with the renderer clamp) are rejected at boot. SQL derived fields reject `bigInt` fields, which a number valueType would round above 2^53. `kumiko-schema validate --json` adds a top-level `ok` plus `schemaDrift`, `migrations` and `rowLevelSecurity` results next to `boot`, and flags `boot.importAborted` when a runtime crash stopped the schema.ts import after violations were collected (human output warns too). The definition collector treats a crash as a follow-up only when the same feature already has a violation. `findEntity` ignores Object.prototype member names. `toEntityWebhookPayload` throws on a contract without a verb and covers all three verbs. `WEBHOOK_ENTITY_VERBS` is exported. The personal-access-token scope check names the actual reason (no opt-in, unknown entity, internal event) in its error.
  -->
- 37e950e: Pre-push review fixes: stable editor handle reporting, backslash-aware guard prefilter, Dockerfile heredoc detection, IMAP host normalization.
  
  <!-- kumiko-changes
  feature: guards
  type: fix
  title: Backslash-aware escape prefilter, Dockerfile heredoc start, stable editor handle report, IMAP host key
  detail: The escaped-literal prefilter treats every backslash as a possible escape, so identity escapes and backslash-newline continuations no longer hide a literal from the RLS-setting, test-ES-fixture and test-ES-row-write guards. The Dockerfile heredoc start ignores `<<<` herestrings and `$((1 << x))` shifts, so later stages are still inspected. The template editor reports its handle once per editor instance again (the reporting callback is read through a ref), instead of re-reporting on every render. The IMAP connect-target rate limit strips a trailing dot from the host before keying its buckets. Several tests are sharpened (parallel ingest progress, batch hooks, consumer audit, pre-push lane order).
  -->
- f504e08: Review round 3 for readiness, helpdesk, tenant-lifecycle and config: a running probe run is no longer taken over while it is alive, probe failures keep their real cause, a stuck destroy hook is no longer hidden behind a pending one, helpdesk reply upload errors and user-data lookups are no longer truncated or remapped, and the config values read keeps the declared scope.
  
  <!-- kumiko-changes
  feature: readiness
  type: fix
  title: Readiness probes judge running runs by startedAt
  detail: readiness run-probes judges a running run by startedAt (pending by requestedAt) before abandoning it; an undecryptable starter address skips the mail probe instead of crashing the run; the storage probe no longer deletes after a failed write and a cleanup error cannot replace the original failure; RUN_OUTCOME replaces the literals and the abandoned empty-state variant comes first.
  -->
  
  <!-- kumiko-changes
  feature: tenant-lifecycle
  type: fix
  title: Destroy accumulator and subject-key erasure
  detail: The destroy accumulator reports a hook without progress as stuck even when another hook is pending; subject-key erasure no longer counts a destroying tenant as live, so two overlapping destructions with a shared member both erase the user key.
  -->
  
  <!-- kumiko-changes
  feature: helpdesk
  type: breaking
  title: Helpdesk reply error passthrough, paged user-data lookups
  detail: helpdesk reply returns the file takeover failure as is (file_rejected) instead of mapping everything to helpdesk_attachment_not_found, which is removed from HelpdeskErrors; user-data forget and export page through all requests and replies, the reply detail lists all replies; the exported SYSTEM_ADMIN_ROLE constant is removed and SystemAdmin checks use ROLES.SystemAdmin.
  migration: Replace imports of SYSTEM_ADMIN_ROLE by ROLES.SystemAdmin; clients matching the helpdesk reply error helpdesk_attachment_not_found match file_rejected instead.
  -->
  
  <!-- kumiko-changes
  feature: secrets
  type: breaking
  title: SystemAdmin checks use ROLES.SystemAdmin
  detail: The exported SYSTEM_ADMIN_ROLE constant of secrets is removed; SystemAdmin checks use ROLES.SystemAdmin.
  migration: Replace imports of SYSTEM_ADMIN_ROLE from secrets by ROLES.SystemAdmin.
  -->
  
  <!-- kumiko-changes
  feature: config
  type: fix
  title: Config values read keeps the declared scope
  detail: config values returns the declared scope on a widened system read.
  -->
- 525a3d3: Review round 3 for bundled-features leftovers: batched membership and presence lookups, safer presence expiry, tier preload ordering, visible membership projection drift, search docs restored after a failed stream-tenant move, a convergence guard in tenant destruction, and a capped document link list.
  
  <!-- kumiko-changes
  feature: auth-email-password
  type: fix
  title: Foreign-member check with one limited query
  detail: auth-email-password checks for foreign members with one limited query.
  -->
  
  <!-- kumiko-changes
  feature: presence
  type: fix
  title: Batched presence lookups, safe expiry
  detail: presence list resolves display names and parent visibility in batches (PresenceStore gains listMany) and drops expired fields only if unchanged since read (Lua compare-and-delete).
  -->
  
  <!-- kumiko-changes
  feature: tier-engine
  type: fix
  title: Tier preload keeps a newer cache entry
  detail: The tier-engine preload no longer overwrites a newer cache entry.
  -->
  
  <!-- kumiko-changes
  feature: tenant
  type: fix
  title: seedTenantMembership reports rowMissing
  detail: seedTenantMembership reports rowMissing when the membership projection row did not materialize and callers log it.
  -->
  
  <!-- kumiko-changes
  feature: shared
  type: fix
  title: Stream-tenant backfill reindexes the old search bucket
  detail: The stream-tenant backfill reindexes the old search bucket when a candidate fails after its docs were removed (createSearchBucketCleanup takes a row source and exposes onMoveFailed). A failed candidate reindexes only its own document in the old bucket, not the whole bucket.
  -->
  
  <!-- kumiko-changes
  feature: tenant-lifecycle
  type: fix
  title: Destruction anonymize converges
  detail: Tenant destruction anonymize stops when a pass makes no progress.
  -->
  
  <!-- kumiko-changes
  feature: data-retention
  type: fix
  title: Retention anonymize compares decrypted values
  detail: Retention anonymize compares decrypted PII values and is covered by a test. The anonymize diff compares JSON values independent of key order, and the notes-history feature name comes from its constant.
  -->
  
  <!-- kumiko-changes
  feature: template-resolver
  type: fix
  title: Collection entries via decryptStoredPii
  detail: template-resolver reads collection entries via decryptStoredPii.
  -->
  
  <!-- kumiko-changes
  feature: documents
  type: fix
  title: Capped linked document list
  detail: documents linkedDocumentIds throws the reason too_many_linked_documents (DocumentsReasons) above 10000 links.
  -->
  
  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: Banner keeps unique keys
  detail: The renderer Banner keeps unique keys for repeated identical parts. The files dropzone shows a fallback text (kumiko.field.dropzone.file-unavailable, all locales) for a file without meta instead of an endless placeholder.
  -->
- c0353fd: Review round 3 for cli and renderer: remembered list params no longer cost a default query, existing files in a dropzone show their file name, long id lists in named filters stay below the Postgres bind limit, the editor rails keep a sensible focus order, and the minor-unit scale lives in one place.
  
  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: lists hold their queries while remembered params are restored
  detail: With `rememberState`, a list opened without URL params fetched once with the defaults (rows, groups, totals) before the stored params reached the URL, and showed the unfiltered list for a moment. `useRememberedListParams` now returns `restoring`, and the row and aggregate queries wait until the restored URL arrived. A file dropzone shows the file name of a value the form already held (resolved through the file meta cache) instead of the FileRef id, via the new `UploadZone` prop `labelForValue`. Clearing a stored money amount in an edit form is no longer stripped silently from the submit; the server answers it visibly. The three-column editor body keeps the DOM order left rail, page, right rail and places the rails by grid.
  -->
  
  <!-- kumiko-changes
  feature: framework
  type: fix
  title: named filter id lists bind as one array parameter
  detail: A list filter with `op: "in"` on a plain column bound one placeholder per value, so an id list from an async named-filter resolver failed beyond 65535 values and bloated the SQL text. It now binds one typed array parameter (`col = ANY($n::type[])`). `MINOR_UNIT_SCALE`, `toMinorUnits` and `toMajorUnits` moved to `@cosmicdrift/kumiko-types/minor-units`; the renderer's range facets and money measures use them instead of their own `100`. Comments that pointed at deleted names (`OVERRIDABLE_PROFILE_KEYS`, `buildErrorLog`, `SelectQuery`) are corrected. `kumiko status` exits non-zero when `git status` fails, and the CI puppeteer cache key step fails on a version that is not pinned exactly.
  -->
- 6bab678: FloatingPanel in fixed placement no longer overflows the left viewport edge beside a sidebar.
  
  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: fixed FloatingPanel width accounts for the right offset
  detail: The fixed placement limited the width to `100vw` minus twice the margin and ignored `rightPx`, so a panel anchored beside a sidebar (for example `right: 364px` at a 768px viewport) lost its left edge, title and header actions. The width is now `min(widthPx, calc(100vw - (rightPx + margin)))`, like the height with `bottomPx`.
  -->
- a5da9b5: Review round 3 for db and types: reference eagerload reads restricted targets in one query, the rebuild guard compares the tenant isolation policy expression, scoped transaction statements send the scope and the statement together, the search reindex fingerprint follows payload extension code, physicalColumnName takes a SchemaTable again, the unused header and query redaction lists are removed, and a leftover lastDate placeholder in group headers no longer shows up literally.
  
  <!-- kumiko-changes
  feature: framework
  type: breaking
  title: Db and types review fixes
  detail: Eagerload of a reference to an entity with row-level read rules runs one SELECT with the access clause instead of a probe query followed by a lookup, so unreadable rows are never loaded. The rebuild guard now also compares the USING and WITH CHECK expressions of kumiko_tenant_isolation with the framework policy (deparsed the same way on a throwaway table) and refuses the rebuild when they differ. Statements on an enforced transaction handle send set_config and the statement back to back instead of waiting for the scope first. The search reindex fingerprint hashes the source of each search payload extension instead of only counting them, so changed extension code reindexes. physicalColumnName takes a SchemaTable (new guard isSchemaTable exported from the db barrel); the inbound-mail ownership rule narrows its context table with it. SensitiveFilterConfig loses redactedHeaders and redactedQueryParams, which nothing read. A group header text that still contains the removed {lastDate} placeholder renders without it and warns once per key. Eagerload of a reference to an entity with row-level read rules now runs the rows through the normal row coercion (camelCase keys, no blind-index columns) before decrypting. A plain statement issued inside a running unit queues behind sibling units pending in that unit's chain instead of landing in the open savepoint. The PII backfill treats a newer event that sets a field to null as a newer value, so the older owner's ciphertext is no longer re-keyed onto the new owner. `reindexEntity` takes `onlyEntityId` to reindex a single row. `isUnchangedValue` (key-order-stable comparison) is exported from the engine barrel. `seedRow` and `seedRows` now also refuse an event-sourced entity when handed its table meta instead of the table. POST /files answers an anonymous caller with 401, not 413, when no field allows anonymous upload.
  migration: Remove redactedHeaders and redactedQueryParams from any sensitiveFilter option and from DEFAULT_SENSITIVE_CONFIG overrides. Pass a SchemaTable (or narrow with isSchemaTable) to physicalColumnName instead of an unknown value. Replace {lastDate} in table.grouping label texts with a max measure in table.totals.
  -->
- 1c618b6: Renderer polish: a collapsible section header grows with a wrapping title, the code input ignores insertions into a full code instead of auto-submitting a shifted one, column drags only persist when the target row changes, the overflow-menu action error disappears when the action returns to the toolbar, and the list export sends the client payload unchanged since the server alone sanitizes it.
  
  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: code input, collapsible header, column drag and overflow error polish
  detail: `CollapsibleSection` uses `min-h-9` so long titles are not clipped. `CodeInput` discards a change that would insert digits into an already full code, so no shifted code reaches `onComplete`. The column picker drag calls `onChange` only when the target index moves. Data table header cells carry `data-column-role` for width measurement instead of relying on test ids. Overflow-menu action errors render only while the action lives in the overflow menu. The list export no longer strips paging keys client-side; `sanitizeExportPayload` on the server is the only trust boundary.
  -->
- fed1e32: List and form renderer fixes: by-id reference lookups stay within the server list limit, the named list filter survives remembered list state, a density change no longer freezes schema pins and widths, group page requests restart on filter change, a live refresh overtaken by a payload change no longer re-queries the old filter, phone header and toolbar controls keep a 44 px touch height, the dropzone holds back submit during image resize, row-hidden attached card cells stay hidden, and several promoted list actions without create collapse into the phone overflow menu.
  
  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: list state, reference lookup, live refresh and upload tracking races fixed
  detail: `referenceRowsByIdsPayload` caps `limit` at the server maximum so a field with more than 200 ids still resolves labels. `sanitizeStoredListState` keeps the `filter` param. `useListViewState` stores only pins and widths that differ from the schema defaults, so later schema changes still reach users who only changed density. Group page bridges remount on `resetKey`, `InfinityList` drops its trailing live refresh once its effect is disposed, and `UploadZone` accepts `trackUpload` so the dropzone tracks resize and upload together. Uniform bar controls keep `h-11` below md, embedded card attachments respect `isHiddenInRow`, and two or more promoted toolbar actions without a create button use the phone overflow menu.
  -->
- 9d88ba0: `projectionDetail` and `entityEdit` screens can ask for the focused shell with `focus: true`.
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: Declarative focus for record screens
  detail: `focus?: boolean` on `projectionDetail` and `entityEdit` (default off). A focused screen calls `useShellFocusMode()` for the renderer: the focus rail replaces the full sidebar and the app header actions leave the shell header. Below 768 px the shell header is hidden and the screen gets a `MobileTopBar` with the record title (screen title as fallback), a back arrow to the parent list screen (same resolution as the breadcrumb, browser history without a parent) and the page-header overflow items as menu. Recipe: `samples/recipes/record-detail-layout`.
  -->
- 896dc21: Segmented select controls no longer overlap their labels in narrow columns.
  
  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: Segmented control labels wrap instead of overlapping in narrow columns
  detail: Segments of the select segment control kept their longest word as minimum width and spilled into the neighbouring segment. Segments now shrink to their column (`minmax(0,1fr)`, `min-w-0`) and break long words.
  -->
- Updated dependencies [d205705]
- Updated dependencies [9d88ba0]
- Updated dependencies [f0c33c6]
- Updated dependencies [896dc21]
- Updated dependencies [3aef6a9]
- Updated dependencies [f89bed5]
- Updated dependencies [92fe274]
- Updated dependencies [49c6fc0]
- Updated dependencies [e1893c9]
- Updated dependencies [1911d8d]
- Updated dependencies [48cfcd4]
- Updated dependencies [cc4c9a5]
- Updated dependencies [faecf4c]
- Updated dependencies [9e871cc]
- Updated dependencies [e979518]
- Updated dependencies [f47a9aa]
- Updated dependencies [3f340ae]
- Updated dependencies [e0ec0b6]
- Updated dependencies [c7fd68e]
- Updated dependencies [5ee88f6]
- Updated dependencies [b766f7b]
- Updated dependencies [9d88ba0]
- Updated dependencies [15412c7]
- Updated dependencies [227c31e]
- Updated dependencies [ba9a383]
- Updated dependencies [b1379a6]
- Updated dependencies [e4ca30c]
- Updated dependencies [25cc04c]
- Updated dependencies [ff40dff]
- Updated dependencies [f385601]
- Updated dependencies [ce5c846]
- Updated dependencies [44b87b5]
- Updated dependencies [740085b]
- Updated dependencies [2fc6e19]
- Updated dependencies [7c1c49b]
- Updated dependencies [29180e2]
- Updated dependencies [a3f60e9]
- Updated dependencies [37e950e]
- Updated dependencies [298da75]
- Updated dependencies [f504e08]
- Updated dependencies [a24a7e3]
- Updated dependencies [9708601]
- Updated dependencies [c0353fd]
- Updated dependencies [d49f073]
- Updated dependencies [713af52]
- Updated dependencies [a5da9b5]
- Updated dependencies [9afe1cb]
- Updated dependencies [dbe6689]
- Updated dependencies [7e147b4]
- Updated dependencies [29282f0]
- Updated dependencies [a27b14f]
- Updated dependencies [1368a58]
- Updated dependencies [f2eed7e]
- Updated dependencies [61b460a]
- Updated dependencies [44080a5]
- Updated dependencies [2fc3d53]
- Updated dependencies [81b9c1a]
- Updated dependencies [52a2969]
- Updated dependencies [f152b8f]
- Updated dependencies [b6f57e0]
- Updated dependencies [9bff1f2]
- Updated dependencies [911d5de]
- Updated dependencies [283f9a5]
- Updated dependencies [5406d5d]
- Updated dependencies [c4c28b5]
- Updated dependencies [9d88ba0]
- Updated dependencies [b27b2c7]
- Updated dependencies [ae7f685]
- Updated dependencies [dc3cde7]
  - @cosmicdrift/kumiko-framework@0.414.0
  - @cosmicdrift/kumiko-types@0.414.0

## 0.413.1

### Patch Changes

- 495ebf3: An edit form no longer submits while a file upload in one of its fields is still running. Before, the dropzone showed the file at once but the file id reached the form value only after the upload, so an early Save sent the form without the attachment and dropped it silently. The submit button is now disabled during the upload and Enter, wizard save-and-close and draft save are held back too; a failed upload releases the lock.
  
  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: Edit forms wait for running file uploads before submitting
  detail: The submit button of an edit form stays disabled while a file upload (dropzone, single file or image, embedded list cell) is running, and `handleSubmit` returns early in that window, so Enter, save-and-close and draft save cannot send the form without the attachment either. Custom upload widgets can join the lock with `useTrackFormUpload()` from the renderer; outside a form it just runs the upload.
  -->
- Updated dependencies [cd65eb5]
  - @cosmicdrift/kumiko-types@0.413.1
  - @cosmicdrift/kumiko-framework@0.413.1

## 0.413.0

### Patch Changes

- b6c876d: Top-level sidebar entries without a section now sit at the same spacing as entries inside a section.
  
  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: Consecutive top-level nav entries without a section share one list
  detail: NavTree rendered every top-level entry that is not a section (screen leaves, provider nodes such as Content) in its own list, so the 12px gap between blocks also opened between two such entries. Consecutive entries now form one list with the 1px item gap; only sections and runs of entries are separated by the block gap. A run whose entries are all filtered out by the search is hidden.
  -->
- Updated dependencies [06dfdb4]
- Updated dependencies [bc3aea0]
- Updated dependencies [0626fb7]
  - @cosmicdrift/kumiko-framework@0.413.0
  - @cosmicdrift/kumiko-types@0.413.0

## 0.412.0

### Patch Changes

- Updated dependencies [5d9b870]
- Updated dependencies [93aba34]
- Updated dependencies [348275a]
- Updated dependencies [84dd88f]
- Updated dependencies [f6a8fa7]
  - @cosmicdrift/kumiko-types@0.412.0
  - @cosmicdrift/kumiko-framework@0.412.0

## 0.411.0

### Minor Changes

- 7985ab1: StepList gets selection with prerequisites, Banner a compact one-line form with icon and an ok variant, FloatingPanel a fixed placement, and the new bundled feature presence shows who else is on a record.
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: StepList selection with prerequisites, compact Banner, fixed FloatingPanel
  detail: `StepList` takes an optional `selection` (`selectedIds`, `onSelectionChange`, `actions`). It adds a checkbox per step, a "Select all" row with a count ("2 selected, 1 waiting for input") and, while something is selected, footer actions labelled with the count whose `onClick` receives the effective selection in list order. A step's `dependsOn` lists prerequisites: selecting the step selects them too (marked "Also selected: needed for …"), and unselecting a prerequisite drops the steps that need it. `selectable` per step is `{ kind: "selectable" }`, `{ kind: "missing-input", reason }` (checkbox disabled, "Input missing" tag) or `{ kind: "none" }` (no checkbox), so an app can keep risky steps out of bulk actions. A step whose open prerequisite cannot be selected is disabled with "Review “…” on its own first". Without `selection` the list renders as before. `Banner` takes `density: "compact"` (one line, title inline), `icon` (a nav icon key) and the variant `"ok"` for a finished state. `FloatingPanel` takes `placement: { mode: "fixed", rightPx, bottomPx, widthPx, heightPx }` (anchored, no drag, no resize, nothing persisted), `bodyLayout: "fill"` (children pad and scroll themselves) and `surface: "ai"`. New exports: `StepSelectability`, `StepSelectionAction`, `StepListSelection`, `FloatingPanelPlacement`, plus `usePresence`, `usePresenceList`, `PresenceNotice`, `PresenceAvatars`; `Avatar` takes `size: "xs"` and `shape: "round"`.
  -->
  
  <!-- kumiko-changes
  feature: presence
  type: improvement
  title: New bundled feature presence: who else is on this record right now
  detail: `createPresenceFeature({ entities, roles?, ttlSeconds? })` lets a browser announce that the user is viewing or editing one row of an allow-listed entity (`presence:write:heartbeat` every 15 seconds, `presence:write:leave` on close) and answers with the other people on it; `presence:query:list` returns them for up to 100 rows of a list. It only informs and never locks. State is ephemeral in a Redis hash per session tenant, entity and row (in memory without Redis), holds user ids only and expires after `ttlSeconds` (default 45) without a heartbeat; display names are resolved per response. A caller sees presence only for rows they can read; other rows answer 404. Defaults to TenantAdmin and TenantMember, entities default to none, the handlers are hidden from the AI agent. A Redis or SSE outage logs a warning and answers with an empty room. On a change the other people on the row get an addressed live signal through the new handler service `ctx.services.userLiveSignals`, which pushes SSE frames to named users of the caller's own tenant. The renderer hooks `usePresence` and `usePresenceList` and the widgets `PresenceNotice` and `PresenceAvatars` stay silent when the feature is not mounted.
  -->
- 2ade68f: Opt-in renderer variants and two projection fixes; today's look is the default everywhere.
  
  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: projectionDetail renders no empty header band
  detail: A projectionDetail whose `header.subtitle` field is empty and that has no metrics no longer renders an empty subtitle row or an empty metrics band (extra padding and height). Applies to all apps.
  -->
  
  <!-- kumiko-changes
  feature: framework
  type: fix
  title: Qualified listScreenId and navigate targets survive role projection
  detail: `projectAppSchemaForRoles` looked up `listScreenId` and navigate `screen` by the raw value, so a `<feature>:screen:<id>` reference never matched and the breadcrumb parent was dropped. A qualified reference is now checked against the exact screen it names (never through the short-id index, which could land on another feature's same-named screen and keep a reference to a hidden screen); bare ids still resolve through the short-id index. The original value stays in the projected schema. Applies to all apps.
  -->
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: Heading variant "group"
  detail: `Heading variant="group"` renders a 16px semibold sub-title in the foreground color, normal case. The default `page` is unchanged.
  -->
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: DetailList valueWeight and sidebar layout
  detail: `DetailList valueWeight="normal"` drops the value emphasis (default `"medium"`). `layout="sidebar"` puts a narrow label column and the value on one row for side columns (default `"default"`).
  -->
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: TextareaField placeholder, Composer widget
  detail: `TextareaField` takes a `placeholder`. New `Composer` chat input: label-less textarea with the send button inside the field frame, bottom right. Props `value`, `onChange`, `onSubmit`, `placeholder`, `disabled`, `submitLabel` (text of the send button), `docked`, `rows`.
  -->
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: ModeSwitch option disabled and tone
  detail: A `ModeSwitch` option can be `disabled` (not selectable, `aria-disabled`, muted) and carry `tone: "warning"` (warning frame) to flag an open question.
  -->
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: Banner icon and structured parts
  detail: `Banner` takes an optional leading `icon` (a nav icon key such as `"alert-triangle"`) and `parts: [{ text, strong? }]` rendered after `children`; `children` is now optional. No markup strings.
  -->
  
  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: List table option compactHeader
  detail: `table: { compactHeader: true }` on an entityList, projectionList or relatedList renders the header row in 12px semibold. `ResultTable` takes `compactHeader` too. Wired through the boot validator, `useListTable` and `DataTable` (`compactHeader` prop). Default unchanged.
  -->
  
  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: Edit layout hideRequiredMarker
  detail: `layout: { hideRequiredMarker: true }` on an entityEdit, actionForm or projectionDetail hides the asterisk after required field labels. Default shown.
  -->
  
  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: projectionDetail header actions per tab
  detail: A projectionDetail header action takes `showOnTabs: ["<tab id>"]` and is shown only while one of those tabs is active (needs `layout.mode: "tabs"`). The boot validator rejects empty lists, unknown tab ids and a missing tabs mode.
  -->
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: SectionNavLayout widget
  detail: `SectionNavLayout` wraps custom or extension sections in a column with the "On this page" list (`FormSectionNav`). Props `items`, `children`, `width`, `testId`. Stacked forms already render the list themselves.
  -->
  
  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: Wizard step rail texts and up-next card
  detail: Wizard steps in the rail show the section `subtitle` (opt-in, no fallback to `description`); a completed step shows the value of the new optional `summaryField`. `wizard.aside.finishDescription` adds a finish card with description on the last step. The up-next card shows the next step's `upNextHint`, else `subtitle`, only. Extension sections accept `subtitle`, `description` and `summaryField` too; on an `actionForm`, `summaryField` and `wizard.submitDisabledWhen` may name a field of its `fields` (such a summary shows the raw value unformatted, meant for text and number fields), and `wizard.saveAndCloseOnCreate` also shows "Save and close" on the last step next to the submit.
  -->
  
  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: Wizard intro follows the current step
  detail: The intro text beside the wizard rail now follows the description of the current step and falls back to `formSubtitle`; the description above the fields is shown only below `lg`, where the rail is hidden (without a rail it stays in the section header). Applies to every app that uses a wizard with a step rail.
  -->
  
  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: Wizard footer options
  detail: `layout.wizard.saveAndCloseOnCreate` shows "Save and close" in create mode. `layout.wizard.submitDisabledWhen` is a field condition that disables the submit buttons and blocks the submit. After a create, extension sections are saved with the id of the new entity. The boot validator rejects these options outside wizard mode and unknown fields. `submitDisabledWhen` is UI-only; enforce the rule in a validation hook.
  -->
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: Studio visual round: ChoiceCards, ModeSwitch, SideBySideTable, Banner, FormSectionNav options
  detail: Opt-in only, defaults unchanged. `ChoiceCards` takes `columns` (1 to 4), `variant="radio"` and `label`. `ModeSwitch` takes `segmentWidth="wide"`. `SideBySideTable` takes `rowHeaderTone="foreground"`. `Banner` takes `actionsPlacement="below"`. `FormSectionNav` takes `activeTone="foreground"`.
  -->
  
  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: Wizard step upNextHint
  detail: Fields and extension sections in a wizard accept `upNextHint`; the up-next card shows it under the next step's title, falling back to `subtitle`.
  -->
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: Wizard step rail wraps text and hides the active subtitle
  detail: Step rail rows wrap long labels and subtitles instead of truncating them. The active step shows no subtitle in the rail (below `lg`, where the rail is hidden, the section header shows the text). Applies to every wizard with a step rail.
  -->
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: Composer text button and docked option, ModeSwitch frame, DetailList sidebar, SectionNavLayout marker
  detail: `Composer` renders a text send button (`submitLabel` is its text), the textarea on the normal background without a surrounding strip, and takes `docked`: sticky at the bottom of a scroll container that carries the screen padding, pushed down with `mt-auto` in a full-height flex column. `ModeSwitch` `tone: "warning"` frames the whole switch. `DetailList layout="sidebar"` left-aligns the value. `SectionNavLayout` marks the active entry bold in the text colour. These widgets are new in this release.
  -->
  
  <!-- kumiko-changes
  feature: framework
  type: fix
  title: Advisory-lock waiters no longer time out
  detail: `withSessionAdvisoryLock` waits for the lock without the pool's statement_timeout (it is reset before the connection returns to the pool). A replica waiting for a peer, for example during boot seeds, no longer crashes with 57014.
  -->
  
  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: hideRequiredMarker reaches widget fields, ModeSwitch on the input surface
  detail: `layout.hideRequiredMarker` now also hides the asterisk of `Field`-based widgets in custom and extension sections (`aria-required` stays). The outline `ModeSwitch` uses the text input's background (`bg-transparent`, `dark:bg-input/30`) instead of `bg-background`, so unselected segments match inputs on every app.
  -->
  
  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: Banner actions below the text keep a gap
  detail: With `actionsPlacement: "below"` the action buttons wrap in a row with `gap-2` instead of touching each other.
  -->

### Patch Changes

- Updated dependencies [7985ab1]
- Updated dependencies [2ade68f]
  - @cosmicdrift/kumiko-types@0.411.0
  - @cosmicdrift/kumiko-framework@0.411.0

## 0.410.0

### Minor Changes

- f51a369: Public handlers admit signed-in visitors whatever their roles (`anySignedIn`), the contact website client types ship under `contact/client`, the report form names the app and Telegram is documented as optional.
  
  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: anySignedIn: public handlers admit every signed-in caller
  detail: A role rule that includes `anonymous` may add `anySignedIn: true` (`{ roles: ["anonymous"], anySignedIn: true }`). A signed-in caller then passes whatever roles the session carries, because the browser sends the session cookie to a public endpoint and an app-specific role (for example "Hausmeister") used to turn away a visitor who is welcome anonymously. `hasAccess` and `isUiAccessGranted` honour the flag, nav entries with such a rule stay visible to every viewer, and feature-ast reads and writes it. The boot validator rejects `anySignedIn` on a rule without `anonymous` (use `openToAll` for "every signed-in user") and any value other than `true` (rule `handler/any-signed-in-invalid`). The public handlers of bundled features now set it: waitlist submit, contact challenge and submit, user-data-rights deletion by email and token and download by token, managed-pages published pages and branding, file-derivatives public variants, compliance-profiles sub-processors, tenant-inactivity keep-account, auth-email-password login options and self-registration status, template-resolver by tenant and slug, seo config and subscription-paddle checkout config. Anonymous-only auth flows (signup, reset password, verify email, invite info, account unlock, MFA preauth) are unchanged.
  -->
  
  <!-- kumiko-changes
  feature: contact
  type: improvement
  title: contact/client subpath, app name in the report hint, Telegram documented as optional
  detail: `@cosmicdrift/kumiko-bundled-features/contact/client` exports `CONTACT_CLIENT_SOURCE` and the website client types `ContactWebsiteClient`, `ContactWebsiteWindow`, `ContactWebsiteSubmitFields`, `ContactWebsiteSubmitResult`, `ContactWebsiteFormOptions` and `ContactWebsiteKind`. The report form hint reads "Goes straight to the {appName} team" with the `appName` option (de, en, es, fr, it). With the default `telegram: false` the feature lists `channel-telegram` as an optional dependency only; the feature manifest, the recipe and the docs no longer show the Telegram config key or `contact:write:send-test` for that default. A signed-in visitor with any role can submit the website form and fetch the challenge.
  -->
  
  <!-- kumiko-changes
  feature: waitlist
  type: fix
  title: Signed-in visitors can join the waitlist whatever their roles
  detail: `waitlist:write:submit` used to answer 403 when the browser sent the session cookie of a user without one of the listed roles. It now admits every signed-in caller through `anySignedIn`.
  -->
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: actionForm summary params
  detail: `summary.params` (`Record<string, string>`) of an actionForm screen interpolates fixed values, such as an app name a feature option sets, into the summary title and subtitle. They are merged with the formatted drawer prefill and win on a name clash.
  -->

### Patch Changes

- Updated dependencies [f51a369]
  - @cosmicdrift/kumiko-types@0.410.0
  - @cosmicdrift/kumiko-framework@0.410.0

## 0.409.0

### Minor Changes

- 1eecc1d: actionForm `successItems` shows one hint per entry of a success-payload array, each with its own link; Banner gains a `hint` variant.
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: actionForm successItems, Banner variant hint
  detail: An actionForm can declare successItems { field, link? }. After a successful submit every entry of that payload array with a string label is shown as its own hint (Banner variant "hint", muted background) with the link on the right; the link resolves like a success link, but idFrom and params read from the entry. While at least one hint is shown it replaces the generic confirmation text. Boot rejects successItems together with redirect and an unknown link target; the role projection drops a link into a screen the role cannot reach and keeps the hints.
  -->
- a8e08cf: The contact feature keeps its writes (reply, mark-done, send-test, forward-request, submit, report) away from the AI agent; the agent only reads requests, replies and delivery status.
  
  New bundled feature `contact`: a public contact form backend with spam protection, SystemAdmin replies and optional Telegram forwarding.
  
  <!-- kumiko-changes
  feature: contact
  type: improvement
  title: New bundled feature contact: public contact form with spam protection, admin replies and Telegram forwarding
  detail: `createContactFeature({ appName, telegram? })` adds a public contact form backend: the anonymous `contact:write:submit` stores a question, contact request or problem report (honeypot, single-use proof-of-work challenge from `contact:query:challenge`, minimum submit time, per-IP and per-email rate limits; spam gets the same 200 body and nothing is stored), notifies every SystemAdmin by mail and, with option `telegram: true` (default off), in a Telegram chat (adds `channel-telegram` to `requires`, the `telegramChat` config key and `contact:write:send-test`). The notification carries no personal data on any channel: only the kind, the app name and a link into the inbox, never name, address, phone, subject or message, because mail and Telegram cannot be shredded. A website sender gets a fixed acknowledgement that repeats nothing they typed (the form is no mail relay); a signed-in admin report gets a copy. The per-email limit counts only submits that passed the spam checks, `contact:write:report` is limited to 10 per hour and user, and the stored `page` loses its query string and fragment. Phone is off by default (`fields.phone`). Logged-in users file reports with `contact:write:report`; SystemAdmins answer with `contact:write:reply` (mail with Reply-To, optional in-app notice for logged-in reporters), mark requests done, and read `contact:query:request-detail`, `contact:query:replies` and `contact:query:request-delivery` (one row per channel with recipient, time and status email|telegram|reply-email|reply-in-app: pending|delivered|failed|skipped|read). Open means no answer yet: only status `open` counts. The browser client is served at `GET /contact/client.js` (`window.KumikoContact`). Requests are crypto-shredding-ready PII with EXT_USER_DATA export and erasure and a 365 day retention. The feature requires `config`, `delivery`, `user-data-rights` and `files` (a file provider must be mounted).
  migration: Run `kumiko schema generate`: it adds the `contact-request` and `contact-reply` tables. Apps mounting contact also need the delivery and channel-in-app migrations (`idempotency_key` columns) and a mounted file provider.
  -->
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: Read-only email and phone text fields render as mailto and tel links
  detail: A read-only text field with `format: "email"` renders its value as a `mailto:` link and `format: "phone"` as a `tel:` link through the Link primitive. The `tel:` href keeps digits and a leading `+` only; empty values and phone values without a digit stay plain text. `isSafeHref` now also accepts `tel:`, which the Link primitive and the markdown renderer share.
  -->
  
  <!-- kumiko-changes
  feature: secrets
  type: improvement
  title: configEdit screens with scope system may map secretKeys
  detail: `secrets:write:set`, `secrets:write:delete` and `secrets:query:list` accept `scope: "system"`. The target is always the system tenant, chosen on the server, and only a SystemAdmin may use it (everyone else gets 403). The configEdit body sends the scope for system-scope screens; the boot validator now only rejects secretKeys on user-scope screens. The secrets access rule must include `SystemAdmin` for such a screen to work, for example `createSecretsFeature({ roles: ["TenantAdmin", "SystemAdmin"] })`. Values never go to the client.
  -->
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: configEdit actions: handler buttons between the form fields
  detail: `ConfigEditScreenDefinition.actions` takes `{ id, handler, label, description?, buttonLabel, afterField, successMessage? }`. The button renders as its own row directly after `afterField`, calls the write handler with `{}` and never saves the form; it is disabled with the hint `kumiko.configEdit.action.saveFirst` (de, en, es, fr, it) while the form has unsaved changes. Success and failure go through the action notifier, with a banner as fallback. The boot validator checks that the handler is a registered write handler, that `afterField` is a layout field and that ids are unique.
  -->
  
  <!-- kumiko-changes
  feature: channel-in-app
  type: improvement
  title: In-app read state by idempotency key
  detail: Channels receive the notify `idempotencyKey` as `ChannelContext.idempotencyKey`. The in-app channel stores it in the new nullable column `in_app_messages.idempotency_key` (indexed) and the SystemAdmin query `channel-in-app:query:readStateByKeys` (`{ keys }`, 1 to 50) returns `{ key, readAt }` rows without any content, tenant-scoped. Queued delivery jobs carry the key as `notifyIdempotencyKey` in their payload.
  migration: Run `kumiko schema generate`: it adds the `idempotency_key` column and its index to `in_app_messages`. Notes sent before the migration have no key.
  -->
  
  <!-- kumiko-changes
  feature: delivery
  type: improvement
  title: Delivery attempts remember the notify idempotencyKey; new attempts-by-keys query
  detail: `store_delivery_attempts` gets a nullable text column `idempotency_key` plus the non-unique index `(tenant_id, idempotency_key)`. Every attempt a `ctx.notify` call logs carries the call's `idempotencyKey` (the first event of an attempt stores it; later sent/failed events keep the row's value). The new SystemAdmin query `delivery:query:attempts-by-keys` (`{ keys: string[] }`, 1 to 50) returns channel, status, error code, time and recipient id of those attempts across tenants, never an address. Attempts logged before this version keep `idempotency_key = null`.
  migration: Run `kumiko schema generate`. It adds the nullable column `idempotency_key` to `store_delivery_attempts` and the index `store_delivery_attempts_tenant_id_idempotency_key_idx`. No backfill is needed; do not write the column with SQL. Every app that mounts delivery needs this migration when it bumps.
  -->
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: projectionDetail: formatted header subtitle parts and email/phone fields
  detail: A `header.subtitle` part `{ field, format }` formats the value with a `FormatSpec` before it is shown. A projectionDetail layout field `{ field, format: "email" | "phone" }` renders its read-only value as a `mailto:` or `tel:` link, like an entity text field with that format.
  -->
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: actionForm summary box on screen forms; detail subtitle and notes use the active locale
  detail: An actionForm screen with `summary` now renders the context box under the title also when it is a full screen, not only in a drawer. Header subtitle parts with a `format` and the notes section format dates with the active locale (`formatWhen(value, locale?)`; without a locale the old default stays).
  -->
  
  <!-- kumiko-changes
  feature: admin-shell
  type: improvement
  title: createAdminShellFeature extraPlatformPanels
  detail: `createAdminShellFeature({ extraPlatformPanels })` appends dashboard panels to the platform "Overview" dashboard, so a feature can put a tile (for example the open contact requests) there instead of mounting a dashboard of its own.
  -->
  
  <!-- kumiko-changes
  feature: contact
  type: improvement
  title: contact option reportCancelTarget
  detail: `createContactFeature({ reportCancelTarget })` sets the screen the Cancel button of the report form navigates to; without it the form shows no Cancel button.
  -->
  
  <!-- kumiko-changes
  feature: contact
  type: improvement
  title: contact option detailLinks; every signed-in user may report a problem
  detail: `createContactFeature({ detailLinks: { user, tenant } })` sets the screens the sender and tenant links in the request detail header open (short id or `<feature>:screen:<id>`); defaults stay `user-edit` and `tenant-edit`, `false` removes a link. `contact:write:report` and the report screen are now open to every signed-in user (`openToAll`), not only TenantAdmin and Member. The detail layout drops the phone row while `fields.phone` is off and hides it for an empty value, and the contact feature now requires `notes-history` (the detail notes section needs it).
  -->
  
  <!-- kumiko-changes
  feature: contact
  type: fix
  title: The contact website client sends without credentials
  detail: `GET /contact/client.js` now sends the challenge and submit requests with `credentials: "omit"`, so a visitor who is signed in on the same domain with any role (including app roles) still submits as an anonymous caller instead of getting 403. Name and email come from the form, never from the session.
  -->
  
  <!-- kumiko-changes
  feature: framework
  type: fix
  title: Fully qualified screen targets of another feature boot in navigate actions
  detail: The boot validator no longer prefixes the owning feature to a navigate target that is already a `<feature>:screen:<id>` name (entityList toolbarActions, row actions, metric and detail links). Before, such a target failed boot with a doubled name like `contact:screen:publicstatus:screen:x`. Unknown qualified targets are still rejected, and a `tab` is checked against the target screen in the other feature. The renderer resolves such qualified targets like short ids: the link or action is offered when the target screen exists and is accessible, and the URL carries the short screen id.
  -->
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: "On this page" navigation lists related-list and extension sections
  detail: The section navigation next to a screen form (entityEdit, projectionDetail) now also lists titled `relatedList` and `extension` sections, not only field sections, and scrolls to them. A section whose title equals the screen title is still left out.
  -->
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: Stored write-only secrets show a masked "set" row with Replace
  detail: A write-only field whose value is set (secrets, `writeOnly` entity fields) now renders "•••••••••• set" and a Replace button instead of the empty input. Replace reveals the input (with Remove stored value and the keep-placeholder); after a save the masked row returns. New translation keys `kumiko.field.writeOnly.maskedSet` and `kumiko.field.writeOnly.replace` (de, en, es, fr, it).
  -->
  
  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: SystemAdmin may read files of the system tenant from any tenant session
  detail: `GET /files/:id`, `/files/:id/meta` and `/files/:id/download-url` also serve a file owned by SYSTEM_TENANT_ID when the caller has the SystemAdmin role, whatever tenant the session is in; the storage provider is resolved for the file's tenant. The file access guard still decides. Delete, variants and upload stay tenant-equal and files of other tenants stay unreadable.
  -->
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: Saved secrets leave the form state; email and phone links are underlined; lists format times in the active locale
  detail: After a successful configEdit or secrets save, a typed write-only value is replaced by the "set" marker instead of staying as plaintext in the form state. Read-only email and phone values render as underlined links. The delivery time column and the document-designer overview, version list and overrides drawer format times with the active locale.
  -->
  
  <!-- kumiko-changes
  feature: locale-de
  type: improvement
  title: German strings for the contact feature and the configEdit action rows
  detail: Adds the German copy for the contact feature (screens, panels, fields, delivery status and notification labels), the configEdit action hint `kumiko.configEdit.action.saveFirst` and the masked write-only secret row (`kumiko.field.writeOnly.maskedSet`, `kumiko.field.writeOnly.replace`). Apps that mount contact and this locale package need no further translation work.
  -->
  
  <!-- kumiko-changes
  feature: locale-es
  type: improvement
  title: Spanish strings for the contact feature and the configEdit action rows
  detail: Adds the Spanish copy for the contact feature (screens, panels, fields, delivery status and notification labels), the configEdit action hint `kumiko.configEdit.action.saveFirst` and the masked write-only secret row (`kumiko.field.writeOnly.maskedSet`, `kumiko.field.writeOnly.replace`). Apps that mount contact and this locale package need no further translation work.
  -->
  
  <!-- kumiko-changes
  feature: locale-fr
  type: improvement
  title: French strings for the contact feature and the configEdit action rows
  detail: Adds the French copy for the contact feature (screens, panels, fields, delivery status and notification labels), the configEdit action hint `kumiko.configEdit.action.saveFirst` and the masked write-only secret row (`kumiko.field.writeOnly.maskedSet`, `kumiko.field.writeOnly.replace`). Apps that mount contact and this locale package need no further translation work.
  -->
  
  <!-- kumiko-changes
  feature: locale-it
  type: improvement
  title: Italian strings for the contact feature and the configEdit action rows
  detail: Adds the Italian copy for the contact feature (screens, panels, fields, delivery status and notification labels), the configEdit action hint `kumiko.configEdit.action.saveFirst` and the masked write-only secret row (`kumiko.field.writeOnly.maskedSet`, `kumiko.field.writeOnly.replace`). Apps that mount contact and this locale package need no further translation work.
  -->
  
  <!-- kumiko-changes
  feature: document-designer
  type: improvement
  title: Template dates use the active app locale
  detail: The modified-at dates in the template list, the origin bar, the version list and the overrides drawer are formatted with the active app locale instead of the browser default.
  -->
  
  <!-- kumiko-changes
  feature: create-kumiko-app
  type: improvement
  title: Feature manifest lists contact and its new options
  detail: `feature-manifest.json` describes the bundled feature `contact` with its config keys and dependencies (`config`, `delivery`, `user-data-rights`, `files`; `channel-telegram` with option `telegram`), so scaffolding and `kumiko check` know it.
  -->
- fb68269: The focus rail keeps the sidebar footer and can show a chosen set of entries with a "More" tile for the rest. HTML mails end at their signature.
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: Focus rail with user menu and a "More" tile
  detail: A focused screen's icon rail now pins the shell's sidebarFooter (for example the sidebar UserMenu) to its bottom, so profile and logout stay reachable. WorkspaceShell and DefaultAppShell take focusRailNavQns, the top-level nav QNs the rail shows as tiles; the other entries sit behind a "More" tile that opens the full sidebar and is marked active when the current screen lives there. New nav icon keys "warehouse" and "euro". An HTML mail whose quote is folded drops the Gmail separator break and the last paragraph's bottom margin, so the quote toggle sits right under the signature.
  -->
- 61cb538: Screen forms pack their fields in flow again, tab content sits 16px below the tab strip, and chromeless screen panels in dashboards get a section head.
  
  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: Screen forms with declared columns pack fields in flow again
  detail: Since the declared-columns change a screen form with columns >= 2 rendered as a real CSS grid, so narrow fields (date, select) sat in wide columns and the second column started mid-form. Flow layout is back for every form with flow set and ignores the declared column count, as before. The view-model field columnsDeclared is removed; select width sm:w-60 and full-width cells stay.
  -->
  
  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: Tab content sits 16px below the tab strip
  detail: projectionDetail with layout.mode tabs left about 10px between the tab strip and the tab content (the embedded list toolbar). The header region wrapper now tops that up to 16px in one place for every tab kind.
  -->
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: Chromeless screen panels in dashboards carry a section head
  detail: A dashboard panel kind screen with chromeless renders the embedded screen's title (panel label, else screen:<id>.title) and its translated description as a section head, separated from the previous panel by a divider and without extra indentation. The embedded form no longer renders its own title block, and its submit buttons sit left-aligned directly under the fields without a divider footer. The "All fields are required" hint needs at least two shown fields, a lone field keeps its own required mark. The "As of" stamp only shows when the dashboard has a panel that loads data (not only screen, text or custom panels). The account-security dashboard marks its panels chromeless, and the sessions screen my-sessions is now titled "Signed-in devices" with a description (de, en, es, fr, it).
  -->
- 2aacb01: PdfViewer with `pagesOnly` shows each page whole (fit-page), and a folded phone thread can show a host-derived mail teaser.
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: PdfViewer pagesOnly fits whole pages, ThreadMessage.teaser
  detail: PdfViewer with pagesOnly now scales each page to the scroller's content height as well as its width (shrink-only), so a search hit opened in a host shows the page whole. ThreadMessage gains an optional teaser: while a foldOlderTogether thread has the mail closed, the plain-text teaser is shown clamped to clampLines lines with the "Read the whole mail" button; a click shows the full body. On phones StepList text and step buttons are 14px, its status icons 20px, and StatusBadge 12px on a 20px pill, in px so an app with a smaller root font keeps the phone reading size.
  -->
- 6181f9e: Focused shell mode with an icon rail, plain tabs with counts, step sources, and an icon button inside text inputs.
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: Focused shell mode and inbox reader building blocks
  detail: useShellFocusMode() collapses DefaultAppShell and WorkspaceShell to a 56px icon rail and hides the header toggle, bell and header actions while a screen is mounted. Tabs take icon, detail and appearance "plain" (muted counts). StepList rows take sources and highlighted. The text Input primitive and AiTextField/AiTextArea take endAction, an icon button inside the right edge (e.g. a microphone), or with label a small primary text button (e.g. "Antworten"). StepList takes status (badge) and subtitle for the header. PdfPreview variant "viewer" takes matchIndex, onMatchesChange and hideSearchBar so a host can drive hit navigation from its own stepper. MobileTopBar is the phone-only (md:hidden) top bar for focused screens, with label, optional back chevron, status chip and actions, since the shell header is hidden there. StepList takes fill (full container height, footer pinned) and shows done steps with the ok token. progress "count" keeps only the "x of y done" count, "none" hides count and bar. MessageThread html bodies show a quiet "HTML mail, shown sanitized. External images blocked." line with a link-style "Load images" action, hide blocked images instead of a broken frame, and render sanitized tables without outer borders and with thin row dividers. A rejected StepList step uses a neutral grey disc with the secondary text tone for its X icon. PdfViewer search marks only the matched characters in amber (stronger for the active match) and matches phrases across text-layer lines, ignoring whitespace. The focus rail uses 40px rounded-md tiles with muted sidebar icons, 4px spacing and a 32px rounded-md brand tile. PdfPreview/PdfViewer take fill (no 480px floor, the host layout sizes the pane). MessageThread takes showHeaders false to drop author, address and time above open messages.
  -->
- 6056229: StepList can fold a filling list only when its steps overflow, a hidden Field label no longer shifts its control, and collapsed thread rows show a chevron.
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: StepList collapseWhen "overflow", hidden Field label without gap, thread row chevron, PdfViewer scroll padding
  detail: StepList gains collapseWhen ("always" by default, the old behaviour). With "overflow" a fill list with collapsedAfter shows every step while they fit its height and folds only when they do not, then shows as many steps as fit but at least collapsedAfter. A Field with hideLabel and no changed marker, appendix or status no longer renders an empty label row, so its control is not pushed down by the column gap and lines up with a button beside it. Collapsed earlier mails in MessageThread show a chevron, a hover background and a pointer cursor. PdfViewer keeps its padding above a page it jumps to (scroll-padding), so the page no longer touches the toolbar.
  -->
- 8c2c032: Reading widgets for an inbox: mail thread with attachments, a PDF viewer with thumbnails and search, a step list for AI proposals, and sand and blue surfaces.
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: Inbox reader widgets (MessageThread, MessageReader, StepList, surfaces, PdfPreview viewer)
  detail: New web widgets MessageThread and MessageReader (older messages fold to one line, quoted text behind a toggle, HTML bodies in a sandboxed script-free iframe with external images blocked until the reader asks, attachment chips and tabs), StepList (progress header, status icons, per-step actions, collapsedAfter), and the surfaces SenderFrame, SenderSheet and AiSurface backed by new theme tokens sender-frame, sender-frame-border, sender-sheet, ai-surface, radius-sheet and shadow-sheet. PdfPreview gains variant "viewer" (thumbnail rail, page jump, zoom, search with highlighted hits), searchTerm, initialPage and onPageChange; both variants now render pages lazily as they scroll into view. New i18n keys kumiko.widget.pdf-preview.*, message-thread.*, message-reader.* and step-list.* ship in de, es, fr and it.
  -->
  
  <!-- kumiko-changes
  feature: guards
  type: improvement
  title: no-custom-primitives knows the inbox widgets
  detail: The guard flags app components named MessageThread, MessageReader, StepList, ClampedText, AttachmentChip, HtmlMailFrame, SenderSheet, SenderFrame or AiSurface, so apps use the framework widgets instead of rebuilding them.
  -->
- 246fde6: InfinityList takes endContent, shown after the last row inside the scroll area.
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: InfinityList can end in content that scrolls with its rows
  detail: New prop endContent renders after the last loaded row, inside the list's scroll container, for example a "not found what you were looking for?" hint right under search hits. It is not shown while the list shows its empty state; put such a hint into emptyState as well if it should appear there.
  -->
- ad58cf2: MessageThread can fold its older messages into one toggle for a phone, where a clamped mail offers "Ganze Mail lesen", and a phone card step list reads the waiting reason as plain text.
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: Thread folds older mails for a phone, step waiting reason as text on a phone
  detail: `foldOlderTogether` on MessageThread shows one "2 frühere Mails anzeigen" toggle above the newest mail instead of a row per older message; a click lists them as rows. In such a folded thread the toggle under a clamped mail body reads "Ganze Mail lesen" (en "Read the whole mail"); every other thread keeps "Mehr anzeigen". There an html mail is cut to the same lines by height; html mails in other threads still show whole. A folded thread uses narrow phone padding (SenderSheet `compact`). In every html mail the first block no longer adds its top margin above the text. In a folded thread the last mail's attachments render as full-width `AttachmentCard`s below the thread frame instead of chips (`MessageAttachment.thumbnailUrl` is new). New widget `AttachmentCard` shows a thumbnail or kind icon, name, second line and a "Original ansehen" link or button. New theme tokens `search-hit`, `search-hit-active` and `source-mark` (`bg-search-hit`, `bg-search-hit-active`, `bg-source-mark`) color PDF search hits, the active hit and a host-marked source passage. Plain and filter tab strips use normal weight for inactive tabs. A StepList with `phoneCard` shows a locked step's "Wartet auf" reason as a plain 13px line below the md breakpoint and keeps the badge on desktop. A `StepTag` with `afterWaiting: true` (e.g. "Gerade geändert") renders after the waiting badge; other tags stay before it. The PDF text layer now applies pdf.js's per-span font size and horizontal fit itself, so search hits and source marks sit exactly on the word whatever the app's body font or root font size is. A hit or marked passage is drawn as one band per line (fused across table cells) instead of one chip per text span.
  -->
- e16a825: StepList: a step link can sit under the step's text, trailing links are underlined, and the header badge sits at the right edge.
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: Step links can sit under the step text
  detail: `StepListItem.link.placement: "below"` renders the link as a link button under the step's description and meta, for an action that changes the step such as taking a rejection back; the default stays the trailing link to what the step made, now underlined. The header title takes the free width, so a status badge without progress sits at the right edge, and the subtitle uses the secondary text tone.
  -->
- 8a11519: StepList can read as a card on a phone, and the MobileTopBar sits on the card surface with a 13px label.
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: StepList phone card, quieter mobile top bar
  detail: `phoneCard` on StepList keeps the desktop panel and, below the md breakpoint, puts the header inside the rounded surface and the steps in a framed white box with tighter rows; the progress bar is left out there. MobileTopBar uses the card background instead of the page background, a 13px label and a 4px gap, like the phone reader design.
  -->

### Patch Changes

- 44d85e4: Quoted text in HTML mails is folded again: the inbound sanitizer keeps the quote markers the reader looks for.
  
  <!-- kumiko-changes
  feature: inbound-mail-foundation
  type: fix
  title: Inbound HTML sanitizer keeps quote markers so the reader can fold quoted text
  detail: The sanitizer stripped class and type attributes, so the reader never found the quote of Gmail, Apple Mail, Thunderbird, Yahoo or Outlook mails. It now keeps blockquote type="cite", the classes gmail_quote, moz-cite-prefix and yahoo_quoted on div and blockquote, and the ids appendonsend and divRplyFwdMsg on div; every other class, id and type is still removed. The reader's HTML quote detection also folds moz-cite-prefix and yahoo_quoted.
  -->
- ee30e47: Tab strips fit narrow panes, and the compact page header keeps the title whole.
  
  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: Tab strips tighten their spacing in narrow containers
  detail: DefaultTabs is a size container now. Below a strip width of 32rem (512px) it uses px-2.5 and gap-2, so four counted tabs fit a 400px list pane. Strips 32rem and wider keep px-6 and gap-6, and a strip that grows after mount gets the wide spacing back. A strip that still overflows keeps the edge fade at the cut side.
  -->
  
  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: Compact page header puts the status under the title
  detail: At phone width the header status slot moves to its own small line below the page title instead of sharing the row with it, so the title no longer truncates while it fits alone. Secondary actions stay in the overflow menu as before.
  -->
- 248f1f4: A search hit in the PDF viewer opens with its page top in view, and the zoom label no longer wraps.
  
  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: PdfViewer shows the page top of a search hit
  detail: Stepping to a search hit used to center the hit, which left an empty frame above short pages. The viewer now brings the hit's page top into view and scrolls further only when the hit sits below the fold. The zoom label in the toolbar keeps "100 %" on one line at smaller root font sizes.
  -->
- 2e426bf: The PDF viewer can show just its pages, without thumbnail rail and toolbar.
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: PdfPreview shows only the pages with pagesOnly
  detail: PdfPreview and PdfViewer take pagesOnly. The viewer then drops its thumbnail rail and toolbar and keeps the pages on the sand frame, for hosts that step through search hits with their own controls, such as a search result that opens a document on its hit. searchTerm and matchIndex work as with hideSearchBar.
  -->
- 3d2702d: The PDF viewer can mark a passage without opening its search, its toolbar buttons are boxed, and badges match the inbox design.
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: PdfPreview marks a source passage with markTerm and keeps its search usable
  detail: PdfPreview and PdfViewer take markTerm, for a passage such as the clause a step was read from. The viewer marks it on the page it opens on, keeps the page top in view instead of centering a search hit, and leaves its search toggle in the toolbar; a term typed into the search replaces the mark while it is set. The zoom and search buttons of the toolbar are now 28px bordered buttons. StatusBadge is 20px high instead of 22px, and a StepList tag that is too long for its column is cut with the full text as tooltip.
  -->
- b210415: The StatusBadge dot keeps its round shape when the badge text is truncated.
  
  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: StatusBadge dot no longer squashes in a narrow badge
  detail: A long badge text inside a width-limited container shrank the leading dot to a thin line. The dot now keeps its size and only the text is cut.
  -->
- 8903ae3: A collapsed StepList ends in a quiet note for the hidden steps.
  
  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: The "more steps" row of a collapsed StepList reads as a note
  detail: The row that reveals hidden steps is now 13px secondary text with 12px/16px padding and no bottom rule, like the inbox design. It still expands the list on click.
  -->
- 4f4c995: StepList rows put sources and tags on one line and use the body text size.
  
  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: Step sources and tags share one line
  detail: A step's source links (now underlined) and its tags, including "Waiting for", wrap together in one 13px row instead of two stacked rows. The StepList section sets the 14px body size, so step titles no longer inherit a larger host size.
  -->
- d680b38: A form success link can open a custom screen with URL params from the result, and apps can read the soft-delete retention period.
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: successLinks take params read from the success payload
  detail: ActionFormSuccessLink gets params, a map from URL search param to success-payload field. `{ screen: "cockpit", params: { cmd: "duplicateOfId" } }` opens the cockpit with `?cmd=<duplicateOfId>`. The link stays hidden while a mapped field is not a string, like a link whose id field is missing.
  -->
  
  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: Soft-delete retention period is exported
  detail: The engine barrel exports SOFT_DELETE_GRACE_DAYS_KEY, SOFT_DELETE_DEFAULT_GRACE_DAYS (30) and readSoftDeleteGraceDays(ctx.config), which returns the tenant's configured period or the default. A trash screen can show how long deleted rows stay restorable without keeping its own constant.
  -->
- d5eeccf: Muted tab strips space their tabs like the inbox design, and list panes get a filter appearance.
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: Tabs have a filter appearance for the filter strip of a list pane
  detail: DefaultTabs takes appearance "filter" next to "pill" and "plain". It keeps the plain look (muted count, 40px strip) and insets the strip by 6px with no gap between tabs, so the first label lines up with a list pane's search field. "plain" now sits flush with its content with a 4px gap. Both pad each tab by 10px on either side and space icon, label and count by 6px; before, the count stood 12px after its label. "pill" is unchanged.
  -->
- Updated dependencies [1eecc1d]
- Updated dependencies [4161aa8]
- Updated dependencies [dcca36c]
- Updated dependencies [a8e08cf]
- Updated dependencies [fb68269]
- Updated dependencies [61cb538]
- Updated dependencies [86e7f73]
- Updated dependencies [ef46965]
- Updated dependencies [41c8953]
- Updated dependencies [a9c8650]
- Updated dependencies [d680b38]
  - @cosmicdrift/kumiko-types@0.409.0
  - @cosmicdrift/kumiko-framework@0.409.0

## 0.408.0

### Minor Changes

- d7a16a4: Duplicate cleanup round 4: repeated code moves into shared helpers without behavior changes, and four small helpers that apps had copied become public exports. Static files ending in .webp are now served as image/webp.
  
  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: findEntity is exported from the engine entry point
  detail: findEntity(features, entityName) from @cosmicdrift/kumiko-framework/engine returns the entity definition a mounted feature declares under that name, or undefined. It reads the raw feature definitions, not the merged registry entity map. Internal duplicates in logging, jobs, metrics, event consumers, transactions, dispatch and the role projection now share helpers; messages and behavior are unchanged.
  -->
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: toggleSetMember helper
  detail: toggleSetMember(set, value) from @cosmicdrift/kumiko-renderer returns a new Set with value removed if it was present and added if it was not. The input set is not changed, so it fits React state updaters for expanded or collapsed ids.
  -->
  
  <!-- kumiko-changes
  feature: server-runtime
  type: improvement
  title: writeStaticHtmlPages and webp content type
  detail: writeStaticHtmlPages(outDir, pages) from @cosmicdrift/kumiko-server-runtime writes each { path, html } to <outDir>/<path>/index.html (an empty path writes <outDir>/index.html) and creates the directories. Before writing anything it rejects absolute paths, backslashes and ".." segments. Apps that render marketing pages per locale into dist/pages can use it instead of their own node:fs code. The prod static file server now answers .webp files with content-type image/webp instead of application/octet-stream.
  -->
  
  <!-- kumiko-changes
  feature: dev-server
  type: fix
  title: webp content type for public files
  detail: The dev server serves .webp files from public/ with content-type image/webp, the same as prod.
  -->
  
  <!-- kumiko-changes
  feature: tier-engine
  type: improvement
  title: capsForTierFromMap
  detail: capsForTierFromMap(tierMap, isTierName, defaultTier) returns a capsForTier function for createTierResolver. An unknown tier name falls back to defaultTier; if the map has no entry for the resolved name it throws. Apps with a hand-written capsForTier over their tier map can switch to it.
  -->
  
  <!-- kumiko-changes
  feature: guards
  type: improvement
  title: No-Direct-Fs allowlists the static page writer
  detail: packages/server-runtime/src/static-html-pages.ts is on the No-Direct-Fs allowlist, next to run-prod-app-static-files.ts. It writes build output under the caller's outDir and checks page paths for traversal.
  -->

### Patch Changes

- Updated dependencies [d7a16a4]
  - @cosmicdrift/kumiko-framework@0.408.0
  - @cosmicdrift/kumiko-types@0.408.0

## 0.407.0

### Patch Changes

- Updated dependencies [0929505]
- Updated dependencies [5da2b15]
- Updated dependencies [452d7fa]
  - @cosmicdrift/kumiko-framework@0.407.0
  - @cosmicdrift/kumiko-types@0.407.0

## 0.406.0

### Patch Changes

- Updated dependencies [bba71a9]
- Updated dependencies [bba71a9]
  - @cosmicdrift/kumiko-framework@0.406.0
  - @cosmicdrift/kumiko-types@0.406.0

## 0.405.0

### Patch Changes

- Updated dependencies [c0b5f51]
- Updated dependencies [403f98c]
- Updated dependencies [5f46e2b]
- Updated dependencies [6a35c7c]
- Updated dependencies [b3c8bc5]
  - @cosmicdrift/kumiko-framework@0.405.0
  - @cosmicdrift/kumiko-types@0.405.0

## 0.404.1

### Patch Changes

- Updated dependencies [a4a43c2]
  - @cosmicdrift/kumiko-framework@0.404.1
  - @cosmicdrift/kumiko-types@0.404.1

## 0.404.0

### Patch Changes

- 7123167: The web SSE client now reconnects when no frame (including the server's 15 s `ping`) arrives for 30 s, so a stream that stalls without an `error` event (KEDA interceptor) no longer leaves live lists stale.
  
  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: SSE client reconnects after a stalled stream
  detail: createEventSourceLiveEvents arms a 30 s watchdog (two missed server heartbeats) that is reset by open, ping and every entity or session-ended frame. On expiry it closes the connection and reconnects through the existing backoff path, which resyncs all listeners. The timer is cleared on close and error. The seam is the new stallTimers option.
  -->
- Updated dependencies [7123167]
- Updated dependencies [7123167]
  - @cosmicdrift/kumiko-types@0.404.0
  - @cosmicdrift/kumiko-framework@0.404.0

## 0.403.0

### Minor Changes

- 28ffdc2: Named list filters: an entity defines a work-queue rule once, and a dashboard tile counts and opens the list with exactly that rule.
  
  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: Entities define named list filters
  detail: createEntity takes namedFilters, a record of { access?, filters(scope) } where filters returns ListFilter conditions (sync or async). The default list query accepts namedFilter and appends the resolved conditions to filters, on the row path and the aggregate path. An unknown name is a validation error on namedFilter, a failed access rule is access_denied. resolveNamedListFilters is exported from the engine entry. The definition is function-valued and never reaches the client schema.
  -->
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: Lists and dashboard stats take named filters
  detail: entityList and projectionList take namedFilters [{ id, label }], shown as a removable chip and kept in the URL as <screenId>.filter; it reaches the list, facet and count queries, and defaultFilters are skipped while it is active. A dashboard stat takes navigate { screen, namedFilter } and becomes a link to the filtered list. The boot validator checks that ids exist, that a projectionList query accepts namedFilter, and that the tile counts with the target list's own query and namedFilter.
  -->

### Patch Changes

- Updated dependencies [28ffdc2]
  - @cosmicdrift/kumiko-types@0.403.0
  - @cosmicdrift/kumiko-framework@0.403.0

## 0.402.0

### Patch Changes

- 7822446: Follow-ups to the editor round: relative links in document anchors, a nav label for the create title, a pinned save bar, a render cache for managed pages and a single deletion card.
  
  <!-- kumiko-changes
  feature: template-resolver
  type: improvement
  title: Document anchors accept relative links
  detail: An anchor href in a document body may be relative (/path, ./, ../, #, ?); never // or a backslash. Other URL attributes (image src and similar) and mail links still accept only explicit schemes or placeholders. The sanitizer, the editor schema, compileDocumentBody and the confirmation mail use the same split.
  -->
  
  <!-- kumiko-changes
  feature: template-resolver
  type: improvement
  title: Collection nav takes entryLabel for the create title
  detail: A collection's nav takes an optional entryLabel (singular i18n key, new in the nav type and in the required surface keys of all locale packages). The create screen title reads "New {label}", or "New entry" without it.
  -->
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: The editor panel keeps its save bar pinned
  detail: A FormScreenLayout editor inside the editor panel gets the full panel height, so its save bar stays visible while the content scrolls.
  -->
  
  <!-- kumiko-changes
  feature: managed-pages
  type: improvement
  title: The public render caches a sanitized document body per page version
  detail: The render cache holds up to 500 entries keyed on tenant, slug, language, version and format. Bodies larger than 256 KB are sanitized on every render and not cached.
  -->
  
  <!-- kumiko-changes
  feature: user-data-rights
  type: fix
  title: request-deletion-screen shows one deletion card
  detail: The request form no longer draws its own card inside the screen's card, so the screen shows one deletion card.
  -->
- ba148ac: projectionDetail metrics accept a `format`, and the migration replay no longer reads a table name ending in `as` as `CREATE TABLE ... AS`.
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: projectionDetail metrics can be formatted
  detail: `metrics[].format` takes a `FormatSpec` such as `{ format: "date" }`. The metric shows the formatted value (an empty result falls back to the raw text); the tone still resolves on the raw value. Without `format` nothing changes.
  -->
  
  <!-- kumiko-changes
  feature: framework
  type: fix
  title: Migration replay keeps tables whose name ends in "as"
  detail: `CREATE TABLE IF NOT EXISTS "read_themas" (...)` was parsed as `CREATE TABLE read_them AS ...`, so `kumiko-schema validate` reported content drift for `read_them` and `read_themas`. `AS` now needs a column list or whitespace before it.
  -->
- Updated dependencies [6fd7cbc]
- Updated dependencies [7822446]
- Updated dependencies [ba148ac]
  - @cosmicdrift/kumiko-framework@0.402.0
  - @cosmicdrift/kumiko-types@0.402.0

## 0.401.0

### Patch Changes

- 2ee38e5: renderer: dashboard list panels resolve reference columns.
  
  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: Dashboard list panels show the target's label for reference columns
  detail: A reference column in a dashboard list panel showed the stored id. It now resolves the target record's label and links to it, using the same lookup as entity lists.
  -->
- Updated dependencies [a11ae25]
- Updated dependencies [2ee38e5]
  - @cosmicdrift/kumiko-framework@0.401.0
  - @cosmicdrift/kumiko-types@0.401.0

## 0.400.0

### Minor Changes

- fa62e07: Derived fields can be computed in SQL and sorted, relatedList tabs follow query access and can count from their own query.
  
  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: SQL derived fields, query-gated relatedList tabs, count badge
  detail: A derived field with `sql` (coalesce over fields, or a related-table count, countDistinct or first with optional label and conditions incl. activeOn/today/now) is computed inside the list SELECT and may set `sortable: true`, also as entityList defaultSort; JS `derive` fields stay display-only and read the SQL values. Related rows and measured fields respect the viewer's read access, a gated value is NULL. GET /api/schema removes relatedList sections (tabs, entityEdit sections, expandableRow) whose query the caller's roles cannot run, and metrics linking to a removed tab lose their navigate. `count: true` on a relatedList tab shows the tab badge from the section's own query total. A metric only becomes clickable when its entityId target resolves, and groupBy labels now also resolve for entities with a backingTable. `valueType: "money"` is allowed for a SQL derived `related` + `first` on a money field: amount and currency are read together and the row carries the stored money shape (no key when unset), sorting is by minor units. Ownership where-rules of a label target or related table are qualified with the subquery's own alias (a label of a row the viewer cannot read no longer leaks when the target is the outer entity), the related entity and label target must also be readable through a query handler of the viewer's roles, backingTable entities are read from their real table (also for reference labels, reference search and label sort, which returned a 500 before), an entity may derive from itself, and a sortable related derived field needs an index on the join column.
  -->
- e742383: Embedded lists work as phone inspection checklists: photos per row, limit checks, conditional fields and touch-friendly cards.
  
  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: Embedded list as inspection checklist
  detail: Every entity field and every embedded sub-field takes `visibleWhen` and `requiredWhen` (FieldCondition). The executor enforces `requiredWhen` on create and update; it returns `validation_error` with paths like `checkpoints.0.finding`, and on update it only checks fields whose value or condition field changed. A field is required only while it is visible, and hidden values are kept. Embedded sub-fields can be `images` (with `capture`) or `files` (`maxSize`, `accept`, `maxCount`). Uploads send `subField` next to `fieldName`, and `file_refs.fieldName` stays the embedded field, so binding, tenant check, disposal, read access, GDPR forget and retention work as for top-level file fields. The new derived op `inRange` (`from: [value, min, max]`, `inside`, `outside`) writes into a select sub-field. Any derived cell can carry a row-level `when`, and server and client compute through the same `withDerivedCells`. Select sub-fields take `optionTones`; segments show the tone of the selected option, and narrow screens render cards with 44px controls and the read-only label as the card title. Boot validates the condition fields and rejects `required: true` combined with `visibleWhen`/`requiredWhen`. Saving now enforces `access.write` on embedded sub-fields per row (`ownership_denied`, path `field.subField`); before, only the read side honored sub-field access. Saving also checks each newly placed file id against the `accept`/`maxSize` of the sub-field it lands in (`file_violates_bind_target`). Boot also rejects a numeric derived op whose target is not numeric, which can break an app that derived into a text or select cell. Recipe: `samples/recipes/inspection-checklist`.
  -->

### Patch Changes

- 4bf242b: Embedded-list phone cards show only the checkpoint and its controls, and number cells format the same way in display and input.
  
  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: Slimmer checklist cards and locale numbers in embedded lists
  detail: On narrow screens an embedded list with an `inRange` derived cell no longer shows the min and max sub-fields as their own rows. The card shows them as a hint under the measured value ("Limit 0.05 to 0.2", "At least …", "At most …"; new keys `kumiko.field.embedded-list.limit-range`, `limit-min`, `limit-max`). The result badge sits next to the measured value without a label. The new `embeddedList.cardHiddenCells` on an entityEdit field hides sub-fields that only steer a row (such as the kind of a checkpoint) on phone cards; boot rejects names that are not sub-fields. The desktop table is unchanged. Number and decimal cells now use the locale text input (`NumberInput`) instead of a native `type="number"`, so input and read-only cells share one locale format ("0,31" in de, "0.31" in en). Tests that located these cells by role `spinbutton` must use `textbox`.
  -->
- Updated dependencies [5e5fa91]
- Updated dependencies [4bf242b]
- Updated dependencies [fa62e07]
- Updated dependencies [d8c43e7]
- Updated dependencies [10ee71d]
- Updated dependencies [e742383]
- Updated dependencies [10ee71d]
  - @cosmicdrift/kumiko-framework@0.400.0
  - @cosmicdrift/kumiko-types@0.400.0

## 0.399.0

### Minor Changes

- 13a9366: The shell header shows a notification bell when the app includes the channel-in-app feature.
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: Notification bell in the shell header
  detail: With the channel-in-app feature in the schema and a signed-in user, ShellHeader renders a bell with an unread badge (99+ from 100) and a popover list with title, body, relative time, mark all read and load more. A click marks the entry read and opens its target screen when the schema has it. The delivered signal refetches the count and the open list; there is no polling. SSE frames without an aggregateType now reach subscribers keyed by the frame name. New keys `kumiko.notifications.*` in the default bundle and in all four locale packages.
  -->
- 13a9366: Reference facets search on the server instead of listing only the first 200 rows.
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: Searchable reference facets
  detail: A reference facet in entityList, projectionList and relatedList loads a page of options and a search field narrows them on the server (300 ms debounce), so values beyond the first page can be filtered by. Chosen values keep their label from a separate by-id request, also after a reload from the URL. A reference field with `optionsQuery` uses that handler for the facet. The 200-row warning is gone; `DataTableFacet` gets optional `onSearchChange` and `searching`.
  -->

### Patch Changes

- 13a9366: A tab group of a detail screen shows its description line.
  
  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: Tab description is rendered on groups tabs
  detail: The `description` of a section with tabbed groups was dropped; only fields and relatedList tabs showed it. The outer card of a groups tab now renders it as its subtitle, also when a relatedList tab has no rows.
  -->
- Updated dependencies [f6a0ca5]
- Updated dependencies [8cb9276]
- Updated dependencies [13a9366]
- Updated dependencies [13a9366]
- Updated dependencies [13a9366]
  - @cosmicdrift/kumiko-framework@0.399.0
  - @cosmicdrift/kumiko-types@0.399.0

## 0.398.0

### Patch Changes

- 1b96c8c: Reference labels resolve by id wherever a stored value is shown: read-only detail fields, the reference combobox, embedded-list reference cells and list reference columns. A record beyond the first 50 (picker) or 200 (list lookup) rows of the target entity shows its label instead of its raw id.
  
  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: Reference labels resolve by id beyond the lookup caps
  detail: ReadOnlyReferenceValue, the reference combobox and embedded-list reference cells request the stored ids next to their first options page; list reference columns request the ids on screen in chunks of 200 instead of the first 200 rows of the target. The ids go out as `ids` for directory sources and an id-in filter for entity list handlers, which only narrow the caller's list query, so tenant, ownership and field-read rules keep applying. Author `optionsQuery` handlers on reference fields keep their capped `{ limit, search? }` picker page and are additionally asked for stored values with `{ limit, ids }`; a handler that ignores `ids` keeps the previous capped behaviour. List columns keep labels already known while the ids of a new page load and only claim "Unknown" once the current ids have resolved.
  -->
- Updated dependencies [1b96c8c]
- Updated dependencies [0fe069a]
  - @cosmicdrift/kumiko-types@0.398.0
  - @cosmicdrift/kumiko-framework@0.398.0

## 0.397.0

### Patch Changes

- Updated dependencies [e771b3d]
- Updated dependencies [390025c]
- Updated dependencies [9be3d0d]
- Updated dependencies [e771b3d]
- Updated dependencies [390025c]
- Updated dependencies [390025c]
  - @cosmicdrift/kumiko-framework@0.397.0
  - @cosmicdrift/kumiko-types@0.397.0

## 0.396.0

### Patch Changes

- Updated dependencies [dd12c0d]
  - @cosmicdrift/kumiko-framework@0.396.0
  - @cosmicdrift/kumiko-types@0.396.0

## 0.395.0

### Minor Changes

- 6599341: Content collections have two editor formats, plain and document.
  
  <!-- kumiko-changes
  feature: template-resolver
  type: breaking
  title: Content collections edit in plain or document format; rich and markdown are gone
  detail: ContentEditorFormat is "plain" | "document". RichContentEditor and the old tiptap editor are removed from @cosmicdrift/kumiko-renderer/web; the document editor is DocumentContentEditor from @cosmicdrift/kumiko-bundled-features/template-resolver/web. A collection's storage format comes from its declaration on the server (plain stores plain, document stores html sanitized with sanitizeDocumentHtml for every collection kind) and the collection write no longer takes contentFormat. Saved content with {{name}} as text opens with variable nodes. Every collection gets a create form behind a "+" in its nav (unless it declares its own createAction); the collection write takes createOnly and answers an existing slug with the field error slug_exists. The text block editor and the secrets edit screen use FormScreenLayout, which takes an optional unsavedCount. useDispatchTarget is exported from @cosmicdrift/kumiko-renderer/web.
  migration: Run bun kumiko-upgrade --apply. It rewrites contentFormat "rich" and "markdown" in collection declarations to "document". Replace imports of RichContentEditor with DocumentContentEditor from @cosmicdrift/kumiko-bundled-features/template-resolver/web, and drop contentFormat from collection write payloads.
  codemod: scripts/codemod/content-collection-format.ts
  -->
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: Server field errors without a field on the form show in the form banner
  detail: An entityEdit save that fails with a field error whose path is not a rendered field (for example a field an extension section writes) now shows the message in the form error banner instead of losing it.
  -->

### Patch Changes

- 092c5d7: A live refresh that a load-more supersedes is retried instead of lost.
  
  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: A live refresh that a load-more supersedes is retried instead of lost
  detail: When a live signal triggered a first-page refresh while the list loaded its next page, the refresh result was discarded and nothing re-ran it, so the change on page 1 stayed invisible until the next event. The discarded refresh now runs once more.
  -->
- 373a722: A file upload with a revoked or expired session sends the user to the login with the session-ended banner.
  
  <!-- kumiko-changes
  feature: framework
  type: fix
  title: A file upload with an ended session ends up at the login
  detail: POST /files answered an anonymous caller (revoked or expired session) with 403 forbidden or a validation error, so the browser showed an upload error instead of the login. Anonymous callers can never use an upload (they cannot bind pending files), so every upload without a session now answers 401 with code unauthenticated before the body is read, and the file upload fields signal the ended session like any other request. Signed-in callers without permission still get 403.
  -->
- Updated dependencies [6599341]
- Updated dependencies [373a722]
  - @cosmicdrift/kumiko-types@0.395.0
  - @cosmicdrift/kumiko-framework@0.395.0

## 0.394.0

### Minor Changes

- 0a3288c: Plan cards can show a note under the price
  
  `BillingPlanCatalog.priceNoteKey` (an app i18n key) renders a small note under the price of every plan card, e.g. "plus VAT" when catalog prices are net. `PlanCardPrice` gets an optional `note`.
  
  <!-- kumiko-changes
  feature: billing-foundation
  type: improvement
  title: Plan cards can show a note under the price
  -->
- a91f814: Dashboards can embed a projectionDetail as a screen panel, list toolbar actions can be gated with `visibleWhen`, a screen `fallback` can pick its screen by failure reason, and the live-signal entity name now comes from one shared `toKebab`. All additions are optional.
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: A projectionDetail can be a dashboard screen panel
  detail: A `screen` panel or its `fallback` may point at a projectionDetail. The id comes from the host dashboard's `record` binding and is passed to the embedded screen as its entityId. Boot fails when the host dashboard has no `record`. Header, fields and Detail query render inline in the tile.
  -->
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: Toolbar actions accept visibleWhen
  detail: Every toolbar action of a projectionList or entityList takes an optional `visibleWhen` ({ query, field, eq }). The button shows only while the live query matches; it stays hidden while the query loads and when it fails. Buttons gating on the same query share one request. Boot checks the query, its output field and that it needs no input. relatedList toolbar actions reject `visibleWhen`.
  -->
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: Screen fallback can depend on the failure reason
  detail: A screen-level `fallback` is either a screen id (unchanged) or a map `{ hidden, forbidden, notFound, error }`. `forbidden` is a 403 and `notFound` a 404 on the gate query; `hidden` is an unmet condition; `error` is any other failure. A reason without an entry shows a default notice (new keys kumiko.screen.forbidden and kumiko.screen.notFound) and `error` shows an error banner with retry. Boot rejects an empty map and checks each entry like a string fallback.
  -->
  
  <!-- kumiko-changes
  feature: framework
  type: fix
  title: Live signals for entity names with uppercase runs reach the client
  detail: `toKebab` now lives once in `@cosmicdrift/kumiko-types/kebab-case` and is used by the server read-access keys, the qualified-name helpers and the renderer. Before, the renderer and server copies could diverge for names like `aiURLCheck`, so a screen subscribed to a name the server never signalled. Boot now fails when two entities of different features fold to the same key (`billing.period` and `billingPeriod`), instead of merging their read rules.
  -->

### Patch Changes

- 307f9cb: Content collection trees and the text block editor follow the server's access rules, and an edit screen opened to create names itself accordingly.
  
  <!-- kumiko-changes
  feature: template-resolver
  type: fix
  title: collection trees and Save follow the server's access rules
  detail: textBlocksClient({ tenantId }) no longer sends tenantIdOverride for `ownership: "user"` collections, and a tenant-wide tree that the server answers with tenant_override_requires_system_admin reloads on the session tenant, so members see and edit their own entries instead of an error. The Save button follows the collection's own access rule (DEFAULT_COLLECTION_ACCESS when none is declared), the same rule the list, item and set handlers check; the public text-block pair keeps TenantAdmin or SystemAdmin. A save reloads the tree of its collection, so a new per-user entry shows without a page reload. The editor sets the page header title to the entry title, so the breadcrumb no longer shows the screen behind it.
  -->
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: edit screens opened without a record use screen:<id>.createTitle
  detail: When a detail screen is opened without an entity id and the feature translates `screen:<id>.createTitle`, the breadcrumb and page title use it instead of the edit title. managed-pages names its create state "New page".
  -->
  
  <!-- kumiko-changes
  feature: framework
  type: fix
  title: compliance profile labels are English
  detail: The labels of the built-in compliance profiles (eu-dsgvo, swiss-dsg, de-hr-dsgvo-hgb, minimal) were German in the English source; locale packages keep their option translations, and the compliance-profiles catalog now shows those translations instead of the raw source label. Authority names such as the de-hr authority contact stay as the authority calls itself.
  -->
  
  <!-- kumiko-changes
  feature: testing
  type: improvement
  title: request-helper sessions carry a realistic IP and user agent
  detail: Sessions the request helper opens record a documentation-range IP and a desktop Chrome user agent instead of "test" and "request-helper", so seeded sample apps show plausible rows on My sessions.
  -->
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: resizable tables size columns by content until the user resizes one
  detail: With `table.resizing` on (also through `bundledLists`), columns without a schema `width` no longer start at a flat 160px. The table keeps the auto layout and sizes them by content until the user drags or arrow-keys a column; that first resize stores the displayed widths of the other columns too, so nothing jumps. The first column of a resizable table breaks only when the table runs out of width, and a clickable first cell wraps instead of truncating, and dates and timestamps (also through a `format` renderer) stay on one line. `onWidthChange` gets an optional third argument with those widths. Stored widths from earlier sessions still apply; a browser that saved any view setting before this release still holds the old 160px widths until the view is reset. Apps with `bundledLists.table.resizing` (use-all-bundled, solon) see wider name columns and narrower leftover space on first visit.
  -->
- d24b405: Inbound mail with configurable roles and private personal mailboxes
  
  `createInboundMailFoundationFeature` and `createInboundProviderImapFeature` take `{ userRoles, adminRoles }` (defaults `User` and `TenantAdmin`/`SystemAdmin`); a boot check rejects deviating options. The mail of a personal mailbox (messages, body, attachments, quarantine) is now readable by its owner only, not by admins; admins still see the account metadata and manage shared mailboxes. The owner reactivates a personal IMAP mailbox in the new "My mailboxes" flow. The content-fetched event is version 3 and carries `accountId` and `ownerUserId` (null for older events). `EntityDefinition.attachedFileAccess: "record-only"` keeps the files privileged roles from reading or deleting attached files, and `createDefaultGuard` takes the matching fourth parameter. `SendMailFromAccountContext.dispatch` is query-only. A live list now resyncs on every stream open and an infinity list adopts a refresh that lands during its first load.
  
  <!-- kumiko-changes
  feature: inbound-mail-foundation
  type: breaking
  title: Personal mail is private to its owner, roles are configurable
  detail: Admins no longer read messages, bodies, attachments or quarantine of a personal mailbox; list-accounts still shows them the account without counts. The screens and the IMAP handlers are factories (createMailAccountListScreen, createImapConnectScreen and others) taking the resolved roles instead of constants. The content-fetched event is version 3 with accountId and ownerUserId. createDefaultGuard has a fourth parameter recordOnlyEntityTypes; for those entity types the files privilegedRoles no longer read or delete attached files (shared mailboxes included), only the uploader and readers of the record do. The OAuth connect route answers 403 mail_role_required to callers without a mail role.
  migration: |
    Apps that import mailAccountListScreen, mailAccountEditScreen, mailAccountSenderCheckScreen, myMailAccountListScreen, mailQuarantineScreen, imapConnectScreen or imapReconnectScreen call the matching create*Screen factory with resolveInboundMailRoles(). Apps with their own roles pass { userRoles, adminRoles } to createInboundMailFoundationFeature and the same options to createInboundProviderImapFeature. Callers of createDefaultGuard pass a Set of record-only entity types as fourth argument. Code that read personal mail as an admin must run as the owner; the nullable accountId and ownerUserId on content-fetched events need no action.
  -->
- 9c4e277: FloatingPanel keeps at least 16px to every viewport edge, and a panel docked to the right or bottom edge keeps its distance to that edge when the window changes size.
  
  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: Floating panel keeps its distance to the window edge
  detail: Moving, resizing and window resizes clamp the panel 16px inside the viewport instead of at the border. On a window resize the panel keeps its gap to the nearer horizontal and vertical edge, so a bottom-right panel no longer sticks to the right border when the window narrows. Stored geometry stays valid and is only clamped again.
  -->
- 9c4e277: The renderer imports Radix from the `radix-ui` meta package only, so the renderer resolves a single copy of `react-dismissable-layer` in this repo. Two copies broke outside-click and Escape handling of stacked layers.
  
  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: One copy of Radix dismissable layers
  detail: Dialog, Popover, DropdownMenu and Toast now come from the radix-ui package instead of the single @radix-ui/react-* packages, which dropped nine direct dependencies. A root override pins @radix-ui/react-dialog to 1.3.1 because cmdk would otherwise pull an older dialog with its own react-dismissable-layer. Apps that import @radix-ui/react-* themselves, or add cmdk, should align their own lockfile to one react-dialog version.
  -->
- Updated dependencies [6effc06]
- Updated dependencies [307f9cb]
- Updated dependencies [6831978]
- Updated dependencies [a91f814]
- Updated dependencies [9638cd4]
- Updated dependencies [9c4e277]
- Updated dependencies [d24b405]
- Updated dependencies [eecf6fa]
- Updated dependencies [9638cd4]
- Updated dependencies [a91f814]
  - @cosmicdrift/kumiko-framework@0.394.0
  - @cosmicdrift/kumiko-types@0.394.0

## 0.393.0

### Patch Changes

- @cosmicdrift/kumiko-framework@0.393.0
  - @cosmicdrift/kumiko-types@0.393.0

## 0.392.2

### Patch Changes

- Updated dependencies [970a751]
  - @cosmicdrift/kumiko-framework@0.392.2
  - @cosmicdrift/kumiko-types@0.392.2

## 0.392.1

### Patch Changes

- 1ded969: A list section with a description and only toolbar actions (for example a create button) shows both in one row: description left, actions right, wrapping below the text on narrow widths. Section headers wrap their actions the same way. The cap cards "view all" link uses the primary link style.
  
  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: List descriptions sit beside the toolbar actions
  detail: A description plus a toolbar with only end content (no search, no facets) renders as one row with the actions on the right, in embedded and full-height lists. Before, a full-height list put the description under the create button. With search or facets the layout is unchanged. Section header actions wrap below the title on narrow widths.
  -->
  
  <!-- kumiko-changes
  feature: cap-overview
  type: fix
  title: Cap cards "view all" link uses the primary link style
  detail: The link under the cap cards no longer renders in muted grey; it uses the default link variant like other text links.
  -->
- @cosmicdrift/kumiko-framework@0.392.1
  - @cosmicdrift/kumiko-types@0.392.1

## 0.392.0

### Minor Changes

- 3cfb343: Closes four gaps in plain framework screens. The projectionDetail header badge shows the translated status, the shell title follows the active workspace, cap-overview formats amounts by unit and says "Not included" for a limit of 0, and admin-shell can drop its tenant overview.
  
  <!-- kumiko-changes
  feature: types
  type: improvement
  title: RecordHeaderSpec takes statusFormat
  detail: header.statusFormat is a FormatSpec for the header badge text, typically enumOption with a keyPrefix. The badge tone still resolves on the raw status value.
  -->
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: The projectionDetail header badge shows the translated status
  detail: The header badge formats its text with header.statusFormat. Without it, the badge reuses the layout renderer of the status field when that is enumOption or i18nText, so header and body show the same text. Without either, the raw value is shown as before. The tone keeps resolving on the raw value.
  -->
  
  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: The shell header title follows the active workspace
  detail: When two navs point at the same screen, the breadcrumb now takes the label of the nav the sidebar shows for the active workspace. Before, the first nav in the app won, so the title could differ from the sidebar entry. Without a matching nav in the workspace, the old lookup applies.
  -->
  
  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: The boot validator checks header.statusFormat
  detail: A projectionDetail screen with header.statusFormat but without header.status fails boot, because there is no badge to format.
  -->
  
  <!-- kumiko-changes
  feature: cap-overview
  type: improvement
  title: Cap amounts follow their unit and a limit of 0 reads "Not included"
  detail: Values with unit "mb" show as MB, GB or TB (base 1024), count and tokens use the locale's digit grouping. A limit of 0 or less shows "Not included" instead of a 0 bar, also when nothing is measured. caps:usage rows and the tenant-caps list cells now carry the unit of the cap. New key cap-overview.notIncluded in all locale packages.
  -->
  
  <!-- kumiko-changes
  feature: admin-shell
  type: improvement
  title: includeTenantOverview turns the tenant overview off
  detail: createAdminShellFeature({ includeTenantOverview: false }) registers neither the tenant overview screen nor its nav and leaves it out of the tenant workspace. The default stays true.
  -->
- 3d7f455: The paid system check run gets its own button next to "Start check", the mail probe tests the platform sender when a tenant has no own mail provider, and tenant admins can connect an IMAP mailbox from the mail account list, which can then also send replies from its own address.
  
  <!-- kumiko-changes
  feature: types
  type: improvement
  title: projectionDetail takes inlineActions
  detail: ProjectionDetailScreenDefinition.inlineActions lists action ids that stay visible buttons next to the primary action in the page header instead of folding into the "More actions" menu. Without it the header behaves as before. The phone header keeps its single icon button.
  -->
  
  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: The boot check validates inlineActions
  detail: Every id in a projectionDetail inlineActions list must name a declared action (or edit when the screen has an edit target), the same rule as primaryAction; an unknown id fails the boot.
  -->
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: The detail header keeps inlineActions as buttons
  detail: HeaderActionsBar takes inlineActionIds and renders those actions as buttons after the primary action; only the remaining actions go into the overflow menu, and no menu is shown when none remain.
  -->
  
  <!-- kumiko-changes
  feature: readiness
  type: improvement
  title: The paid run is a button next to Start check
  detail: The system check screen declares run-paid-check as an inline action, so "Test AI extraction" shows as a button beside "Start check" instead of in the "More actions" menu. It stays hidden while the app has no paid probes.
  -->
  
  <!-- kumiko-changes
  feature: channel-email
  type: improvement
  title: channel-email publishes its app transport
  detail: channel-email declares the emailAppTransport extension and registers its app transport under it; findEmailAppTransport(registry) returns that transport, or null when the app has none or does not mount channel-email.
  -->
  
  <!-- kumiko-changes
  feature: mail-foundation
  type: improvement
  title: The mail probe tests the platform sender
  detail: A tenant without its own mail provider now gets the test mail through the channel-email app transport, the sender its tenant-transport notifications fall back to. The probe reports mail-foundation.probe.send-test-mail.platform-accepted on success and mail-foundation.probe.platform-send-rejected when the platform server rejects it; it is skipped only when neither an own provider nor an app transport exists, and mail-foundation.probe.not-configured now reads "No email sending set up". New keys in all locale packages.
  -->
  
  <!-- kumiko-changes
  feature: inbound-mail-foundation
  type: improvement
  title: The mail account list links to the IMAP connect form
  detail: mailAccountListScreen gets a "Connect mailbox" toolbar action that opens the screen mail-account-connect-imap. The button shows only when the app mounts inbound-provider-imap, which registers that screen. The Systemcheck fix link for inbound mail now leads to a list where a mailbox can be added.
  -->
  
  <!-- kumiko-changes
  feature: inbound-provider-imap
  type: improvement
  title: IMAP mailboxes can be connected from a form
  detail: The new write handler inbound-provider-imap:write:connect-mailbox (TenantAdmin, SystemAdmin, not exposed to the agent, 10 calls per tenant in 10 minutes) checks the IMAP login before the transaction, then creates a shared mail account and stores host, port, user and password in its credential secret in the same transaction. It always connects with implicit TLS (default port 993); there is no plaintext option, and a secure:false in the payload is ignored. A failed check stores nothing and answers with one of four texts: host not reachable or not allowed, login rejected, TLS failed, no connection. The form screen mail-account-connect-imap has a masked password field and no TLS toggle. New keys in all locale packages.
  -->
  
  <!-- kumiko-changes
  feature: inbound-mail-foundation
  type: improvement
  title: Apps can send from a connected mailbox
  detail: The provider contract gets an optional send(ctx, account, message). The new server function sendMailFromAccount(ctx, { accountId, message }) is called from an app's own write handler and sends through the provider of the mailbox, with the mailbox address as From and In-Reply-To and References for replies. It returns WriteResult<{ messageIdHeader }>; failures are typed UnprocessableErrors with the reasons mail_send_not_configured, mail_send_login_rejected, mail_send_server_unreachable, mail_send_rejected and mail_send_invalid_message (i18n keys inboundMail.send.errors.*). A missing, disconnected or someone else's personal mailbox answers not found. There is no fallback to the app sender. New exports: sendMailFromAccount, MAIL_SEND_ERRORS, outboundMailMessageSchema, OutboundMailMessage, OutboundMailSent, MailSendNotConfiguredError, MailSendRejectedError. New keys in all locale packages.
  -->
  
  <!-- kumiko-changes
  feature: inbound-provider-imap
  type: improvement
  title: IMAP mailboxes send over their own SMTP server
  detail: The connect form gets an optional field "Outgoing server (SMTP)". Left empty, the IMAP host is used, with smtp. in place of a leading imap.. connect-mailbox now also checks the SMTP login on port 465 (implicit TLS, same user and password, same host guard) and answers a failure with its own text ("Receiving works, but sending does not: ..."). The credential document gains smtpHost and smtpPort (default 465). The provider implements send: it sends over SMTP with From = the mailbox address and display name, then stores the same message in the sent folder (special use \Sent, else Sent, Gesendet or INBOX.Sent); a failed copy is only logged. Accounts stored without smtpHost answer mail_send_not_configured. New keys in all locale packages.
  -->
  
  <!-- kumiko-changes
  feature: foundation-shared
  type: improvement
  title: sanitizeMailDisplayName is shared
  detail: The display-name sanitizer from channel-email moved to foundation-shared as sanitizeMailDisplayName, so the IMAP sender uses the same rule. No behavior change.
  -->
- c22ca75: Follow-ups to the system check. ProbeTextKeys is part of the readiness entry, the paid hint names the button, the search probe has its own failure text, and the latest run says why it is empty.
  
  <!-- kumiko-changes
  feature: readiness
  type: improvement
  title: The readiness entry exports ProbeTextKeys
  detail: ProbeTextKeys comes from @cosmicdrift/kumiko-bundled-features/readiness next to ReadinessQueries and ReadinessWrites, so apps can name probe texts without a deep import.
  -->
  
  <!-- kumiko-changes
  feature: readiness
  type: improvement
  title: The paid probe hint names the button
  detail: readiness.probe.paid-not-requested now reads "Only via “Test AI extraction”" (de „Nur über „KI-Auslesen testen““), the label of the button that starts the paid run.
  -->
  
  <!-- kumiko-changes
  feature: readiness
  type: improvement
  title: The search probe fails with its own text
  detail: When the search service throws, the search probe fails with readiness.probe.search.unavailable ("The search service does not answer"). The raw error can name the search host, so it goes only to the server log. New key in all locale packages.
  -->
  
  <!-- kumiko-changes
  feature: readiness
  type: improvement
  title: An empty latest run says why it is empty
  detail: The latest results and the run detail show "The check is running. Results appear when it is done." while a run is running and "There is nothing to check for this tenant." when a finished run has no rows the caller may see, and "The run was stopped before it returned results." for an abandoned run. Without a run the old text stays. New keys readiness.screen.latest.running, readiness.screen.latest.nothing-to-check and readiness.screen.latest.abandoned in all locale packages.
  -->
  
  <!-- kumiko-changes
  feature: types
  type: improvement
  title: relatedList emptyState takes variants
  detail: EditRelatedListSection.emptyState is a RelatedListEmptyStateSpec. Its optional variants list pairs a FieldCondition on the parent record with a title and description; the first matching variant replaces the default text, the action stays.
  -->
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: The relatedList empty state follows the parent record
  detail: RelatedListSection evaluates emptyState.variants against the parent record and shows the first matching text. The headless view model translates the variant texts.
  -->
  
  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: The i18n boot check covers emptyState variants
  detail: Title and description keys of relatedList emptyState variants count as required surface keys, so a missing translation fails the boot check.
  -->
- 05c9bef: Closes gaps in declarative screens. A drawer-hosted actionForm follows its `redirect`, `useQuery({ live: true })` listens on the handler's `liveEntities`, relatedList drawer and writeHandler toolbar actions take `params` from the parent record, a projectionDetail `visibleWhen` can pass the route id to its query, and option tones gain `critical` and `accent`. Custom dashboard panels accept static `params`, and the cap-overview CapCardsPanel uses them to limit its cards via `capKeys`, with a remaining-amount line per card and a link to the full usage screen. The locale packages add the new card strings.
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: A drawer-hosted actionForm follows its redirect
  detail: After a successful submit the drawer closes, the host refetches, and a declared redirect then navigates like on the full page, without returnTo. A redirect that points at the screen the drawer sits on (no record id, no tab) does not navigate, so filters and scroll position stay. Behavior change: before, a drawer ignored redirect.
  -->
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: Live queries follow the handler's liveEntities
  detail: useQuery({ live: true }) and InfinityList refetch on signals for the entity in the query name and for every entity the query handler declares in liveEntities, in both the declared and the kebab-case form. The app schema carries them per feature as queryLiveEntities, and a tenant feature toggle strips them with the feature. A query that reads a second entity no longer needs a name under that entity to stay live.
  -->
  
  <!-- kumiko-changes
  feature: types
  type: improvement
  title: relatedList drawer and writeHandler toolbar actions take params
  detail: RelatedListToolbarAction kind "drawer" and kind "writeHandler" accept params as a RowFieldExtractor evaluated against the parent record, for example params with map appId to id. A drawer gets the values as prefill, a writeHandler merges them over its static payload with the extracted values winning. Without a parent record the action stays hidden.
  -->
  
  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: projectionDetail visibleWhen can pass the route id
  detail: A screen-level visibleWhen takes idParam on projectionDetail. The gate then queries with the route id under that key, and boot accepts a visibleWhen query that requires exactly that input. Without idParam the empty-payload rule stays, and idParam on another screen type fails boot. A failing gate query, such as a 403 for a downgraded tenant, shows the fallback or the standard notice instead of the screen.
  -->
  
  <!-- kumiko-changes
  feature: types
  type: improvement
  title: Option tones gain critical and accent
  detail: SelectOptionTone is now ok, warn, bad, critical, accent or neutral, for select optionTones, enumOption tones, relatedList rowTone and projectionDetail header.statusTones. critical and accent reuse the StatusBadge colors (status-critical and the primary brand color), neutral stays muted. An informative state such as "Ready" can use accent instead of a custom cell.
  -->
  
  <!-- kumiko-changes
  feature: types
  type: improvement
  title: Custom dashboard panels accept static params
  detail: A dashboard panel of kind custom takes params, static values laid over the screen's filterParams for its component. The panel wins when a filter uses the same name. Without params nothing changes.
  -->
  
  <!-- kumiko-changes
  feature: cap-overview
  type: improvement
  title: CapCardsPanel can be limited to specific cap keys via params.capKeys
  detail: A custom dashboard panel with params capKeys as a list of cap ids shows only those cards, in the order of the capsUsage query. Anything other than a list of strings means no limit, and capKeys is not sent to the server. Each limited cap card also shows how much is left (or that nothing is), next to the percent chip, and a limited panel adds a link to the full usage screen.
  -->

### Patch Changes

- e92277d: The renderer e2e Playwright config and the demo dev bootstrap carry English header comments.
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: English header comments in the renderer e2e config
  detail: Comment-only change in the renderer Playwright config and the demo dev bootstrap; no runtime behavior changes.
  -->
- Updated dependencies [383b6a8]
- Updated dependencies [99eea8a]
- Updated dependencies [3cfb343]
- Updated dependencies [3d7f455]
- Updated dependencies [c22ca75]
- Updated dependencies [05c9bef]
- Updated dependencies [c639de3]
  - @cosmicdrift/kumiko-framework@0.392.0
  - @cosmicdrift/kumiko-types@0.392.0

## 0.391.1

### Patch Changes

- Updated dependencies [70ceb25]
  - @cosmicdrift/kumiko-framework@0.391.1
  - @cosmicdrift/kumiko-types@0.391.1

## 0.391.0

### Minor Changes

- c823c6f: Readiness gains live probe runs and a system-check screen. Features register probes with `r.probe`, an admin starts a run, and the screen shows the latest results and the run history. The renderer gains the building blocks the screen needs. The disable-MFA form now confirms success, and the profile can link to account security.
  
  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: r.probe registers live readiness probes with a per-probe timeout
  detail: A feature registers a probe with r.probe({ name, scope, cost, area, label, timeoutMs?, targets?, run }). scope "system" probes run only for SystemAdmins, "tenant" probes also for TenantAdmins of that tenant; cost "paid" probes run only when the caller asks for them. targets splits one probe into one result per target, such as one per mailbox. runWithTimeout from the api barrel is the shared timeout runner the readiness checks and probe runs use. A probe's context holds db, registry, obs, tz and services plus the run fields; the run job's dispatch, event emitter and escape-hatch powers stay with the job. The readiness status query still makes no network call.
  -->
  
  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: The boot validator checks enumOption tones
  detail: A list column with renderer { format: "enumOption", tones } fails boot when a tone is not one of the select-option tones.
  -->
  
  <!-- kumiko-changes
  feature: types
  type: improvement
  title: i18nText format, enumOption tones, linkScreenField, live projectionDetail and metric tiles
  detail: FormatSpec gains { format: "i18nText" } for values that are a server-built { i18nKey, i18nParams } or a plain i18n key. enumOption takes tones per option value. ListColumnSpec takes linkScreenField, the row field holding the screen QN the cell links to. ProjectionDetailScreenDefinition takes live and metricsStyle ("band" or "tiles"); MetricSpec takes tone and icon.
  -->
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: Translated text cells, toned status pills, screen links in rows and live detail screens
  detail: An i18nText cell renders the text in the user's language. An enumOption column with tones draws the translated label as a status pill. A column with linkScreenField links the cell to the screen the row names, but only when the user may open that screen. A projectionDetail with live: true refetches the record and its relatedList sections on entity events. With metricsStyle "tiles" its metrics render as the dashboard KPI tiles (StatCard), the icon chip colored by the metric's tone; like on dashboards a value of 0 keeps the neutral tone.
  -->
  
  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: No repeated screen title on detail screens, header actions as high as the header controls, embedded table description first
  detail: A projectionDetail without a record title no longer repeats the screen title above its sections when the shell header already shows it. Screen actions in the shell header are now as high as the header's own controls (h-8) instead of the toolbar height. An embedded table (one that does not fill the screen height) shows its description above its toolbar, right under the section title.
  -->
  
  <!-- kumiko-changes
  feature: readiness
  type: improvement
  title: Probe runs and the system-check screen
  detail: The new readiness:write:run-probes starts a run as a worker job; includePaid also runs paid probes. A run only writes its own probe-run events, the probes read through adapters and fixtures and never write domain data. New queries return the latest run with its summary, the run history with the starter's name, and one run with its results. Probe texts arrive as { i18nKey, i18nParams }, and failed rows carry the QN of the screen that fixes the problem; the boot validator checks that QN against the feature screens and the generated settings screens. A probe that reports itself skipped shows no duration. createReadinessFeature({ nav: { order?, parent?, workspaces? } }) adds the system-check screen to the nav (workspace apps list the workspaces, a parent's membership does not carry over): start buttons (the paid one only when paid probes exist), the latest results with a fix link on failed rows, and the history that opens each run. Standard probes cover database, cache, search, mail sending, file storage, inbound mailboxes and the PDF service.
  migration: New table read_readiness_probe_runs. Apps that mount readiness run `kumiko schema generate` and apply the migration before deploying. Without a nav option the screen stays dormant; pass createReadinessFeature({ nav: {} }) or a parent nav QN to show it.
  -->
  
  <!-- kumiko-changes
  feature: audit
  type: improvement
  title: The audit log leaves readiness probe runs to SystemAdmins
  detail: A probe run's events carry system-probe and personal-mailbox results. audit:query:list and audit:query:details now leave the probe-run stream out for every caller below SystemAdmin, also when the caller filters by that aggregate type.
  -->
  
  <!-- kumiko-changes
  feature: mail-foundation
  type: improvement
  title: Mail-sending probe
  detail: mail-foundation registers a probe that sends a short test mail through the tenant's mail transport to the user who started the check. The address is not stored in the result. A failed row names the reason (server not found, settings incomplete, mail not accepted) and links to the email sending settings; the raw error stays in the server log.
  -->
  
  <!-- kumiko-changes
  feature: file-foundation
  type: improvement
  title: File-storage probe
  detail: file-foundation registers a probe that writes, reads and deletes a probe object in the configured storage provider.
  -->
  
  <!-- kumiko-changes
  feature: inbound-mail-foundation
  type: improvement
  title: Inbound-mailbox probes
  detail: inbound-mail-foundation registers a probe with one result per configured mailbox. A personal mailbox is probed only when its owner starts the run, and only its owner sees the result.
  -->
  
  <!-- kumiko-changes
  feature: renderer-puppeteer-client
  type: improvement
  title: PDF-service probe
  detail: renderer-puppeteer-client registers a probe that calls the PDF service health check. probePuppeteerService and PuppeteerStatus are exported for it.
  -->
  
  <!-- kumiko-changes
  feature: auth-mfa
  type: fix
  title: The disable-MFA form confirms success
  detail: After a successful disable the auth-mfa-disable screen shows "Two-factor authentication is now turned off." and clears the spent code. Before, the form looked unchanged. New key mfa.disable.done in all locale packages.
  -->
  
  <!-- kumiko-changes
  feature: user-profile
  type: improvement
  title: The profile can link to account security
  detail: createUserProfileFeature({ linkAccountSecurity: true }) adds a header action that opens the account-security screen, which offers MFA enable or disable by the user's status. It requires the account-security feature; the default stays off. New key profile.mfa.open in all locale packages.
  -->
- 6629d51: In an actionForm, a row with `default: true` in an `optionsQuery` result seeds an empty select field like a prefill.
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: actionForm optionsQuery selects seed the row marked default
  detail: A row of an optionsQuery result can carry default: true. In an actionForm the first such row fills an empty field as a baseline value, like a prefill, so the form stays unchanged and leaving it asks nothing; set submitPrefilled to submit the suggestion unchanged. When a sibling field changes the payload and the old value drops out of the new rows, the new default replaces it as a normal change. configEdit never pre-selects, and a set value is never replaced.
  -->

### Patch Changes

- Updated dependencies [8e6d41e]
- Updated dependencies [c823c6f]
- Updated dependencies [6629d51]
- Updated dependencies [ffe0424]
  - @cosmicdrift/kumiko-framework@0.391.0
  - @cosmicdrift/kumiko-types@0.391.0

## 0.390.1

### Patch Changes

- 8297c01: `schema apply` in the production image heals the framework tables in the runtime's row-level security mode, plus follow-ups from the 0.390 bump: rebuild timestamp drift, scoped live check in `kumiko check`, codemod and upgrade fixes, zod and mailparser security ranges.
  
  <!-- kumiko-changes
  feature: framework
  type: fix
  title: schema apply in the production image uses the runtime's row-level security mode
  detail: The app image ships only kumiko/migrations, not kumiko/schema.ts. Without the schema file `schema apply` ran with row-level security "off", so kumiko_events, kumiko_snapshots and kumiko_archived_streams were not healed and the boot of an app in "on" mode (the default) failed with "framework tables without it". Without a schema file apply now uses the same default as runProdApp. RunSchemaCliOptions takes an optional rowLevelSecurity, which wins over the schema file; the scaffolded bin/kumiko.ts passes appConfig.rowLevelSecurity, like bin/main.ts does for runProdApp. Apps that do not set rowLevelSecurity need no change. An app that sets rowLevelSecurity "off" and keeps a hand-written bin/kumiko.ts must pass rowLevelSecurity: "off" to runSchemaCli, otherwise apply enables row-level security on the framework tables and the app's "off" boot check fails.
  -->
  
  <!-- kumiko-changes
  feature: framework
  type: fix
  title: Projection rebuilds no longer report drift on timestamptz columns
  detail: Event payloads keep the microseconds of an instant, the live write stores milliseconds. A rebuild bound the payload's ISO string unchanged and wrote a different value, which the shadow diff reported as column drift. ISO instant strings bound to a timestamptz column are now truncated to milliseconds like Temporal.Instant values.
  -->
  
  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: The live row-level security check of `kumiko check` covers only the app's own tables
  detail: `schema validate` (the boot step of `kumiko check`) checks the live database when DATABASE_URL is set. On a dev database several apps share it failed on the other apps' tables. It now checks the tables kumiko/schema.ts declares plus the framework tables; tables no feature declares any more are still reported by the boot check, which runs against the app's own database. An unreachable database still fails the check.
  -->
  
  <!-- kumiko-changes
  feature: framework
  type: fix
  title: kumiko-upgrade runs the codemods of its own feature-ast install
  detail: The kumiko-upgrade bins of kumiko-cli and kumiko-dev-server now look for the codemod scripts from their own package first, so a feature-ast copy hoisted above the app (for example in a workspace parent) can no longer supply codemods of another version. runUpgradeCli takes an optional codemodResolveFrom for that; without it the search still starts at the repo root.
  -->
  
  <!-- kumiko-changes
  feature: feature-ast
  type: fix
  title: Codemods skip gitignored files, ctx-namespaces finds structural helpers across files
  detail: collectSourceFiles, used by the codemods, leaves out files the repository's .gitignore excludes, such as generated output and local worktrees. The ctx-namespaces codemod loads all files of a tsconfig project before rewriting, so a helper with a structural `{ query }` context type is migrated even when its handler caller sits in a file processed later.
  -->
  
  <!-- kumiko-changes
  feature: inbound-provider-imap
  type: fix
  title: mailparser moved to a version without known nodemailer advisories
  detail: mailparser moves to ^3.12.4, which pins nodemailer 10.2.1, so apps no longer get nodemailer 10.0.13 through it.
  -->
  
  <!-- kumiko-changes
  feature: framework
  type: fix
  title: zod range moved to ^4.6.7
  detail: All framework packages and the scaffold template require zod ^4.6.7, which fixes GHSA-MRHX-C7XC-M3W5.
  -->
- Updated dependencies [8297c01]
  - @cosmicdrift/kumiko-framework@0.390.1
  - @cosmicdrift/kumiko-types@0.390.1

## 0.390.0

### Patch Changes

- 1a7eebe: Parallel writes on one handler transaction no longer abort it, a failed verb leaves no orphan event, invalid date values are a 400, and previewOpenByDefault opens the newest file.
  
  <!-- kumiko-changes
  feature: framework
  type: fix
  title: Parallel writes in one handler no longer abort the transaction
  detail: Bun.SQL does not serialize savepoints on a transaction. A handler that started several executor writes on ctx.db with Promise.all opened overlapping savepoints, the first RELEASE also released its neighbours, and the next one aborted the whole transaction with a 500. runInSavepoint and runInSavepointIfSupported now queue savepoints per transaction (proxy runners over the same transaction share one queue, savepoints opened from inside a running one still nest), and an executor verb on a handler transaction now runs in its own savepoint: when it fails, its event append, projection and hooks roll back together, also when the handler catches the failure, so no event without projection is left behind and a rebuild replays cleanly. Postgres errors 22007 and 22008 (a date or time value the column rejects, such as 2026-02-30) now map to a 400 validation_error instead of a 500, on writes and on query filters.
  -->
  
  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: previewOpenByDefault opens the newest file
  detail: FileValueList with previewOpenByDefault (renderer format "file") now opens only the PDF preview of the newest file instead of the first one. Uploads append their FileRef id, so the newest file is the last id in fileIds.
  -->
- 4f4ec30: DataTable cards on narrow screens keep the title on one line and the row menu inside the viewport.
  
  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: DataTable card title is truncated instead of wrapping
  detail: In the mobile card layout a long title now truncates to one line with its full text on hover, and the row-actions menu no longer shrinks or leaves the viewport next to it. Before, the title wrapped over several lines and could squeeze the menu.
  -->
- 86af2d0: DataTable with resizable columns opens the row on a click in the leftover width, and its resize grips no longer collide with column names in getByLabel.
  
  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: DataTable resizing: row click in the leftover width, grip named by title
  detail: With column sizing the actions column absorbs the leftover width, and its cell swallowed every click, so a click on the free area to the right of the last column did not open the row. Only clicks from inside the cell (buttons, menus) stop now; a click on the empty cell reaches the row. The resize grips carry their text as title instead of aria-label, so getByLabel on a column name no longer matches the grip of every column. The accessible name stays, getByRole("separator", { name }) keeps working.
  -->
- 4b36bd9: The complexity guard now scans .tsx files with the same hard cap of 40 as .ts.
  
  <!-- kumiko-changes
  feature: guards
  type: improvement
  title: Complexity guard covers .tsx with the hard cap of 40
  detail: The Complexity Check scans .tsx files next to .ts (.test.tsx stays excluded), and conditional JSX counts as a branch. A .tsx function above complexity 40 fails in the repo's own files, regardless of baseline or complexity-budget tag.
  migration: Run `kumiko-guards guards --write-baseline --guard="Complexity Check"` once on the bump to freeze the .tsx hotspots between 15 and 40, and split every .tsx function above 40 before the bump; the complexity-budget tag and the baseline do not cover it. Measured on 2026-10-23 (function, complexity / lines): offlot-app ComposerWorkspace 129/597 (campaign-composer-screen.tsx) and ComposerPostText 47/289 (composer-post-drawer.tsx); kumiko-enterprise AgentPanelBody 74/634 (agent-panel-body.tsx); phronexsis WorkbenchDashboardScreen 64/653 (workbench-dashboard-screen.tsx); money-horse CreditCalculatorScreen 60/468 (credit-calculator-screen.tsx); solon CockpitDetail 58/462 (inbox-cockpit-screen.tsx). publicstatus, show-pony, kumiko-studio and kumiko-platform have no .tsx function above 40.
  -->
  
  <!-- kumiko-changes
  feature: document-designer
  type: improvement
  title: PDF editor actions drop unreachable null checks
  detail: generatePdf, printOnce and the save path of the PDF template editor no longer check for a missing editor state; the editor only builds its actions once the state is loaded, and the type already excludes null. A new test pins the publishSystem path for a SystemAdmin who holds a clean tenant template.
  -->
  
  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: One tiptap range across the framework packages
  detail: bundled-features pinned @tiptap/* exactly to 3.31.3 while the renderer asked for ^3.30.5. Apps resolved the renderer's range to a newer patch and kept the exact pin next to it, so their lockfiles held two @tiptap/core and @tiptap/react instances (core 3.31.3 and 3.31.4 in offlot-app, money-horse, publicstatus, phronexsis, show-pony and kumiko-enterprise). Both packages now declare ^3.31.3 for every @tiptap/* dependency, so one resolved version satisfies both; the framework lockfile still resolves 3.31.3.
  -->
- 54cda5b: Integration tests seed event-sourced rows through the event store and reset event-sourced tables together with the events table.
  
  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: Tests seed and reset event-sourced tables through the event store
  detail: Seeds of user, membership, tenant and other entity rows use seedRowViaEventStore instead of seedRow, so their created events exist. Setup and teardown hooks in the integration tests clear event-sourced tables through resetTestTables instead of raw DELETE statements, and clear the events table in the same call, so a test no longer starts with events whose projection rows are gone. Nothing changes for apps; the packages are only republished.
  -->
- a08fc93: Split DefaultInput, renderInput and RenderField into table-driven dispatchers with small per-kind renderers.
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: Table-driven field and input dispatch
  detail: DefaultInput, renderInput, RenderField and the read-only field text dispatch over tables, and ReferenceInput keeps its query and create state in one hook. Rendered markup and behavior are unchanged.
  -->
- 78654fd: Split the list and detail components into hooks and render functions.
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: Split list and detail screens into hooks and render functions
  detail: RenderList, ProjectionListBody and ProjectionDetailBody compose focused hooks and render functions for search, columns, toolbar, queries, actions, header and states. Rendered markup and behavior are unchanged.
  -->
- c64181f: Split RenderEdit into state hooks, a submit pipeline and per-kind section renderers.
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: Split RenderEdit into hooks and per-kind section renderers
  detail: RenderEdit composes focused hooks and builders for state, form, draft, wizard navigation and submit, and renders sections through per-kind functions. Rendered markup and behavior are unchanged.
  -->
- 1d392a4: Split the web StackedAreaChart into hooks and render functions.
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: Split web StackedAreaChart into hooks and render functions
  detail: StackedAreaChart composes window and tooltip hooks with geometry builders and render functions for the plot, tooltip, brush and chrome. Rendered markup and behavior are unchanged.
  -->
- 5d38d3c: Split the web dashboard, form footer, drawer and data table into hooks and render functions.
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: Split web dashboard, form footer, drawer and data table into hooks and render functions
  detail: WebDashboardBody, FormFooter, Drawer and DefaultDataTable compose focused hooks and render functions for screen state, header, visibility gates, panel tiles, sticky footer rows, drawer resizing, table state, toolbar, table rows and card views. Rendered markup and behavior are unchanged.
  -->
- Updated dependencies [1a7eebe]
- Updated dependencies [5d7dfe1]
- Updated dependencies [a01d30a]
- Updated dependencies [454b49d]
- Updated dependencies [21b70ba]
- Updated dependencies [be576a7]
- Updated dependencies [5ee91c6]
- Updated dependencies [febcd93]
- Updated dependencies [abef0e6]
- Updated dependencies [01a611f]
- Updated dependencies [c2fd4b3]
- Updated dependencies [3131c5c]
- Updated dependencies [8d06990]
- Updated dependencies [c2fd4b3]
- Updated dependencies [6d20414]
- Updated dependencies [f6d230f]
- Updated dependencies [e0e2dfe]
- Updated dependencies [22f9f23]
- Updated dependencies [6c1151a]
- Updated dependencies [54cda5b]
- Updated dependencies [9e6de88]
  - @cosmicdrift/kumiko-framework@0.390.0
  - @cosmicdrift/kumiko-types@0.390.0

## 0.389.0

### Minor Changes

- ac00e8a: List screens get a `table` block: remembered filter, search and sort per user, a reset-all button, a column picker with reordering, and a comfortable or compact row density.
  
  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: table block on entityList, projectionList and relatedList
  detail: The new optional table block (rememberState, resetAll, columnPicker, density with default and userChoice) is validated at boot; unknown keys, hidden columns without columnPicker and invalid density values are rejected. Columns accept hidden: true. Remembered state lives in sessionStorage per tenant and user and is cleared on logout or identity change.
  -->
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: DataTable view menu, remembered list state and compact density
  detail: Lists with a table block show a view menu (columns, density, reset view) and a reset-all button. Remembered query parameters are copied into the URL once; links with explicit parameters win. Compact density uses 32px rows with 4px cell padding. New keys kumiko.list.reset-all and kumiko.list.view.* in all locale packages.
  -->
  
  <!-- kumiko-changes
  feature: auth-email-password
  type: improvement
  title: CurrentUser carries tenantId, logout clears remembered list state
  detail: The session CurrentUser has an optional tenantId used to scope remembered list state; logout removes all kumiko.list.* storage entries.
  -->
- 7ca1a98: The list `table` block gets `pinning`, `resizing` and `keyboardNavigation`, and columns get `pinned`, `width` and `minWidth`. This release carries the types, the boot validation, the remembered view state and the texts.
  
  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: table.pinning, table.resizing and table.keyboardNavigation, column pinned, width and minWidth
  detail: The boot validator rejects pinned without table.pinning, a pinned value other than left or right, width or minWidth without table.resizing, values that are not finite numbers above 0, and a minWidth above the width.
  -->
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: remembered column pins and widths in the list view state
  detail: useListTable passes pins, widths, minWidths and keyboardNavigation to the DataTable view options. Pins and widths live in the list-state store next to columns and density; a saved pin set replaces the schema pins, so a user can release a pinned column. New keys kumiko.list.view.pinning, kumiko.list.view.pin-left, kumiko.list.view.pin-right and kumiko.list.column.resize in all locale packages.
  -->
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: DataTable resize grip, pinned focus ring and bounded widths
  detail: Column widths stay between minWidth and 2000 px, also when read back from the session. The resize grip shows on header hover and focus and carries aria-valuenow, aria-valuemin and aria-valuemax. Pinned and actions cells repeat the keyboard focus ring, and a pressed pin button is highlighted.
  -->
- 95b16ff: Lists group on the server with `table.grouping`, show a footer row with `table.totals` and filter number fields with a from/to range facet.
  
  <!-- kumiko-changes
  feature: framework
  type: breaking
  title: Money list aggregates answer one value per currency
  detail: A sum, avg, min or max measure over a money field in a list aggregate now answers [{ currency, value }] with value in minor units, one entry per currency in the matching rows, and never adds amounts of different currencies. Before, it answered one plain number over all currencies.
  migration: code reading measures of a money field from a list aggregate answer (executor.aggregate, answerListAggregate or the list query with aggregate) reads an array of { currency, value } instead of a number; take the entry of the wanted currency, value stays in minor units
  -->
  
  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: table.grouping, table.totals and range facets validated at boot
  detail: The table block takes grouping ({ field, label?, labels?, collapsedWhen?, userChoice?, fields? }) and totals ([{ field, kind }]). The boot validator checks the fields against the entity or the columns, rejects measures a field type cannot carry and requires the list query to accept aggregate (entityListSchema does; hand-written queries answer it with answerListAggregate). facets.<field>.display "range" needs a filterable number, decimal, money or bigInt field.
  -->
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: Server-side groups, totals row and number range facet in the DataTable
  detail: With table.grouping the groups load via one aggregate query; each open group near the viewport loads its rows with the list query plus a group filter, page by page with "Load more", at most four groups at once, a collapsed group sends no query. Headers show the server count and measures, the global pager gives way in both pagination modes, and the view menu offers "Group by" with userChoice. table.totals renders a live footer row over the filters and search. A range facet shows from/to inputs, keeps <screenId>.f.<field>.min/.max in the URL and sends gte/lte filters, money in minor units. Infinite lists now also start over when a facet changes. New keys kumiko.list.group.*, kumiko.list.measure.*, kumiko.list.totals.label, kumiko.list.range.* and kumiko.list.notice.* in all locale packages.
  -->
- 1b8c7ba: Lists get `bulkActions`: row checkboxes, a selection bar and a run that calls a writeHandler row action once per selected row.
  
  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: bulkActions on entityList, projectionList and relatedList
  detail: Each entry is { id, rowAction, confirm? } and points at a writeHandler entry of the same screen's rowActions. The boot validator rejects unknown keys, a non-kebab or duplicate id, an unknown rowAction and a rowAction of kind clientAction, navigate or drawer.
  -->
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: DataTable row selection and bulk run
  detail: With bulkActions the table gets a checkbox column, a header checkbox for the loaded rows (at most 100), a checkbox per card and a bar with "n selected" and the actions. A run sends one /api/write per row, at most 4 at a time; rows hidden by the row action's visible are skipped. Cancel stops new writes. A banner shows succeeded, failed, skipped and not run; failed and not-run rows stay selected and the list reloads. With table.keyboardNavigation, Space toggles the focused row. New keys kumiko.list.bulk.* in all locale packages.
  -->
  
  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: entityList writeHandler row actions keep display
  detail: entityList built its writeHandler row actions inline and dropped display; it now uses the same builder as projection and related lists.
  -->
- 7b3c3c0: Lists with `table.export` get an Export button that downloads the filtered list as an XLSX file.
  
  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: XLSX export for entityList and projectionList via table.export
  detail: The new table.export block ({ xlsx: true, maxRows? }) is validated at boot and is only accepted on entityList and projectionList. POST /api/export/xlsx runs the list query again with the caller's session, pages through the whole filtered list and answers 413 above maxRows (default 10000, hard cap 100000). Encrypted, sensitive, write-only and unreadable fields and virtual columns are left out of the sheet. Reference columns export the label of the target (joined with commas for multiple references), not the id. Timestamp cells use the browser time zone sent with the request, else the profile zone, else UTC. Personal access tokens are rejected. A projectionList query must honor offset or return nextCursor. Adds the write-excel-file dependency.
  -->
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: Export button in the DataTable toolbar
  detail: Lists with table.export show an Export button next to the view menu. It exports the current search, sort and facets with the visible columns in their order and shows a hint when the list exceeds the row limit. New keys kumiko.list.export, kumiko.list.export-busy, kumiko.list.export-too-many and kumiko.list.export-failed in all locale packages.
  -->
- ffbb25e: Lists put every primary toolbar action into the page header, and file lists can open the first PDF preview by default.
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: All primary toolbar actions move into the list page header
  detail: Previously at most one primary toolbar action was promoted, and only when the list had no create button. Now every primary action without a confirm dialog sits in the page header, left of the create button (which stays rightmost), in declaration order. Promoted actions no longer appear in the list toolbar. On phones they become entries of the header overflow menu when a create button is present, so the create button keeps its place.
  -->
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: renderer { format: "file", previewOpenByDefault: true } opens the first PDF preview
  detail: FileValueList takes a previewOpenByDefault prop, set declaratively through the file renderer spec, so the inline preview of the first file starts open. The preview is only mounted for PDFs. Without the option the toggle behaves as before.
  -->
- ad0c891: Related lists and expandable rows group through `table.grouping` on the server path; the client-side `groupBy` is gone.
  
  <!-- kumiko-changes
  feature: framework
  type: breaking
  title: relatedList groupBy replaced by table.grouping
  detail: The groupBy key on a relatedList section and an entityList expandableRow is removed together with the RelatedListGroupBy type. Both group through table.grouping ({ field, label?, labels?, collapsedWhen? }): groups, counts and header measures come from one aggregate query over all matching rows instead of the loaded page, and each open group loads its own rows. An expandableRow takes only table.grouping with a fixed field; userChoice, fields and every other table option stay boot errors there. The boot validator reports a leftover groupBy with a pointer to table.grouping. ExpandableRowGrouping is the new type of an expandableRow's grouping.
  migration: move groupBy { field, collapsedWhen, label, labels } to table: { grouping: { field, collapsedWhen, label, labels } }; the bound query must accept aggregate (entityListSchema does, a hand-written query answers it with answerListAggregate). dateField and the {lastDate} placeholder have no replacement on an expandableRow, where totals stay off; on a relatedList a max measure in table.totals shows the latest date. Every group now gets a header: a group without label or labels entry shows its value instead of rendering headerless.
  -->
  
  <!-- kumiko-changes
  feature: renderer
  type: breaking
  title: DataTable rowGrouping removed
  detail: The client-side rowGrouping prop and the DataTableRowGrouping type are removed from the DataTable contract; grouping runs only through serverGroups. A custom DataTable primitive drops its rowGrouping handling.
  migration: delete rowGrouping from custom DataTable primitives and their callers; group lists through table.grouping on the screen
  -->
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: Totals row keeps its leading cells pinned
  detail: With pinned columns, the empty totals cells under the checkbox and expand columns stick to the left like the cells above them, and the cell under the actions column sticks to the right with the same background.
  -->
- 59028a5: An app mounted under a URL prefix gets working default auth pages. `createKumikoApp({ basePath })` passes the prefix to the default nav adapter and exposes it to the auth gates through the new `BasePathProvider` / `useBasePath` (plus the pure `normalizeBasePath`, `stripBasePath`, `prependBasePath`). The default auth pages gate matches `/admin/unlock-account` and friends, and the login screen's default forgot-password and unlock links carry the prefix.
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: basePath option for createKumikoApp and the auth pages
  detail: createKumikoApp accepts basePath. The default auth pages gate matches its paths below the prefix, and the login screen builds its default forgot-password and unlock hrefs with it, so mail links to /admin/unlock-account no longer end on the login screen. New exports BasePathProvider, useBasePath, normalizeBasePath, stripBasePath and prependBasePath.
  -->

### Patch Changes

- 1dc3182: The action form success message names the chosen reference record even when it lies beyond the 200-row lookup cap. The lookup asks for exactly that id (`ids` for directory sources, an `id` filter for entity list handlers) instead of scanning the capped list.
  
  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: Success message resolves reference labels by id
  detail: resolveSuccessMessageParams requests the chosen record by id, so a tenant picked in a tier-admin form with more than 200 tenants is named in the success message instead of showing its raw id. Sources that ignore both inputs keep the previous capped-list behaviour.
  -->
- ae805dd: A locked screen whose fallback is itself locked now heads the page with the screen that finally renders, not with the locked intermediate one. Only the outermost locked gate mounts the header; nested gates report their stand-in to it.
  
  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: Locked fallback chains show the rendered screen in the header
  detail: When a screen with visibleWhen falls back to another screen that is locked too, the page header and breadcrumb now name the screen that actually renders instead of the locked intermediate fallback.
  -->
- 6eb3960: A configEdit form with secret-backed fields no longer turns into an error banner when the viewer may not list secrets. On `access_denied` from `secrets:query:list` the secret fields are hidden and the config fields stay editable and saveable; other secrets failures still show the banner.
  
  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: Provider forms stay usable without secrets access
  detail: The merged provider form (config keys plus secrets) previously showed only an error banner if the viewer was denied the secrets list. Now the secret fields are left out and host, port, sender and provider choice can still be saved.
  -->
- ae66401: A PDF preview that is still mounted keeps its document alive. The bounded document cache now counts users per entry and only evicts and destroys entries nobody holds, so a list with five or more PDFs no longer blanks the first preview.
  
  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: PDF previews keep their document while mounted
  detail: createBoundedLoadCache now returns { load, retain }. PdfPreview retains its document while mounted, and the cache evicts only unused entries, so a fifth document no longer destroys one that is still rendered.
  -->
- 59028a5: Leaving a dirty form via browser Back or Forward no longer writes the target URL twice into the history. A confirmed leave steps back with `history.back()` instead of `replaceState`, and a second Back or Forward while the dialog is open is undone instead of stacking another entry or replacing the open request.
  
  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: Leave guard keeps the history clean on Back and Forward
  detail: Confirming the leave dialog after a browser Back or Forward now uses history.back(), so the target is no longer duplicated in the history stack. Popstate events that arrive while a leave request is open restore the URL and leave the open dialog untouched.
  -->
- c37831d: A renderer test fixture for denied secrets access types its config fields directly instead of casting them.
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: secrets-denied test fixture without a cast
  detail: The fixture's field map already fits the annotated ConfigEditScreenDefinition, so the cast and its marker are gone. No runtime change.
  -->
- Updated dependencies [47ba075]
- Updated dependencies [1b3a297]
- Updated dependencies [ed98312]
- Updated dependencies [c16fa0c]
- Updated dependencies [ac00e8a]
- Updated dependencies [7ca1a98]
- Updated dependencies [95b16ff]
- Updated dependencies [1b8c7ba]
- Updated dependencies [7b3c3c0]
- Updated dependencies [e2211ac]
- Updated dependencies [641f268]
- Updated dependencies [ffbb25e]
- Updated dependencies [641f268]
- Updated dependencies [ad0c891]
- Updated dependencies [947470b]
- Updated dependencies [dd5fd28]
- Updated dependencies [a50674e]
- Updated dependencies [53e2a0e]
- Updated dependencies [ab1ca17]
- Updated dependencies [5b72552]
- Updated dependencies [768a67e]
- Updated dependencies [a407a3c]
- Updated dependencies [d8f9c73]
- Updated dependencies [91fb415]
- Updated dependencies [8628ea3]
- Updated dependencies [9253635]
- Updated dependencies [a50674e]
- Updated dependencies [5b707a6]
- Updated dependencies [cee9e32]
- Updated dependencies [aa83c70]
- Updated dependencies [a50674e]
- Updated dependencies [80399a2]
- Updated dependencies [a50674e]
- Updated dependencies [ff84ee4]
- Updated dependencies [2602c62]
- Updated dependencies [2602c62]
- Updated dependencies [2602c62]
- Updated dependencies [2602c62]
- Updated dependencies [2602c62]
- Updated dependencies [2602c62]
- Updated dependencies [8449190]
- Updated dependencies [080c5e7]
- Updated dependencies [76c95ae]
  - @cosmicdrift/kumiko-framework@0.389.0
  - @cosmicdrift/kumiko-types@0.389.0

## 0.388.0

### Minor Changes

- 453b3f0: Six-cell one-time code input for the MFA screens: autofocus, auto-submit on the last digit in login and setup, and a recovery-code switch in verify, disable and regenerate.
  
  <!-- kumiko-changes
  feature: renderer
  type: breaking
  title: Input gets kind "code" and autoFocus on kind "text"
  detail: Input has a new kind "code" (length, onComplete, autoFocus, autoComplete defaulting to one-time-code), a single real input shown as separate cells; onComplete fires once when input, paste or autofill reaches full length and the value holds digits only. kind "text" gains autoFocus.
  migration: custom Input implementations (PrimitivesProvider override) with an exhaustive switch over props.kind need a case "code"; delegating to DefaultInput from @cosmicdrift/kumiko-renderer/web is enough
  -->
  
  <!-- kumiko-changes
  feature: auth-mfa
  type: improvement
  title: Six-cell code input, autofocus, auto-submit and recovery switch
  detail: The MFA login, setup, disable and regenerate screens use the six-cell code input with autofocus. Login and setup submit automatically on the sixth digit; disable and regenerate keep the explicit confirm button. Verify, disable and regenerate can switch to a recovery-code field. New keys auth.mfa.verify.useRecoveryCode, useAuthenticatorCode, recoveryCode and recoverySubtitle in all locale packages; auth.mfa.disable.code now names the authenticator code only.
  -->
- 1425622: Dodo Payments as a subscription provider, and billing-foundation offers several providers side by side.
  
  <!-- kumiko-changes
  feature: subscription-dodo
  type: improvement
  title: New subscription provider for Dodo Payments
  detail: createSubscriptionDodoFeature() registers the "dodo" subscription provider (Merchant of Record). It verifies Standard Webhooks signatures, maps Dodo events to the foundation events, creates hosted checkouts and portal sessions, and switches plans in the app through previewPlanSwitch and applyPlanSwitch. Config keys are api-key, webhook-secret, billing-live and environment. Plan switches need a Product Collection in Dodo.
  -->
  
  <!-- kumiko-changes
  feature: subscription-dodo
  type: improvement
  title: dodoEnvSchema declares the Dodo product id slots
  detail: dodoEnvSchema({ prices: ["PRO"] }) adds one optional DODO_PRODUCT_PRO slot per plan next to the API key and webhook key, and checks the pdt_ prefix. It is the counterpart to stripeEnvSchema.
  -->
  
  <!-- kumiko-changes
  feature: billing-foundation
  type: improvement
  title: Several subscription providers in one catalog
  detail: The billing-plans query returns providers (name, displayName, plans, note) when more than one provider is offered, and start-plan-checkout takes providerName. consumerProtection.providerTexts overrides checkoutNote and vatNote per provider, and the consent record carries providerName. switch-plan always uses the provider of the existing subscription.
  -->
  
  <!-- kumiko-changes
  feature: billing-foundation
  type: improvement
  title: In-app plan switch with a preview and consent
  detail: A provider plugin that implements previewPlanSwitch and applyPlanSwitch switches plans without a hosted portal. The new plan-switch-preview query returns the proration, the billing-plans result carries inAppPlanSwitch, and the panel shows PlanSwitchConfirmDialog with the withdrawal consent checkboxes. The confirmation mail is sent when the plan_changed webhook arrives with the consent id.
  -->
  
  <!-- kumiko-changes
  feature: billing-foundation
  type: breaking
  title: A catalog with several providers no longer throws an ambiguous-provider error
  detail: With more than one subscription provider mounted, billing-plans and start-plan-checkout used to throw. They now list the providers; start-plan-checkout answers with errors.providerRequired when several are offered and no providerName is given, and errors.providerNotOffered for an unknown one. Plugins have to set displayName.
  migration: Set displayName on custom subscriptionProvider plugins. Callers that send start-plan-checkout with several providers mounted must pass providerName.
  -->
  
  <!-- kumiko-changes
  feature: subscription-stripe
  type: improvement
  title: Stripe plugin has a displayName
  detail: The Stripe plugin sets displayName "Stripe", which the provider choice in the billing panel shows.
  -->
  
  <!-- kumiko-changes
  feature: server-runtime
  type: breaking
  title: billing boot option takes stripe and/or dodo
  detail: billing.stripe is now optional and billing.dodo is new (priceToTier, oneOffPriceIds). At least one is required. resolveBillingOption returns features (an array) instead of feature, and one webhook route serves every provider on stripe.webhookPath or SUBSCRIPTION_WEBHOOK_PATH. DODO_PAYMENTS_API_KEY and DODO_PAYMENTS_WEBHOOK_KEY are the env bridge.
  migration: Callers of resolveBillingOption use billing.features instead of billing.feature.
  -->
  
  <!-- kumiko-changes
  feature: locale-de
  type: improvement
  title: German strings for the provider choice and the in-app plan switch
  detail: Adds billing-foundation planSwitch.*, plans.providerChoice, plans.planSwitchRequested and the providerNotOffered and providerRequired errors.
  -->
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: ChoiceCards widget and PlanCard price prefix
  detail: ChoiceCards is a card-styled radio group (title, description, aside, native radios, keyboard operable) for exclusive choices that need more than a segment label. PlanCardPrice takes an optional prefix shown before the amount, for example "from".
  -->
  
  <!-- kumiko-changes
  feature: billing-foundation
  type: improvement
  title: Provider choice moved into the checkout dialog
  detail: The plan panel no longer shows a provider switch. Cards show the first provider's price, or the cheapest one with a "from" prefix when providers disagree. With several providers, or with consumerProtection, choosing a plan opens CheckoutConsentDialog, which now has an optional providerChoice (ChoiceCards with the checkout note and, when prices differ, the price), an optional note, and an optional consumerProtection (without it there are no checkboxes and the order carries no consent). The plan switch dialog shows the recurring price with its interval.
  -->
  
  <!-- kumiko-changes
  feature: subscription-stripe
  type: fix
  title: A malformed stored credential no longer leaks into the error
  detail: A stored api-key or webhook-secret that is not valid JSON used to raise the JSON parser's own message, which repeats the value into logs and the webhook 401 body. The error now has a fixed text and names no input. subscription-dodo behaves the same.
  -->

### Patch Changes

- f81f639: The registry checks physical-table collisions against the table name the DDL creates, so two entities of different features with the same physical table now fail at boot. `WorkerEntrypointOptions` carries `instanceId`, and `runWorkerApp` reads `KUMIKO_INSTANCE_ID` from its `envSource`. The PII and retention validator, the cascade-delete hook, `computeListViewModel`, `applyFormatSpec` and the field projection of `buildAppSchema` are rule tables with unchanged messages and order, and the remaining German dev messages are English.
  
  <!-- kumiko-changes
  feature: framework
  type: fix
  title: Physical-table collisions use the DDL table name
  detail: createRegistry compared entity tables under a feature-prefixed name that no DDL path creates, so an entity whose explicit table equals another feature's derived table name, or two entities with the same explicit table in different features, registered fine and then emitted the same CREATE TABLE twice. The check now uses the unprefixed physical name, the same as the store-table check and the migrate runner.
  migration: Apps where two entities share a physical table name fail at boot with "has physical table ... which collides with entity ...". Give one of them a different `table`.
  -->
  
  <!-- kumiko-changes
  feature: framework
  type: fix
  title: Worker entrypoint takes instanceId
  detail: WorkerEntrypointOptions now carries instanceId (moved to BaseEntrypointOptions, so the API and all-in-one options keep it) and createWorkerEntrypoint forwards it to the server. runWorkerApp reads KUMIKO_INSTANCE_ID from its envSource like runProdApp, so with KUMIKO_INSTANCE_ID set, per-instance consumers in the worker and its app.started event use the same id. Before, the worker server only saw process.env.
  -->
  
  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: PII, retention and cascade-delete rules as tables, English dev messages
  detail: validatePiiAndRetention runs one checker per rule in a fixed order, and the cascade-delete hook dispatches each relation through a table of onDelete strategies. Error and warning texts, their order, transaction boundaries and event order are unchanged. buildAppSchema forwards field properties through an ordered table, and kumiko-upgrade and the pii-personal-migration codemod run one function per step; their output is byte-identical. The dev warnings of normalizeListColumn and buildAppSchema are now English.
  -->
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: List view model and cell formats as tables
  detail: computeListViewModel resolves each column through an ordered list of resolvers and applyFormatSpec dispatches through a table of cell formatters. Output is unchanged; a format named like an Object.prototype member such as "toString" still takes the unknown-format path.
  -->
  
  <!-- kumiko-changes
  feature: dev-server
  type: improvement
  title: English buildServerBundle errors
  detail: The errors for a missing bin/main.ts and a missing bin/kumiko.ts in buildServerBundle are now English.
  -->
- ff553d1: Row actions stay on one line, edit forms keep declared columns and select width, and a system-scope configEdit reads the system level.
  
  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: Single-line row actions, stable form columns and select width, system-scope configEdit
  detail: Row actions never wrap onto a second line; the template overview lets long titles break and cuts the slug earlier so the table keeps room at 1280 px. In screen forms a section with explicitly declared columns (two or more) lays out as that many columns, and a select cell is as wide as a text cell instead of growing with its help text. A configEdit screen with scope system now reads the system level, so a SystemAdmin no longer sees the value of their own tenant row.
  -->
- 6262122: Header actions and list toolbars render every button and the search at one height, and a projectionList description keeps its distance from the page header.
  
  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: Uniform control height in page headers and list toolbars, spacing for projectionList descriptions
  detail: Buttons in the page header (create, toolbarActions, detail actions, form actions and app-added buttons such as the AI button) and in list toolbars (search, filters, secondary actions) now share one height, independent of the size a screen or app requested. A toolbarAction promoted into the page header no longer renders smaller than the standard create button. A projectionList without a toolbar no longer glues its description to the page header. The header of a CollapsibleSection ("Erweitert") has the same height as the form controls next to it.
  -->
- 5520352: Renderer robustness fixes and clearer template-reset wording in es/fr/it.
  
  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: Renderer low-severity robustness fixes
  detail: The list search echo handling no longer mutates state during render and no longer re-sends an already sent value. A failing live refetch no longer drops a queued follow-up run. Downloaded blob URLs are revoked after a delay, failed PDF loads are retried on the next mount, the file meta cache is cleared when the app gate unmounts, and renderFlow rejects duplicate node ids and unknown icons. The es/fr/it titles of the reset-to-system action now say the tenant template is reset to the system template.
  -->
- a0a8204: Renderer fixes: no false "Unknown" reference labels from capped lookups, sortable related-list columns, existing dropzone files, markSaved no longer hides unsaved input, actionForm reload after reset, dashboard gate flicker and key collisions.
  
  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: Renderer review fixes for lookups, dropzone, markSaved, actionForm reset and dashboard gates
  detail: Reference labels show "Unknown" only when the lookup page was complete; a related-list column keeps sortable on fields without a sortable key; a files dropzone lists and can remove files already in the value; extension markSaved accepts the written field names, no longer clears other sections' dirty state; an actionForm with load and resetOnSuccess reloads the record before resetting; fallback panels no longer flash before the visibility gate answers; identical text blocks get unique keys; the missing-screen warning names the route id.
  -->
- 2fb7e2b: Review fixes: the waitlist legacy migration dry run reports the streams it would archive, the document designer shares its mail layout constants and tenant currency lookup with the server and renderer, drops stale picked preview values, and reads singular tenant counts correctly.
  
  <!-- kumiko-changes
  feature: waitlist
  type: fix
  title: Legacy migration dry run counts the streams it would archive
  detail: The dry run now runs the read-only archive checks and reports archivedStreams without writing; the CLI prints "would archive" for it.
  -->
  
  <!-- kumiko-changes
  feature: document-designer
  type: fix
  title: Picked preview values are filtered to declared variables
  detail: A picked record value for a variable the template does not declare no longer travels into the preview or test mail, which the server rejected as an unknown variable.
  -->
  
  <!-- kumiko-changes
  feature: document-designer
  type: fix
  title: Singular tenant counts in the override texts
  detail: The override summary and the system origin bar use plural forms, so one customising tenant reads "1 tenant has its own version" in en, de and es.
  -->
  
  <!-- kumiko-changes
  feature: template-resolver
  type: fix
  title: Mail layout enums and hex color pattern are exported client-side
  detail: The layout editor imports the width, font, accent line and button style lists plus the hex pattern from the template-resolver web barrel instead of keeping copies, so editor and server validation cannot drift.
  -->
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: useTenantCurrency hook
  detail: The tenant currency resolution of the entity edit prefill is exported as a hook with an explicit fallback for errors and missing values and no query when no currency is needed; the mail preview uses it only for templates with a money variable.
  -->
- da784a9: Review fixes: the upgrade check lists the codemod an improvement runs on apply, the package-merge codemod no longer leaves a target in both dependencies and devDependencies, the notification template meta type carries senderName and replyTo, and comments are corrected or rewrapped.
  
  <!-- kumiko-changes
  feature: framework
  type: fix
  title: Upgrade check names the codemod an improvement runs on apply
  detail: kumiko-upgrade without --apply now prints the codemod of each improvement entry, the same way it prints the migration of breaking entries.
  -->
  
  <!-- kumiko-changes
  feature: framework
  type: fix
  title: Package-merge codemod keeps one entry per target package
  detail: When the merge target is already listed in dependencies, the old devDependencies entry is dropped; when the old entry is in dependencies and the target only in devDependencies, the target moves to dependencies so the runtime entry wins.
  -->
  
  <!-- kumiko-changes
  feature: framework
  type: fix
  title: NotificationTemplateMeta declares senderName and replyTo
  detail: The type now matches the mail template meta schema of the template resolver, which accepts senderName and replyTo.
  -->
- Updated dependencies [7e54012]
- Updated dependencies [f81f639]
- Updated dependencies [bd38fdc]
- Updated dependencies [7447ac1]
- Updated dependencies [7e54012]
- Updated dependencies [b4be520]
- Updated dependencies [e1c01e4]
- Updated dependencies [2b49eb8]
- Updated dependencies [be79841]
- Updated dependencies [1adee91]
- Updated dependencies [9eec92b]
- Updated dependencies [044428c]
- Updated dependencies [9ba9cf4]
- Updated dependencies [7e54012]
- Updated dependencies [4ce85cd]
- Updated dependencies [ee0aaf9]
- Updated dependencies [374a12b]
- Updated dependencies [014b9ab]
- Updated dependencies [b62c381]
- Updated dependencies [ab7c4ee]
- Updated dependencies [22bc0a7]
- Updated dependencies [32cf2fe]
- Updated dependencies [5e03e77]
- Updated dependencies [52859ba]
- Updated dependencies [6884324]
- Updated dependencies [2638a4a]
- Updated dependencies [b137525]
- Updated dependencies [f507989]
- Updated dependencies [da784a9]
- Updated dependencies [ff5f68e]
  - @cosmicdrift/kumiko-framework@0.388.0
  - @cosmicdrift/kumiko-types@0.388.0

## 0.387.0

### Patch Changes

- 39afc25: Source comments in the renderer are English and no longer carry issue numbers or planning labels.
  
  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: English source comments without issue references in the renderer
  detail: Comments in the renderer are translated to English, and issue numbers and planning labels are removed while the reason they stood for stays. Pure paraphrases of the code are dropped. No code changes; the generated widget reference (agents/widgets.md) follows the translated JSDoc.
  -->
- c25b54f: Suspect `as` casts in framework, types, bundled-features and renderer replaced by type guards, Zod checks at input boundaries and typing at the source.
  
  <!-- kumiko-changes
  feature: framework
  type: fix
  title: Fewer unchecked casts, runtime checks at boundaries
  detail: bridgeStub needs no casts, the db dialect types drop any (TableColumns is SchemaTable, SelectQuery is unknown). Malformed input now fails at the boundary instead of later, for example a step that returns a non-WriteResult as the pipeline result, a non-numeric Redis counter in the login rate limiter, or r.useExtension, r.referenceData, r.job, r.notification, r.metric, r.secret, r.secretNamespace, r.claimKey and r.relation called without their required argument. Snapshot.generatedAt is optional, so snapshots written without it still load. The cast baseline is rewritten so new suspect casts in a file fail the As-Casts Audit.
  -->
- de7a63d: Follow-ups from the review of the logger and cast changes: console fallbacks without a stray `undefined`, a fail-closed projection allowlist walker, typed savepoint handles.
  
  <!-- kumiko-changes
  feature: framework
  type: fix
  title: Fail-closed projection allowlist walk, cleaner fallback log lines
  detail: createFallbackLogger no longer prints a trailing `undefined` when a log call carries no data. The step walker shared by the projection allowlist check and the workflow event-trigger registration now aborts with path and index when a sub-step list holds an entry that is not a step, instead of skipping it. The `unknown` overload of `runInSavepoint` hands its callback a `DbRunner`. Log lines drop doubled namespace prefixes, and the remaining errors in eager-load, the event store and the token request route travel as structured fields.
  -->
- Updated dependencies [10d7581]
- Updated dependencies [935306d]
- Updated dependencies [39afc25]
- Updated dependencies [e4ea6e1]
- Updated dependencies [5a25c89]
- Updated dependencies [2b4c84a]
- Updated dependencies [c25b54f]
- Updated dependencies [de7a63d]
  - @cosmicdrift/kumiko-framework@0.387.0
  - @cosmicdrift/kumiko-types@0.387.0

## 0.386.0

### Patch Changes

- f0a9e8f: Handlers and jobs can read across tenants without taking the raw runner.
  
  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: ctx.crossTenantReads for handlers with the crossTenantReads grant
  detail: A handler whose `escapeHatch` lists `grants: ["crossTenantReads"]` (or `unsafeRaw`, which implies it) gets `ctx.crossTenantReads` with `selectMany`, `fetchOne` and `count`, unfiltered by tenant and including the events table. Every call is audited as `cross-tenant-read`; `ctx.db.unsafeRaw()` stays denied for the read-only grant, and neither a member-resolution read nor an agent tool call (`dispatchToolCall`, including handlers it reaches through nested `ctx.query`/`ctx.write`) ever receives the surface, so cross-tenant rows cannot reach an LLM context. Jobs use the same grant. The internal `runAsDirectCallEntry` (`/internal/request-context`) now also marks its scope as an agent tool call. Without the grant nothing changes.
  -->
  
  <!-- kumiko-changes
  feature: types
  type: improvement
  title: RawDbClient is typed instead of any
  detail: `RawDbClient.unsafe` and `begin` have real signatures, so `db.unsafe(...)` on a `DbConnection` no longer collapses to `any`. A hand-built fake runner needs `unsafe(sql, params?)` returning rows and a `begin` that takes a callback.
  -->
- Updated dependencies [f0a9e8f]
- Updated dependencies [5759e39]
  - @cosmicdrift/kumiko-framework@0.386.0
  - @cosmicdrift/kumiko-types@0.386.0

## 0.385.0

### Patch Changes

- 9950dd0: selectMany can read the newest row per key with `distinctOn`, the renderer view-model inputs accept a narrower entity, and two new ratchets cap oversized files and legit casts.
  
  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: selectMany distinctOn for newest-row-per-key reads
  detail: SelectOptions.distinctOn takes field names and emits SELECT DISTINCT ON over them, keeping the first row per key by orderBy, so newest-row-per-key reads no longer need unsafeRaw. orderBy has to start with the distinctOn fields in the same order, otherwise selectMany throws; without orderBy it defaults to them ascending. Tenant scoping applies as for every selectMany. Error classification and driver detection drop the branches for the removed Bun.SQL driver (ERR_POSTGRES_* codes, SQLSTATE in errno, millisecond timeouts), which postgres-js never produces.
  -->
  
  <!-- kumiko-changes
  feature: types
  type: improvement
  title: SelectOptions.distinctOn and split screen types
  detail: SelectOptions gains the optional distinctOn field. The screen type definitions are split into several files below 2000 lines; the import paths of the exported types are unchanged.
  -->
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: View-model inputs take only the entity parts they read
  detail: ComputeEditViewModelInput.entity and ComputeListViewModelInput.entity are typed as the Pick of EntityDefinition they actually read, so synthesized entities need no cast. Passing a full EntityDefinition keeps working. Renderer console output goes through one dev-console module.
  -->
  
  <!-- kumiko-changes
  feature: guards
  type: improvement
  title: File Size guard and per-package ratchet for legit casts
  detail: The File Size guard freezes production files above 2000 lines in `.kumiko-file-size-baseline.json` and fails when a file grows or a new one crosses the limit. The As-Casts Audit additionally caps legit-bridge and legit-boundary casts per package in `.kumiko-cast-legit-baseline.json`. Without the baseline files both only warn.
  migration: Optional. Freeze both with `kumiko-guards guards --write-baseline --guard="File Size"` and `--guard="As-Casts Audit"`.
  -->
  
  <!-- kumiko-changes
  feature: auth-email-password
  type: improvement
  title: Denser common-password list, comments name postgres-js as the only driver
  detail: The common-password list is wrapped densely and split on whitespace; a test pins its 2086 entries. Comments across the bundled features that referred to the removed Bun.SQL driver now name postgres-js. No behavior change.
  -->
  
  <!-- kumiko-changes
  feature: server-runtime
  type: improvement
  title: Database wait ignores Bun.SQL error codes
  detail: The transient connection error list no longer contains the ERR_POSTGRES_* codes of the removed Bun.SQL driver; postgres-js never raises them.
  -->
- e345be5: Tests use the shared `waitFor` and `sleep` helpers instead of inline timeout promises.
  
  <!-- kumiko-changes
  feature: testing
  type: fix
  title: Tests use waitFor and sleep helpers instead of inline timers
  detail: Fixed waits that back a TTL bound, an absence or an ordering gap use sleep with a reason; the combobox debounce test polls with waitFor.
  -->
- Updated dependencies [3b011a8]
- Updated dependencies [9950dd0]
- Updated dependencies [e345be5]
  - @cosmicdrift/kumiko-framework@0.385.0
  - @cosmicdrift/kumiko-types@0.385.0

## 0.384.0

### Minor Changes

- 26cd745: Number and decimal formats take minimumFractionDigits and maximumFractionDigits.
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: Fraction digits for number and decimal formats
  detail: { format: "number" | "decimal", maximumFractionDigits: 4 } renders 0.0004 as 0.0004 (de: 0,0004) instead of 0; minimumFractionDigits pads. Integers 0 to 20 with min not above max; anything else is ignored and the Intl default (3 digits) applies, so existing formats render unchanged.
  -->
- 26cd745: Security, performance and auth defaults: CSP script hashes for hostDispatch pages, a batched file-meta route, lazy editors and pickers, a per-tenant override count in the template overview, and forgot-password and account-unlock wired by default.
  
  <!-- kumiko-changes
  feature: server-runtime
  type: improvement
  title: hostDispatch pages get the build's CSP script hashes
  detail: The deps passed to hostDispatch now carry cspScriptHashes (the inline-script hashes from csp-hashes.json). Build the page CSP with buildDefaultCsp(deps.cspScriptHashes), now exported, so per-host pages keep script-src without unsafe-inline. runDevApp passes an empty list because dev serves no per-host CSP.
  -->
  
  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: GET /files/meta?ids= returns file metadata in one request
  detail: Up to 100 comma-separated file ids per call (more answers 400 too_many_ids). The same tenant and access checks as /files/:id/meta apply per id; unknown, foreign and invalid ids are left out of the answer. The renderer's file thumbnails and file names batch their lookups through it, so a list of N files no longer issues N meta requests.
  -->
  
  <!-- kumiko-changes
  feature: template-resolver
  type: improvement
  title: Template overview reports tenant overrides per template
  detail: template-resolver has a SystemAdmin query tenant-override-counts, and the overview rows for system templates carry overriddenBy { active, total } for SystemAdmins. The designer's overview reads it instead of issuing one tenant-overrides query per row. Reading it uses a declared unsafeRaw escape hatch because it counts across tenants.
  -->
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: DayPicker and QR code load on demand
  detail: The calendar popover and the QR secret value import react-day-picker and qrcode lazily, so screens without a date input or an MFA setup no longer ship them. Date popovers render their grid one tick later; tests should use findBy queries.
  -->
  
  <!-- kumiko-changes
  feature: document-designer
  type: improvement
  title: Layout, mail and PDF template editors load lazily
  detail: The editors are split into their own chunks and show a loading state while they load. The PdfTemplateEditor export of the web barrel is unchanged.
  -->
  
  <!-- kumiko-changes
  feature: auth-email-password
  type: improvement
  title: Forgot-password and account-unlock work without app wiring
  detail: With auth.mail and SMTP configured, runProdApp and runDevApp now also wire the account-unlock flow (POST /api/auth/request-account-unlock and /api/auth/confirm-account-unlock, mail link to /unlock-account) because the login lockout is always on. emailPasswordClient serves ForgotPasswordScreen, ResetPasswordScreen (with token) and the unlock screens at /forgot-password, /reset-password and /unlock-account; gates registered earlier by the app win, and defaultAuthPages: false turns it off. LoginScreen reads the new anonymous login-options query and shows the forgot and unlock links when the flows exist; explicit forgotPasswordHref and unlockAccountHref still win and null hides a link. The query needs anonymousAccess on the app, otherwise no link appears.
  -->
  
  <!-- kumiko-changes
  feature: user-data-rights
  type: improvement
  title: Privacy center subtitle no longer mentions deletion when it is hidden
  detail: With privacyCenterShowDeletion false the screen description uses the new key userDataRights.privacyCenter.subtitleWithoutDeletion (English, German, French, Spanish and Italian provided) instead of the text that names Art. 17.
  -->

### Patch Changes

- 26cd745: Event-consumer admin screens, readable audit log, device column for sessions, and a privacy center that keeps its deletion section.
  
  <!-- kumiko-changes
  feature: jobs
  type: improvement
  title: Event consumers screen with restart, skip, pause and resume
  detail: SystemAdmins get the screens event-consumers and event-consumer-detail. A stopped consumer offers Restart as the primary action; Skip event (with a confirm dialog), Pause and Resume sit in the overflow menu. The write handlers no longer return the raw error text: unknown consumer, wrong status and nothing to skip have their own codes and messages, anything else is logged on the server and answers a generic message. The shared instance reads "Shared".
  -->
  
  <!-- kumiko-changes
  feature: audit
  type: improvement
  title: Audit log shows a label for every event type and hides technical entries
  detail: Events that are not entity lifecycle events get a readable label (for example "Custom field value set") or are classified technical (delivery attempts, counters, tenant-destruction stages) and hidden by default behind "Show technical entries". New event types of bundled features need an entry in the audit classification; a test over all registered events fails without one. Apps that add their own event types are unaffected, they keep the entity and action wording or the raw type.
  -->
  
  <!-- kumiko-changes
  feature: sessions
  type: improvement
  title: Session lists show the device
  detail: The new subpath @cosmicdrift/kumiko-bundled-features/sessions/web exports sessionsClient(). Apps must add sessionsClient() to their client features to get the device column (browser and OS parsed from the user agent) and the translated "This session" cell; without it the screens fall back to the raw columns. The IP display is unchanged.
  -->
  
  <!-- kumiko-changes
  feature: user-data-rights
  type: fix
  title: Privacy center keeps the deletion section and speaks to the user
  detail: The deletion section only held a conditional field and the request-deletion and cancel-deletion actions, so the renderer dropped it as empty. It now stays whenever it has a visible action. The subtitle is written for the person on the page and names Art. 20, 18 and (when deletion is configured) 17.
  -->
  
  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: Consumer admin functions accept a transaction, notIn where operator
  detail: restartConsumer, skipPoisonEvent, disableConsumer, enableConsumer and the progress readers accept a DbRunner (pool or open transaction); skipPoisonEvent uses its own transaction on a pool and a savepoint inside a handler transaction. skipPoisonEvent takes { requireStatus } and checks it under its row lock; the consumer-skip handler requires "dead". Rejected transitions throw ConsumerTransitionError with rejection "unknown-consumer" or "wrong-status". Where clauses support { notIn: [...] }. Existing callers passing a DbConnection compile unchanged.
  -->
  
  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: A section with a visible action is not hidden when all its fields are
  detail: Edit and detail sections (entityEdit, projectionDetail, in every app) whose fields are all hidden by visibility conditions now stay on screen while at least one of their actions is visible. Before, such a section vanished together with its action buttons; apps that relied on that to hide a section must hide the action with its own visible condition.
  -->
- Updated dependencies [c28119a]
- Updated dependencies [26cd745]
- Updated dependencies [26cd745]
- Updated dependencies [26cd745]
  - @cosmicdrift/kumiko-framework@0.384.0
  - @cosmicdrift/kumiko-types@0.384.0

## 0.383.1

### Patch Changes

- Updated dependencies [4ea38e1]
  - @cosmicdrift/kumiko-framework@0.383.1
  - @cosmicdrift/kumiko-types@0.383.1

## 0.383.0

### Minor Changes

- 72ac4b1: Error classes that CI guards used to find after the fact are now rejected by types, the boot validator or runtime checks, and the redundant guards are gone.
  
  <!-- kumiko-changes
  feature: framework
  type: breaking
  title: Placeholder reasons are rejected at boot and at runtime
  detail: An empty, whitespace-only or placeholder reason ("todo", "tbd", "fixme", "legacy", "temp", "wip", "n/a", "none", "xxx", a "todo:" / "fixme:" / "tbd:" prefix, or the migrate-cross-tenant codemod marker) now fails boot for `openToAll.reason` and `escapeHatch.reason`, and throws at call time for `ctx.systemDb.unsafeRaw(reason)`, `acknowledgeCrossTenant(reason)`, `unsafeAllTenants: { reason }` on read steps and `declareEscapeHatch({ reason })`, which is no longer a no-op. The Escape-Hatch-Declared and Open-To-All-Reason guards that checked this statically are removed.
  migration: Replace every placeholder reason with the real justification (why this access is needed and on whose right). Reasons held in imported constants were never judged by the guards and surface now, at boot or on first use.
  -->
  
  <!-- kumiko-changes
  feature: framework
  type: breaking
  title: loadAllEventsByType and LOAD_ALL_EVENTS_ROW_LIMIT are removed
  detail: loadAllEventsByType buffered every event of an aggregate type in memory and had no production caller. It is removed together with LOAD_ALL_EVENTS_ROW_LIMIT and the Loadall-Events guard.
  migration: Use `await Array.fromAsync(streamAllEventsByType(db, aggregateType))`, or iterate the stream with `for await` to stay memory-bounded. The stream is ordered by event id; loadAllEventsByType ordered by (createdAt, id).
  -->
  
  <!-- kumiko-changes
  feature: framework
  type: breaking
  title: metricField is removed from the screen type exports
  detail: metricField is removed from the engine types and ui-types exports because MetricSpec is always an object now.
  migration: Replace `metricField(metric)` with `metric.field`.
  -->
  
  <!-- kumiko-changes
  feature: types
  type: breaking
  title: MetricSpec requires the object form with a label
  detail: The plain string shorthand for projectionDetail `metrics` is removed and `label` (an i18n key) is required, so a metric can no longer render as a bare column name. `metricField()` is removed from the screen exports because it is trivial now; read `metric.field`. The `metrics` entry without label check in the Screen-Conventions guard is dropped, the type enforces it.
  migration: Replace `metrics: ["balance"]` with `metrics: [{ field: "balance", label: "<i18n key>" }]`, reusing the key you had in `fieldLabels` for that column. Replace `metricField(metric)` with `metric.field`.
  -->
  
  <!-- kumiko-changes
  feature: types
  type: breaking
  title: EditFieldsSection is either fields or groups
  detail: EditFieldsSection is now a union of a section with `fields` and a section with `groups`; the groups branch has no `fields` key, so a raw `section.fields` read on a section does not compile and `fields: []` next to `groups` is no longer needed. The boot validator rejects a section that declares both, including `fields: []`. FieldsOrGroupsSection now has optional `fields` and `groups`. Read a section's fields through `sectionFieldSpecs`, which the Section-Fields-Raw guard used to enforce.
  migration: Remove `fields: []` from every section that declares `groups`. Code that reads `section.fields` or `section.groups` of a fields section uses `sectionFieldSpecs(section)` or narrows with `"groups" in section`.
  -->
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: projectionDetail metrics render their own label
  detail: The metrics band reads the label from each metric entry instead of falling back to `fieldLabels` or the column name.
  -->
  
  <!-- kumiko-changes
  feature: guards
  type: improvement
  title: Nine guards are removed because types and boot checks replace them
  detail: Removed guards and their replacement. Text-Field Personal-Stance: the field factories require `personal`. API-Object-Form: the registrar only has the object form. Table-DDL (warning only), Pre-ES-Patterns and No-Broker-Subscribe (the broker is not exported). Open-To-All-Reason and Escape-Hatch-Declared: boot and runtime reason validation. Loadall-Events: the function is removed. Section-Fields-Raw: EditFieldsSection is a union. Screen-Conventions loses rule R1 (metrics without label), the type enforces it.
  migration: Delete `.kumiko-text-field-stance-baseline.json` and `.kumiko-section-fields-raw-baseline.json`. In `.kumiko-security-baseline.json` the "Escape-Hatch-Declared Guard" and "Open-To-All-Reason Guard" entries in `hardFail` can be removed (they are ignored now). Remove leftover `kumiko-lint-ignore section-fields-raw` markers.
  -->
- 9ef4b39: Support-friendly error UI, client error reporting, a wider leave guard and an IBAN text format: errors show a copyable reference, browser errors reach the server, global navigation asks before dropping unsaved input and `format: "iban"` validates IBANs.
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: Error reference with copy button in toasts, banners and fallbacks
  detail: A server error that carries a request id now shows "Error ID: <id>" with a copy button in toasts, action error banners, the write-form error section, query error banners and list empty states. The root and screen error fallbacks show a per-error id the same way; the root fallback is styled with inline styles so it stays readable without CSS. New exports ErrorReference, ErrorNotice and errorNoticeOf; New keys kumiko.error.reference, kumiko.error.copyReference and kumiko.error.referenceCopied in all locale packages.
  -->
  
  <!-- kumiko-changes
  feature: renderer
  type: breaking
  title: HeaderActionsBar onError receives an ErrorNotice instead of a string
  detail: The onError prop of HeaderActionsBar is now (notice: ErrorNotice | null) => void, where ErrorNotice is { message, requestId? }, so the error reference can be shown next to the message.
  migration: change the handler to read notice.message (and notice.requestId); a handler that stores the string only needs `notice?.message ?? null`
  -->
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: createKumikoApp reports browser errors to POST /api/client-errors
  detail: New option reportClientErrors (default true) sends error-boundary errors (kind render) and window error and unhandledrejection events (kind unhandled) to /api/client-errors with the same errorId the fallback shows, at most 5 reports per page load, identical messages once, path without query and hash, CSRF header when a token is present. A custom onError runs in addition and receives { errorId, screen? } as third argument. Set reportClientErrors: false to opt out.
  -->
  
  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: Global navigation with search params asks before dropping unsaved input
  detail: navigateWithReturnTo, navigateToReturn, the metric tab navigation, closing the editor panel and the target resolver now go through the leave guard, and a requestLeave nested in a confirmed leave no longer asks twice. List filters and sorting stay unguarded because they do not unmount a form. The mail designer registers its draft as unsaved input, so link and browser navigation ask before discarding it.
  -->
  
  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: Text field format "iban"
  detail: createTextField({ format: "iban" }) validates the value server-side (spaces ignored, case-insensitive, country and check digits shape plus mod-97) and reports invalid_format with format iban, which the form maps to errors.validation.invalid_format.iban (texts in en, de, es, fr, it). The value is stored as typed.
  -->

### Patch Changes

- Updated dependencies [72ac4b1]
- Updated dependencies [9ef4b39]
- Updated dependencies [9ef4b39]
- Updated dependencies [9ef4b39]
  - @cosmicdrift/kumiko-framework@0.383.0
  - @cosmicdrift/kumiko-types@0.383.0

## 0.382.0

### Patch Changes

- @cosmicdrift/kumiko-framework@0.382.0
  - @cosmicdrift/kumiko-types@0.382.0

## 0.381.0

### Minor Changes

- 0d2692f: Extension sections that save host form values themselves can now mark the host form as saved, so the leave guard no longer asks to discard after a successful write.
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: ExtensionSectionProps.markSaved marks host form values as saved
  detail: ExtensionSectionProps gains an optional markSaved callback, set in entityEdit sections and the entityEdit footer slot. An extension section that writes the host entity's values through its own command calls it after the write succeeds; the host form then counts as clean and a following navigation passes the leave guard without the discard dialog. Additive API.
  migration: None. Additive API.
  -->

### Patch Changes

- @cosmicdrift/kumiko-framework@0.381.0
  - @cosmicdrift/kumiko-types@0.381.0

## 0.380.0

### Patch Changes

- Updated dependencies [07ccdc9]
  - @cosmicdrift/kumiko-framework@0.380.0
  - @cosmicdrift/kumiko-types@0.380.0

## 0.379.0

### Minor Changes

- ba1a10e: File uploads in an actionForm, dropzone display for files fields
  
  <!-- kumiko-changes
  feature: files
  type: improvement
  title: File uploads in an actionForm, dropzone display for files fields
  detail: A files or images field of an actionForm screen uploads through POST /files with actionForm=<screen QN> and fieldName; the file is stored pending under the screen and the route checks the caller's access to the screen and its handler before writing bytes. New helpers resolveActionFormFileField and listActionFormFileFields (framework/files), bindPendingFileRef takes bindTo (the target entity file field, checked against its accept and maxSize) and registry, and ACTION_FORM_PSEUDO_ENTITY moves to framework/ui-types. New display "list" or "dropzone" on FilesFieldDef and ImagesFieldDef; the dropzone works in entityEdit and actionForm and maps server error codes to translated texts. Pending actionForm uploads are removed on user forget and by the forget-subject file purge. New i18n keys kumiko.widget.upload.too-large|invalid-type|max-count|remove, kumiko.field.dropzone.* and errors.file.violatesBindTarget (de, es, fr, it included).
  migration: Custom upload screens such as solon document-upload can become an actionForm with a files field and display "dropzone". The form's handler must bind every file it keeps: load it with loadPendingFileRef (entityName = the screen QN) and move it onto a record with bindPendingFileRef({ bindTo, registry: ctx.registry }); unbound uploads are treated as the uploader's personal data and removed on forget.
  -->
- aa886cc: Fixes for the gaps the attack tests found: form drafts are encrypted per owner, SSE entity signals follow the read access of the connection, late Stripe events no longer roll a subscription back, unknown e-mail addresses count towards the login lockout, and cause details no longer leak when NODE_ENV is missing.
  
  <!-- kumiko-changes
  feature: form-draft
  type: breaking
  title: Form draft content is encrypted per owner
  detail: The jsonb field draft carries personal: { of: "ownerId" }, so its content is stored as ciphertext in events and in read_form_drafts; the delete event no longer keeps the plaintext in previous. The PII event backfill (jsonb-objects-v3) encrypts existing events once on the next boot and rebuilds the table. The column type stays jsonb, so there is no schema change.
  migration: Nothing to run; the backfill happens on boot. Code that reads read_form_drafts.draft with raw SQL must decrypt it (decryptPiiFieldValues) or use the form-draft lookup helpers; the get and list queries are unchanged for clients.
  -->
  
  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: PII backfill encrypts jsonb object and array fields
  detail: runPiiEventBackfill and backfillEventPiiEncryption now retro-encrypt plaintext jsonb objects and arrays of personal fields and personal jsonb scalars, and createPiiBackfillStateTable bootstraps under an advisory lock so concurrent first boots no longer skip the ALTER. Completed backfill states rerun once because the transform version changed.
  -->
  
  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: applyEntityEvent is exported from the db barrel, extension sources accept auto-verbs
  detail: applyEntityEvent can be used by extendEntityProjection apply handlers to project stored entity events of a foreign aggregate type. validateProjectionApplyKeys accepts the entity auto-verbs for an extension source that is not a registered entity.
  -->
  
  <!-- kumiko-changes
  feature: document-ingest-foundation
  type: fix
  title: documentExtract projection survives a rebuild
  detail: DOCUMENT_EXTRACT_AGGREGATE_TYPE is exported, and the documentExtract entity projection applies the stored document-extract.* events, so rebuildProjection restores the rows. No event is rewritten.
  -->
  
  <!-- kumiko-changes
  feature: framework
  type: breaking
  title: SSE entity signals follow the read access of the connection
  detail: A signed-in connection receives an entity signal only when a query reading that entity lets one of its roles in (SseRouteOptions.entityReadAccess, built by collectEntityReadAccess). Entities without a reading query no longer go on the channel. When the reading access depends on a row or owner filter, the signal goes out without id and version, so a client refetches its query instead of learning which row changed.
  migration: Apps that rely on a signal for an entity no query exposes to the user must add a query for that entity with a matching access rule. Custom buildServer callers that build SseRouteOptions themselves must pass entityReadAccess.
  -->
  
  <!-- kumiko-changes
  feature: billing-foundation
  type: fix
  title: Late Stripe events are dropped
  detail: The Stripe plugin passes event.created as providerEventAt, process-event stores it as providerEventAtIso in the subscription event and drops a created, updated or canceled event that is older than one already stored (result stale: true). A canceled subscription is no longer reactivated by a late delivery. Providers without a timestamp are unaffected; no migration.
  -->
  
  <!-- kumiko-changes
  feature: tags
  type: fix
  title: assign-tag and delete-tag no longer race
  detail: Re-assigning a tag after it was deleted no longer restores the assignment of a gone tag. assign-tag and delete-tag now take the same per-tag advisory lock, so a parallel assign can no longer leave an assignment for a deleted tag.
  -->
  
  <!-- kumiko-changes
  feature: auth-email-password
  type: fix
  title: Unknown e-mail addresses count towards the login lockout
  detail: Failed logins for unknown or deleted addresses are counted under a keyed digest of the normalized address (ctx.rateLimitDigest, derived from the JWT secret), so after the threshold they answer account_locked like a registered address and the lock no longer reveals which addresses exist. Without a digest key the old invalid_credentials answer stays.
  -->
  
  <!-- kumiko-changes
  feature: framework
  type: fix
  title: Cause details only with NODE_ENV development or test
  detail: internal_error responses and write error infos carry the cause snapshot (name, message, stack) only when NODE_ENV is explicitly development or test. A missing or misspelled NODE_ENV no longer exposes stack traces, paths or upstream URLs. kumiko-dev starts the server with NODE_ENV=development when none is set, so local dev keeps the details; a dev script that runs the server directly (bun --watch bin/server.ts) must set NODE_ENV=development itself to see them.
  -->
  
  <!-- kumiko-changes
  feature: framework
  type: breaking
  title: Global IP rate-limit middleware default matches runProdApp
  detail: globalIpRateLimit defaults to 600 requests per 60 seconds (was 1000). DEFAULT_GLOBAL_RATE_LIMIT is exported from the api barrel and shared with server-runtime. authEndpointRateLimit keeps its default of 5 per 60 seconds.
  migration: Apps that use globalIpRateLimit directly and relied on 1000 pass limit explicitly. runProdApp users see no change.
  -->
  
  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: Boot warning when /metrics is off in production
  detail: buildServer logs a warning in production when no metrics option is set, which happens when PROMETHEUS_METRICS_TOKEN is unset.
  -->
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: Empty list with an active default filter offers "Show all"
  detail: A list that is empty only because its defaultFilters are on says so and offers a Show all button instead of the "create the first one" text. The hard-coded Loading… banners use the kumiko.widget.loading key, so they follow the locale.
  -->
  
  <!-- kumiko-changes
  feature: locale-de
  type: improvement
  title: Translations for the default-filter empty state
  detail: kumiko.list.empty.defaultFiltered and kumiko.list.empty.showAll are translated in de, es, fr and it.
  -->
  
  <!-- kumiko-changes
  feature: renderer-puppeteer-client
  type: improvement
  title: Retry documentation matches the client
  detail: The client retries 502, 503 and network errors; other 5xx and client timeouts fail at once because the render already ran. The feature description no longer promises a retry for every 5xx.
  -->
  
  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: Count messages use singular and plural forms
  detail: Nine count messages (template usage, mail preview entries, layout origin and footer, tag delete confirmation, embedded-list paste warnings) now come as .one and .other keys in en, de, es, fr and it, so "1 template" no longer reads "1 templates". Apps that override these keys must rename them to .one and .other.
  -->
  
  <!-- kumiko-changes
  feature: dev-server
  type: fix
  title: runDevApp stop releases the late-bound revokers
  detail: stop() swaps the session and PAT revokers that boot bound onto the auth-mfa, sessions and personal-access-tokens feature instances for inert ones, and those features now accept a new binding on a second boot instead of keeping the first. A later app or test stack on the same feature instances no longer reaches the closed database connection.
  -->
- ba1a10e: SystemAdmin audit log across all tenants
  
  <!-- kumiko-changes
  feature: audit
  type: improvement
  title: SystemAdmin audit log across all tenants
  detail: New queries audit:query:list-all-tenants and audit:query:details-all-tenants (SystemAdmin only) return the audit trail of every tenant, each row with its tenantId, filterable by tenant. Screens audit-log-all-tenants and audit-log-all-tenants-detail show the tenant name; the admin-shell platform workspace lists the new nav audit:nav:audit-log-all-tenants. Events of the system tenant are not included. The audit feature now declares r.systemScope(), so its handlers read through ctx.systemDb instead of ctx.db, and list and details rows carry tenantId too. A targetless cross-tenant read (acknowledgeCrossTenant or cross-tenant-read) is now recorded at most once per actor, handler, tenant and reason per hour, so the reference lookups of a SystemAdmin list no longer flood the trail on every page load; all other escape-hatch kinds keep the 60 s window. The audit events keep metadata free of PII ciphertext, a cursor or id beyond bigint is a 422 and the all-tenants tenant filter takes at most 100 ids. Applies to every user:user reference column and read-only reference field in all apps, not only the audit screens: an actor without a visible row no longer shows the raw id but reads "Unknown" (kumiko.reference.unknown-user), once the lookup finished without error (while it loads or after it failed the cell keeps a placeholder), and the "system" createdBy literal reads "System". The audit screen descriptions are now short user-facing sentences.
  migration: Apps with their own platform workspace add the nav `audit:nav:audit-log-all-tenants` (screen `audit:screen:audit-log-all-tenants`) to its navs; apps using the admin-shell platform workspace get it automatically.
  -->
- ba1a10e: Embedded-list footer totals can sum several columns under their own label
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: Embedded-list footer totals can sum several columns under their own label
  detail: EmbeddedFieldDef.totals entries are now a column name (as before) or { label, from } with an i18n label and the sub-fields to add up, for example Net { from: ["amount"] }, VAT { from: ["vatAmount"] } and Gross { from: ["amount", "vatAmount"] }. Display only, the server derivation is unchanged. The boot validator rejects an empty from and any from entry that is not a number, money or decimal sub-field. Money sums use the same format as string totals. The ui-walkthrough receive-invoice screen and the embedded recipe now lay out only the Positionen list with a footer of Net, VAT and Gross; the derived head totals are still computed on the server but not laid out, and the list requires at least one line (minItems 1).
  migration: Optional. Replace a totals string list with labelled entries where the footer should show Net, VAT and Gross (solon invoice screens).
  -->
- 9d81e04: Live updates reconnect and resync after a dropped stream, forms ask before throwing away unsaved input, and the receipt of a public cancellation carries a link to take it back.
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: Live updates reconnect, resync and coalesce refetches
  detail: The web EventSource reconnects with exponential backoff and jitter after a refused handshake unless the session ended, rewires every subscribed entity on the new connection and sends each listener a LIVE_RESYNC_EVENT_TYPE event after a reconnect, because frames during the gap are lost. useQuery and the nav tree refetch in the background and collapse a burst of live events into one trailing run (LIVE_REFETCH_COALESCE_MS); an event during a running fetch queues exactly one follow-up. A failed refetch keeps the last data on screen and shows QueryErrorBanner with a retry button above it.
  -->
  
  <!-- kumiko-changes
  feature: framework
  type: fix
  title: A slow SSE client no longer buffers without bound
  detail: The SSE route tracks the writes a client has not consumed. A client whose queued frames make no progress for SSE_STALLED_CLIENT_TIMEOUT_MS (one heartbeat interval), or that queues SSE_MAX_PENDING_WRITES_PER_CLIENT frames, is aborted and unregistered; it reconnects and resyncs. A large broadcast batch does not drop a client that keeps reading, and one failing client no longer stops the broadcast to the others. SseRouteOptions.now makes the clock injectable.
  -->
  
  <!-- kumiko-changes
  feature: renderer
  type: breaking
  title: Forms ask before unsaved input is discarded
  detail: A dirty entity form or writeForm section now asks with the discard dialog before an in-app navigation, a projectionDetail tab switch, browser back or forward, and the browser asks on tab close or reload (beforeunload). A successful save clears the form before its follow-up navigation, and wizards with layout.draft keep their draft instead of asking. requestLeave, hasUnsavedInput and useUnsavedInputSource are exported for custom screens.
  migration: End-to-end tests that fill a form and then navigate away without saving now meet the dialog (testId leave-guard-dialog); confirm it or save first. page.goto from a dirty form triggers the browser's beforeunload prompt.
  -->
  
  <!-- kumiko-changes
  feature: renderer
  type: breaking
  title: Form writes carry a requestId and reuse it only for a safe retry
  detail: The form controller passes { requestId } as third argument to dispatcher.write. After a transport failure without a server answer, a submit with the same values reuses the requestId, so the server idempotency guard does not run the write twice; any server answer or changed values get a new one. generateRequestId moved to the headless dispatcher module.
  migration: Tests that assert a mocked dispatcher.write with toHaveBeenCalledWith(type, payload) must accept the third argument, e.g. toHaveBeenCalledWith(type, payload, expect.objectContaining({ requestId: expect.any(String) })). Custom Dispatcher implementations should forward options.requestId.
  -->
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: Failed submits focus the first invalid field, clearer format errors
  detail: After a failed submit the web form focuses and scrolls to the first field with aria-invalid (FormProps.focusFirstErrorKey; native forms ignore it). Format errors for email, url, date, datetime and uuid name the expected format with an example, the error line no longer shifts the labels of neighbouring fields, and SegmentedControl options with up to four entries get equal widths.
  -->
  
  <!-- kumiko-changes
  feature: billing-foundation
  type: improvement
  title: "This cancellation was not me" link in the public cancellation receipt
  detail: When a public § 312k declaration matches an account, the receipt mail carries a one-time link (random token, only its sha256 is stored as revocationTokenHash in the declared event). The link opens a confirmation page; confirming with POST takes the cancellation back until it takes effect, resumes the provider subscription through the new optional SubscriptionProviderPlugin.resumeSubscription (Stripe sets cancel_at_period_end to false) or asks the operator to do it by hand, appends contract-termination.revoked and notifies the operator. Unknown requests and wrong tokens get the same answer; after the effective date the page says it is too late. Declarations stored before this release have no token and cannot be revoked by link.
  -->
  
  <!-- kumiko-changes
  feature: auth-mfa
  type: fix
  title: MFA setup uses the shared QR secret primitive
  detail: The pre-auth MFA setup screen renders the QR code and secret through the renderer's QR secret primitive instead of its own markup.
  -->
  
  <!-- kumiko-changes
  feature: locale-de
  type: improvement
  title: One English reference catalog for all locale packages
  detail: The completeness checks of es, fr and it run in the use-all-bundled i18n parity test against the single English catalog in locale-de; the harvest script writes only that file. New keys errors.validation.invalid_format.{email,url,date,datetime,uuid} in all locales.
  -->
  
  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: Deprecations name their removal release
  detail: The three @deprecated APIs without a target release (the minor-units money accessor and the landingPath props of the invite and signup screens) now say they are removed in 0.390.0.
  -->
- 434be6e: Four UI gaps from wave 3: an actionForm can load a singleton row, the dashboard text block gets a role-gated link, seeded PDF templates can carry an i18n title key, and the template overview shows locked tenant overrides.
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: actionForm loads a singleton row without a record id
  detail: load.singleton: true on an actionForm sends the load query without idParam and prefills the form from the tenant's single row, like projectionDetail. A route id is never forwarded. The boot validator rejects singleton together with idParam.
  -->
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: Dashboard text block link shown only to given roles
  detail: A text block of kind link ({ text, screen, roles? }) renders a link to a screen and is hidden unless the user holds one of the roles. This only gates the display; the target screen still checks access on the server. The boot validator rejects an unknown target screen and an empty roles list.
  -->
  
  <!-- kumiko-changes
  feature: template-resolver
  type: improvement
  title: seedSystemTemplate accepts titleI18nKey
  detail: A seeded template can store an i18n key as its title (titleI18nKey, exclusive with title). The overview returns the key; the document-designer overview, mail editor and PDF link modal translate it and fall back to the raw text. Templates without a key behave as before; no migration.
  -->
  
  <!-- kumiko-changes
  feature: document-designer
  type: improvement
  title: Template overview shows locked tenant overrides
  detail: Rows with lockedOverride and lockedOverrideI18nKey show the status text as a warning badge in the status column. The row action "Remove own version" calls the existing resetToSystem with the new overview field lockedOverrideId (the tenant row; one locale per click). The status shows a short label with the long sentence as tooltip.
  -->
  
  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: DataTable no longer hides its last column under the sticky actions column
  detail: Header and text cells wrap instead of staying on one line (badges, dates and row actions keep their own nowrap), and a row-action group wraps when the column is narrow. A table whose cells could not shrink scrolled sideways without a visible scrollbar and its last column slid under the sticky actions column. Long values now wrap (up to max-w-xs per column) instead of being cut with an ellipsis.
  -->

### Patch Changes

- ba1a10e: actionForm success box shows the message and every fact on its own line
  
  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: actionForm success box shows the message and every fact on its own line
  detail: The success message and the successFacts of an actionForm no longer run together ("Fertig.Gebucht: 20Übersprungen: 0"). The message is its own line, a fact with one value is one "Label: value" line, a fact with several lines (for example file names) is a label line followed by one line per value instead of a comma chain. New test ids action-form-success-text and action-form-success-fact-<n>-line-<i>.
  migration: None. Tests that read the textContent of a multi-line fact now see the label and the lines without the former ", " separators.
  -->
- 2a057b1: Template designer follow-up: plain-language titles for the template-resolver write handlers, a Spanish waitlist admin notice, and layout fixes in the editor rails and the shell header.
  
  <!-- kumiko-changes
  feature: template-resolver
  type: improvement
  title: Titles for the template-resolver write handlers
  detail: Every agent-callable template-resolver write handler now has a title in de, en, es, fr and it, so the AI assistant names actions such as "Edit template draft" instead of "template-resolver:write:patch-draft". The handlers of mounted content collections (`<id>-set`) stay untitled because their names depend on the app. The empty-field hint of the placeholder line editor now ends in an ellipsis inside the field instead of running past it.
  -->
  
  <!-- kumiko-changes
  feature: waitlist
  type: improvement
  title: Spanish admin notice for new waitlist entries
  detail: The operator notice "new entry on the waitlist" now exists in Spanish, like the entrant's confirmation. It follows the locale of the request that created the entry and falls back to English.
  -->
  
  <!-- kumiko-changes
  feature: document-designer
  type: fix
  title: Designer rails wrap instead of clipping
  detail: A rail section wraps its action below the heading instead of clipping it, a resource name without spaces wraps inside its row instead of running under "Remove" and its meta text takes its own line instead of an ellipsis, the footer no longer offers a test mail when send-test-status says none can be sent, and the header label placeholder reads "e.g. Reminder" instead of an incident example. In a narrow window (1024px beside the app sidebar) both rails share the left column so the page keeps its room, and the header leaves save and publish to the footer below 1280px so the template title stays readable.
  -->
  
  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: Shell header: the parent crumb no longer slides under a long title
  detail: The page title truncates on its own; the parent crumb stays whole and is left out when the space beside the header actions gets narrower than 20rem (a container query on the header's left side instead of the sm viewport breakpoint). The h1 carries the full title as tooltip.
  -->
- 5876d7b: Billing confirmation and termination receipt mails reach users again when PII encryption is active. The tests of the designer and renderer packages are now part of the root type check, and a DOM test no longer types into a form before its effects have run.
  
  <!-- kumiko-changes
  feature: billing-foundation
  type: fix
  title: Contract mails reach users with encrypted email addresses
  detail: With a KMS configured, the contract confirmation and the receipt for a termination from the user account used the stored, encrypted email address as recipient. The mail channel refuses such addresses, so neither mail was sent and the send job failed after its retries. Both now decrypt the address first; an erased user gets no mail, as before for deleted users.
  -->
  
  <!-- kumiko-changes
  feature: document-designer
  type: fix
  title: Long template names wrap in the template overview
  detail: In the template overview, a long template name such as "Kündigungshinweis an den Betreiber" now wraps to a second line instead of widening the first column. The overview fits at 1280 px again when billing-foundation templates are listed.
  -->
- ba1a10e: A rejected empty embedded list shows its error at the list, once, without a banner-only failure
  
  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: A rejected empty embedded list shows its error at the list, once, without a banner-only failure
  detail: The empty state of an embedded list now shows list-level issues (min items, required), and the surrounding field no longer prints them a second time. An issue on a derived head total that is not laid out (an empty list leaves it without a value) no longer adds the generic form banner while another issue is shown; it still shows the banner when it is the only issue. A list below its minItems now reads "At least 1 row required." / "At least N rows required." (errors.validation.list_min_rows.one and .other) instead of the generic too-small text. Only embedded lists get the row wording (their schema reports a custom issue with params.i18nKey and minimum, which both zod bridges now forward); other arrays such as a required multiSelect keep errors.validation.too_small.
  migration: None.
  -->
- ba1a10e: An embedded list does not repeat its section title as a visible label
  
  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: An embedded list does not repeat its section title as a visible label
  detail: When the label of an embedded-list field equals the title of the section it sits in (for example "Positionen" under "Positionen"), entityEdit and actionForm screens now keep the label for screen readers only instead of printing it twice. Applies by default, no setting.
  migration: None.
  -->
- ba1a10e: projectionDetail shows the record again after a record action
  
  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: projectionDetail shows the record again after a record action
  detail: After a writeHandler action on a projectionDetail (header or section action) the screen refetched the record but the shown fields kept their old values until a reload. The actions now reload through the same path as the reload button, which re-applies the refetched record to a form without user input.
  migration: None.
  -->
- ba1a10e: Toolbar navigate actions are hidden when the user may not open the target screen
  
  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: Toolbar navigate actions are hidden when the user may not open the target screen
  detail: A toolbarAction of kind navigate on entityList, projectionList and relatedList now follows the access rule of its target screen, the same check metric jumps use. Before, the button showed for every role and led to an access-denied page.
  migration: None. Gate the target screen with its own access rule; the toolbar button follows it.
  -->
- Updated dependencies [ba1a10e]
- Updated dependencies [aa886cc]
- Updated dependencies [ba1a10e]
- Updated dependencies [ba1a10e]
- Updated dependencies [ba1a10e]
- Updated dependencies [632da48]
- Updated dependencies [94d55c0]
- Updated dependencies [d72e1fc]
- Updated dependencies [ba1a10e]
- Updated dependencies [9d81e04]
- Updated dependencies [7b01b0d]
- Updated dependencies [ece210b]
- Updated dependencies [7b01b0d]
- Updated dependencies [ece210b]
- Updated dependencies [434be6e]
  - @cosmicdrift/kumiko-framework@0.379.0
  - @cosmicdrift/kumiko-types@0.379.0

## 0.378.0

### Minor Changes

- f47cbd1: Files fields show download and PDF preview on detail screens
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: Files fields show download and PDF preview
  detail: A read-only detail field with renderer { format: "file" } (projectionDetail, readOnly edit field) lists each file with its name and a download link; PDFs get an inline preview toggle. New optional primitive FileValueList, and PdfPreview (moved here from the document designer) with a per-source bounded document cache so several PDFs can share a page. i18n keys kumiko.field.file-list.download/preview/hidePreview and kumiko.widget.pdf-preview.* ship in de, es, fr and it.
  migration: PdfPreview is now exported from @cosmicdrift/kumiko-renderer/web (props: source {base64}|{url}, testId).
  -->
- 0250376: actionForm can derive head totals from an embedded list
  
  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: actionForm can derive head totals from an embedded list
  detail: An actionForm screen declares `derive` for head fields: sum, subtract, multiply, percent over other fields, or listSum over one cell of an embedded list with an optional whenEmpty fallback. The renderer recomputes them live and shows them read-only; a listSum without whenEmpty becomes an input while the list is empty. withFormDerivations(schema, screen) recomputes them on the server before validation, so client totals are never trusted; boot fails when the handler schema is not wrapped with the screen's own derive. A field that only feeds a `whenEmpty` fallback is read-only while the lists have rows. New embedded derived op `percent` (from[0] * from[1] / 100).
  migration: Add `derive` to the actionForm screen and wrap the handler schema with `withFormDerivations(schema, screen)`; new embedded derived op `percent`.
  -->
- bde6050: FormScreenLayout puts custom screens on the standard form screen layout, and a Card without footer content no longer draws an empty footer bar
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: FormScreenLayout gives custom screens the standard form screen layout
  detail: New universal component FormScreenLayout (children, description, actions, secondaryActions, onSubmit, width, testId) renders the same left-aligned form column, section stack and pinned footer as an entityEdit screen. Fill it with Section primitives (title, icon, subtitle); description becomes the form subtitle.
  migration: Custom form screens can replace FormScreenShell + Card with FormScreenLayout + Section.
  -->
  
  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: Card renders no footer bar for an empty footer slot
  detail: slots.footer set to false or null (for example `hasDone && <Button/>`) left an empty grey footer bar. The bar now renders only when the footer slot has content.
  -->
- 6352d97: The pre-push shim no longer executes a `kumiko-pre-push` from an untrusted ancestor. The upward walk ends at `$HOME` (inclusive) and skips ancestors owned by another user or writable by group or others, such as `/tmp`.
  
  `@cosmicdrift/kumiko-framework/search` exports `collectSearchableFieldNames` and `configureTenantSearchIndex`, so apps stop copying the per-tenant index setup. `@cosmicdrift/kumiko-server-runtime` exports `diskFileRoute`, an anonymous GET route that serves allowlisted disk files with ETag and 304. `@cosmicdrift/kumiko-renderer/flow-diagram` exports `renderFlow` and the `FlowSpec` types for static animated SVG flow diagrams.
  
  Stock caps reserve atomically under a per-tenant advisory lock, so two parallel writes can no longer both pass the cap. The document designer ships its own stylesheet, disables Upload when the files feature is not mounted, and disables the test mail with a hint when the server cannot resolve an address (new `send-test-status` query).
  
  <!-- kumiko-changes
  feature: guards
  type: fix
  title: Pre-push shim skips untrusted ancestors and stops at $HOME
  detail: The shim walked up to / and could exec a kumiko-pre-push planted in /tmp or another shared directory. The walk now ends at $HOME and skips ancestors that another user owns or that group or others can write to.
  -->
  
  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: Search index setup helpers
  detail: collectSearchableFieldNames(registry) returns the deduplicated searchable fields of all entities and configureTenantSearchIndex(adapter, registry, tenantId) configures a tenant index with them, both exported from the search entry.
  -->
  
  <!-- kumiko-changes
  feature: server-runtime
  type: improvement
  title: diskFileRoute for allowlisted disk files
  detail: diskFileRoute({ path, resolveFile }) returns an anonymous GET extra route with a :file parameter. resolveFile maps the raw name to a disk path or null for 404; the file is served with mime type, ETag and 304 handling.
  -->
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: flow-diagram subpath
  detail: "@cosmicdrift/kumiko-renderer/flow-diagram" exports renderFlow(spec) and the FlowSpec, FlowNode, FlowEdge, FlowIcon types, a pure string function that renders an animated SVG flow diagram.
  -->
  
  <!-- kumiko-changes
  feature: cap-counter
  type: fix
  title: Stock caps are atomic under parallel writes
  detail: withStockCap now takes a transaction-scoped advisory lock per tenant and cap, so concurrent creates cannot both pass the check and exceed the cap.
  -->
  
  <!-- kumiko-changes
  feature: template-resolver
  type: improvement
  title: send-test-status query for the template test mail
  detail: template-resolver:query:send-test-status answers whether a test mail can be sent (canSend) and, if not, why (no_channel or no_address), so clients can disable the action instead of failing on send.
  -->
  
  <!-- kumiko-changes
  feature: document-designer
  type: improvement
  title: Stylesheet export for the designer
  detail: "@cosmicdrift/kumiko-document-designer/web/styles.css" registers the designer's own Tailwind sources. Apps that embed the designer import it after the renderer stylesheet.
  -->
  
  <!-- kumiko-changes
  feature: document-designer
  type: fix
  title: Upload and test mail follow the server's capabilities
  detail: Upload is disabled with a hint when the files feature is not mounted, and the test mail button is disabled with a hint when the server has no email channel or no address for the user.
  -->
  
  <!-- kumiko-changes
  feature: renderer
  type: breaking
  title: Renderer stylesheet no longer scans the document designer
  detail: The renderer stylesheet stopped scanning the document designer sources by relative path, which broke in isolated installs.
  migration: Apps that embed the document designer add `@import "@cosmicdrift/kumiko-document-designer/web/styles.css";` after the renderer stylesheet import in their styles.css.
  -->
  
  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: TenantDb.advisoryXactLock
  detail: ctx.db.advisoryXactLock(namespace, key) takes a transaction-scoped pg_advisory_xact_lock keyed on the handle's own tenantId plus key, so tenants never contend and the caller cannot pick another tenant. It needs no unsafeRaw grant.
  -->
  
  <!-- kumiko-changes
  feature: cap-counter
  type: improvement
  title: withStockCap no longer widens the handler's grants
  detail: withStockCap serialises through TenantDb.advisoryXactLock instead of ctx.db.unsafeRaw(), so wrapped handlers no longer receive an implicit unsafeRaw grant.
  -->
  
  <!-- kumiko-changes
  feature: framework
  type: breaking
  title: Boot check for projectionList writeHandler actions
  detail: Boot now rejects projectionList rowActions and toolbarActions of kind writeHandler whose handler is not a registered write-handler QN. Such actions only failed on click before.
  migration: Fix the handler QN to "<feature>:write:<short>" of a handler declared via r.writeHandler(...), or remove the action. Apps that fail to boot name the screen and action id in the error.
  -->
  
  <!-- kumiko-changes
  feature: guards
  type: fix
  title: Pre-push shim also vets node_modules/.bin
  detail: The shim now requires node_modules/.bin itself to be owned by the user and not group or world writable before executing kumiko-pre-push from it, in the guards hook and the dev-server husky template.
  -->

### Patch Changes

- ebdac5c: Non-modal drawers narrow the content instead of covering it
  
  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: Non-modal drawers narrow the content instead of covering it
  detail: A Drawer with modal={false} on a wide viewport now publishes the width it occupies as --kumiko-drawer-inset-right or --kumiko-drawer-inset-left on the document root, and the shell content area (main next to the sidebar) takes it as inline padding, so error banners, right columns and the pinned form footer end beside the drawer. Modal drawers and narrow viewports keep overlaying. Two non-modal drawers open on the same side overwrite each other's value.
  -->
- Updated dependencies [2d7ee3e]
- Updated dependencies [0250376]
- Updated dependencies [a08f6d6]
- Updated dependencies [6352d97]
  - @cosmicdrift/kumiko-types@0.378.0
  - @cosmicdrift/kumiko-framework@0.378.0

## 0.377.0

### Minor Changes

- ae10fa6: The billing plan catalog accepts an optional contact card, such as "Enterprise · Contact us", rendered as the last plan card without a price. PlanCard gains a ctaLink slot that renders a link instead of the cta button.
  
  <!-- kumiko-changes
  feature: billing-foundation
  type: improvement
  title: Optional contact card in the billing plan catalog
  detail: catalog.contact takes labelKey, benefits, actionLabelKey and an absolute https: or mailto: href. The billing-plans query returns it as contact, the billing-plans panel renders it as the last card without a price for every viewRole, also when the caller cannot purchase or billing is off. Boot validation rejects empty keys and any other href.
  -->
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: PlanCard ctaLink
  detail: PlanCard takes ctaLink ({ label, href, target? }) and renders it as a full-width link button in the footer instead of the cta button. The PlanCardLinkSlot type is exported from @cosmicdrift/kumiko-renderer/web next to PlanCardActionSlot.
  -->
- c00af64: kumiko-headless moves into kumiko-renderer as `@cosmicdrift/kumiko-renderer/headless` and kumiko-dispatcher-live as `@cosmicdrift/kumiko-renderer/live`. The old packages stay as deprecated re-export shims until the consumer pass of wave 4. The `package-merge` codemod rewrites imports and package.json dependencies for both moves.
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: headless and the live dispatcher moved into renderer
  detail: The headless UI logic is exported from @cosmicdrift/kumiko-renderer/headless (with /headless/apex, /headless/dispatcher and /headless/locale-routing), the HTTP dispatcher from @cosmicdrift/kumiko-renderer/live. @cosmicdrift/kumiko-headless and @cosmicdrift/kumiko-dispatcher-live now only re-export these subpaths and are removed after the consumer pass of wave 4.
  migration: Run bun kumiko-upgrade --apply, or bun kumiko codemod package-merge . --write. It rewrites imports of @cosmicdrift/kumiko-headless (and its subpaths) to @cosmicdrift/kumiko-renderer/headless and imports of @cosmicdrift/kumiko-dispatcher-live to @cosmicdrift/kumiko-renderer/live, and replaces both dependencies in package.json with kumiko-renderer.
  codemod: scripts/codemod/package-merge.ts
  -->
  
  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: package-merge codemod covers headless and dispatcher-live
  detail: The mapping table of the package-merge codemod gained the headless and dispatcher-live moves into kumiko-renderer.
  codemod: scripts/codemod/package-merge.ts
  -->
  
  <!-- kumiko-changes
  feature: headless
  type: improvement
  title: kumiko-headless is a deprecated shim over kumiko-renderer/headless
  detail: The package only re-exports @cosmicdrift/kumiko-renderer/headless and its subpaths and is removed after the consumer pass of wave 4.
  migration: Import from @cosmicdrift/kumiko-renderer/headless, or run bun kumiko codemod package-merge . --write.
  -->
  
  <!-- kumiko-changes
  feature: dispatcher-live
  type: improvement
  title: kumiko-dispatcher-live is a deprecated shim over kumiko-renderer/live
  detail: The package only re-exports @cosmicdrift/kumiko-renderer/live and is removed after the consumer pass of wave 4.
  migration: Import from @cosmicdrift/kumiko-renderer/live, or run bun kumiko codemod package-merge . --write.
  -->
  
  <!-- kumiko-changes
  feature: guards
  type: improvement
  title: renderer-boundaries guard scans headless and live for imports only
  detail: The headless and live subtrees of kumiko-renderer must not import react-dom, jsdom or renderer-web; the symbol and JSX rules of the shared layer no longer apply to them. The section-fields-raw scope follows the moved headless sources.
  -->
- c00af64: kumiko-renderer-web moves into kumiko-renderer as `@cosmicdrift/kumiko-renderer/web` (with `/web/styles.css` and `/web/theme-plugin`). The old package stays as a deprecated re-export shim until the consumer pass of wave 4. The `package-merge` codemod rewrites imports, package.json dependencies and, new, CSS `@import`/`@plugin`/`@config` specifiers.
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: renderer-web moved into renderer
  detail: The web bindings are exported from @cosmicdrift/kumiko-renderer/web, the stylesheet from @cosmicdrift/kumiko-renderer/web/styles.css and the Tailwind theme plugin from @cosmicdrift/kumiko-renderer/web/theme-plugin. @cosmicdrift/kumiko-renderer-web now only re-exports these and is removed after the consumer pass of wave 4.
  migration: Run bun kumiko-upgrade --apply, or bun kumiko codemod package-merge . --write. It rewrites imports and CSS @import lines of @cosmicdrift/kumiko-renderer-web (including /styles.css and /theme-plugin) to @cosmicdrift/kumiko-renderer/web and replaces the dependency in package.json with kumiko-renderer.
  codemod: scripts/codemod/package-merge.ts
  -->
  
  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: package-merge codemod covers renderer-web and CSS files
  detail: The mapping table of the package-merge codemod gained the renderer-web move into kumiko-renderer/web, and the codemod now also rewrites .css files (@import, @plugin, @config). A @source path into the old package is reported for manual follow-up.
  codemod: scripts/codemod/package-merge.ts
  -->
  
  <!-- kumiko-changes
  feature: renderer-web
  type: improvement
  title: kumiko-renderer-web is a deprecated shim over kumiko-renderer/web
  detail: The package only re-exports @cosmicdrift/kumiko-renderer/web and its theme-plugin, and its styles.css imports the new stylesheet. It is removed after the consumer pass of wave 4.
  migration: Import from @cosmicdrift/kumiko-renderer/web, or run bun kumiko codemod package-merge . --write.
  -->
  
  <!-- kumiko-changes
  feature: guards
  type: improvement
  title: renderer-boundaries guard leaves the web subtree unscanned
  detail: renderer/src/web may use the DOM and every web dependency; the shared renderer root and headless/live must not import it. The tailwind-scan-surface guard follows the new stylesheet location through package exports and shim imports.
  -->
  
  <!-- kumiko-changes
  feature: guards
  type: improvement
  title: comment-lang touched mode pairs renames
  detail: The touched mode diffs a moved file against its old path, so moving a file no longer counts every German comment in it as new.
  -->
  
  <!-- kumiko-changes
  feature: cli
  type: fix
  title: project rebuild keeps blind indexes and aborts without crypto, events prune names its aggregate types
  detail: `kumiko project rebuild` now wires the subject KMS and blind-index key from the env like `schema apply` and `ops backfill-pii`, so rebuilding a PII projection no longer nulls its bidx columns. Without the crypto env an app with PII fields aborts the rebuild unless `--allow-plaintext-pii <reason>` is passed. `kumiko events prune` takes the required `--aggregate-types <a,b>` flag; before, it always failed because pruneEvents needs explicit aggregate types.
  -->
- fd450c2: Screens out of one mould: actionForm result figures, month field, multi-reference links, mailbox screens, document time zone and smaller list, form and GDPR fixes
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: actionForm shows key figures from the handler's success payload
  detail: ActionFormScreenDefinition gets successFacts, a list of { field, label } entries read from the success payload and shown in the success box next to successLinks while the screen stays put. A number or string is one value, an array a comma-separated list of numbers, strings or { label } objects, a missing field is hidden. Mutually exclusive with redirect (boot validator). Default behaviour is unchanged.
  -->
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: A text field with format month renders a native month input
  detail: createTextField({ format: "month" }) renders <input type="month"> and carries YYYY-MM. The schema builder validates the pattern server-side (an empty string is accepted for optional fields). New InputProps kind "month" for custom Input primitives.
  migration: Only custom CorePrimitives.Input implementations with an exhaustive switch over kind need a "month" branch; a text fallback is fine.
  -->
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: Array reference fields render as links in lists
  detail: A reference column over an array field renders one link per entry, labelled from the eagerloaded record or the label lookup, like single references. New CellLinkItem and RuntimeCellLinkItems exports from the headless view model; DataTableCell accepts linkItems.
  -->
  
  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: List empty state, sidebar rail cursor, toolbar description spacing and root form errors
  detail: The empty list no longer shows a second Create button when Create is already in the page header. The sidebar rail edge, which only toggles open and closed, shows a pointer cursor instead of a resize cursor. toolbarDescription always gets the standard bottom spacing, not only with fillsHeight. A server error without a field reference (path "(root)") shows once in the form banner instead of also at a field.
  -->
  
  <!-- kumiko-changes
  feature: renderer-mail-html
  type: improvement
  title: Document dates can print the time in the tenant time zone
  detail: The date helper accepts time=true ({{date value time=true}}). Instants print date and time in the tenant's configured IANA zone (tenant timezone config, UTC without one), offset date-times keep their own wall clock, date-only values print no time. Without time=true nothing changes. formatDocumentDate takes an optional { time, timeZone } argument, DocumentFormat gets timeZone, and TENANT_TIMEZONE_CONFIG_KEY is exported from framework/pipeline.
  -->
  
  <!-- kumiko-changes
  feature: renderer-mail-html
  type: fix
  title: tenantName in the document context falls back to the tenant record
  detail: Without managed-pages there is no branding title, so tenantName was empty. It now falls back to the decrypted name of the tenant record when the tenant feature is mounted.
  -->
  
  <!-- kumiko-changes
  feature: template-resolver
  type: improvement
  title: seedSystemTemplateBundle sets a title per template
  detail: Bundle locale entries accept an optional title, written to the template resource and exported again by the bundle export. SeedSystemTemplateOptions gets title. The template overview shows it instead of the slug.
  -->
  
  <!-- kumiko-changes
  feature: inbound-mail-foundation
  type: improvement
  title: Declarative mailbox list and rename screens
  detail: The feature registers the projectionList mail-accounts (name, address, provider, status, connected; row actions rename and disconnect) and the actionForm mail-account-edit, both restricted to SystemAdmin and TenantAdmin like the handlers. The list shows several mailboxes per tenant, never a credential. Screens are dormant, so the app places the list in its own nav. MAIL_ACCOUNT_LIST_SCREEN_ID and MAIL_ACCOUNT_EDIT_SCREEN_ID are exported.
  migration: Place mail-accounts in the app nav with r.nav; no other change.
  -->
  
  <!-- kumiko-changes
  feature: crypto-shredding
  type: fix
  title: Forgetting a user also removes their unbound pending uploads
  detail: forget-subject for a user deleted only files bound to a record. Uploads the user made but never attached (file refs without an entity id) stayed behind. They are now removed with their bytes, except refs a record still names in a single-file column.
  -->

### Patch Changes

- e3ecf83: The entityEdit discard-confirm test waits for the form's mount effects before it types and clicks
  
  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: The entityEdit discard-confirm test waits for the form's mount effects before it types and clicks
  detail: The test rendered outside act and only waited for the input to appear. Under CPU load the form's mount effects (store subscription, dirty reporting) ran after the click, so the header action still had no discard confirm and the test failed. The render now runs inside act, so the detail query, the commit and the effects settle first. Test-only change, no runtime behavior changes.
  -->
- Updated dependencies [e552c13]
- Updated dependencies [c00af64]
- Updated dependencies [60a29a8]
- Updated dependencies [9400d43]
- Updated dependencies [c00af64]
- Updated dependencies [c00af64]
- Updated dependencies [fd450c2]
  - @cosmicdrift/kumiko-framework@0.377.0
  - @cosmicdrift/kumiko-types@0.377.0

## 0.376.0

### Patch Changes

- Updated dependencies [05ba6c5]
- Updated dependencies [6a15526]
- Updated dependencies [e3e3faa]
  - @cosmicdrift/kumiko-types@0.376.0
  - @cosmicdrift/kumiko-framework@0.376.0
  - @cosmicdrift/kumiko-headless@0.376.0

## 0.375.0

### Patch Changes

- @cosmicdrift/kumiko-framework@0.375.0
  - @cosmicdrift/kumiko-headless@0.375.0
  - @cosmicdrift/kumiko-types@0.375.0

## 0.374.0

### Minor Changes

- 40b8667: actionForm successLinks and resetOnSuccess, field placeholder
  
  An `actionForm` takes `successLinks` (`{ screen, idFrom?, label }[]`, exclusive with `redirect`): after a successful submit the screen stays and shows the success box (`successMessage`, default "Done.") with one link per entry. Targets resolve like `redirect`; the id comes from the handler's success payload, and a link to a record screen without a string id is hidden. `idFrom` is required for a record target (`entityEdit`, `projectionDetail`) and optional for a list, dashboard or form target, which opens without an id; boot rejects a record target without `idFrom`. `resetOnSuccess: true` resets the form to its initial values after a successful submit while the screen stays put. The box disappears with the next edit or submit.
  
  `EditFieldSpec.placeholder` (i18n key, literal as fallback) sets the empty-input hint of single-line text, number and textarea fields on every screen type with edit fields; other field kinds ignore it.
  
  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: actionForm successLinks and resetOnSuccess
  detail: successLinks keeps the actionForm open after a successful submit and lists links resolved like redirect; boot rejects it together with redirect, with an unknown target or with a record target without idFrom. resetOnSuccess clears typed values after success. Role projection drops links to screens the role cannot reach.
  -->
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: Success box with links, form reset and field placeholder
  detail: The actionForm success box shows the default text "Done." (kumiko.actionForm.success) next to successMessage links, resetOnSuccess remounts the form with its initial values, and EditFieldSpec.placeholder reaches text, number and textarea inputs.
  -->
- de5d674: clientAction row actions backed by a client registry
  
  A row action with `kind: "clientAction"` runs a function from a client bundle instead of a write handler. The schema carries `action: "<feature>:<kebab>"`; a client feature registers the function under `ClientFeatureDefinition.clientActions` (merged like `columnRenderers`, last wins with a warning). The handler gets the payload (default `{ id: row.id }`, or the `payload` extractor) and returns `{ ok: true }` or `{ ok: false, message }`. Success shows a toast (`successMessage`, default "Done.") and refetches, a failure shows an error toast, and a throw or an unregistered name shows a generic one and logs the name. `confirm`, `confirmLabel`, `style: "danger"`, `visible`, `icon` and `display` work as on a write handler; `redirect` and `rowClick` do not exist. Toolbar actions do not take it. Boot rejects a name that is not `<feature>:<kebab>`.
  
  auth-email-password registers `auth-email-password:request-password-reset` and `auth-email-password:request-email-verification`, both taking `{ email }`.
  
  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: clientAction row actions
  detail: RowAction gains kind "clientAction" with a client-registered handler name; boot rejects a name that is not <feature>:<kebab>, and the surface keys include its confirm, confirmLabel and successMessage.
  -->
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: Client action registry for row actions
  detail: ClientActionsProvider, ActionNoticeProvider and runClientAction execute clientAction row actions on list, related list and record actions, with confirm, toast feedback and refetch.
  -->
  
  <!-- kumiko-changes
  feature: renderer-web
  type: improvement
  title: ClientFeatureDefinition.clientActions
  detail: Client features register clientAction handlers; createKumikoApp merges them and shows their outcome as toasts.
  -->
  
  <!-- kumiko-changes
  feature: auth-email-password
  type: improvement
  title: Client actions for password reset and email verification
  detail: emailPasswordClient registers auth-email-password:request-password-reset and auth-email-password:request-email-verification for clientAction row actions.
  -->
- 926e08e: Dashboards bound to a record, with header actions, auto refresh and relative times
  
  `DashboardScreenDefinition.record: { param, payloadKey?, query?, titleField? }` ties a dashboard to one record via a URL search param. The id is merged into every panel and `visibleWhen` gate query after `filter`/`timeRange` and before a panel's own `params`; screen-kind panels get none. Without the param the dashboard shows a hint (`kumiko.dashboard.record.missing`) and runs no query. `record.query` loads the record row for the page title (`titleField`), the actions and `refresh.field`.
  
  `actions` puts writeHandler, navigate and clientAction actions in the dashboard header, running on the record row (or `{ id, [payloadKey]: id }` without `record.query`). After a success the record and all panels refetch. The header bar is the shared `HeaderActionsBar` component also used by projectionDetail. Boot rejects actions without `record`, drawer actions, `rowClick` and `redirect`.
  
  `refresh: { seconds } | { field }` polls the record and all panels, never faster than 5 s (`DASHBOARD_MIN_REFRESH_SECONDS`): boot rejects `seconds` below it, a `field` value is clamped at runtime. A running refetch is never stacked and polling stops on unmount.
  
  `valueFormat: { kind: "relativeTime" }` on stat panels and `{ kind: "relativeTime", atMs }` as a text param render epoch ms via `Intl.RelativeTimeFormat` in the user locale ("5 minutes ago", "in 30 seconds") and keep ticking while mounted.
  
  fillAction is only allowed on text, number, decimal and bigInt fields and rejected on password, sensitive and writeOnly ones; an actionForm `load` never fills those fields from the loaded record. The email clientActions answer a 429 with the new `auth.errors.tooManyRequests` instead of the login-specific rate-limit text.
  
  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: Dashboard record binding, header actions, refresh and relative time
  detail: Dashboards take record, actions and refresh; stat panels and text params gain a relativeTime format; the surface keys include kumiko.dashboard.record.missing.
  -->
  
  <!-- kumiko-changes
  feature: framework
  type: breaking
  title: DashboardChartPanel.valueFormat only takes the currency format
  detail: DashboardValueFormat is now a union of DashboardCurrencyFormat and DashboardRelativeTimeFormat. Stat panels take both, chart panels only the currency one, and boot rejects relativeTime on a chart.
  migration: A chart panel that declares valueFormat keeps working with { kind: "currency", currency }. Code that types a chart's valueFormat as DashboardValueFormat should use DashboardCurrencyFormat instead; relativeTime on a chart was never meaningful and now fails boot.
  -->
- 1d72366: Derived list searchability, actionForm load, drawer rowClick
  
  A projectionList over an entity-convention list query whose entity has no searchable field derives `searchable: false` (no search box, no whitelist entry needed); declaring `searchable: true` there fails boot. `ActionFormScreenDefinition.load` (`{ query, idParam? }`) seeds the form from a query keyed by the record id; with `load` no URL param, drawer param or handoff value reaches the form. A `drawer` row action takes `rowClick: true` like `navigate` does, in lists and relatedList sections, and counts toward the one-rowClick limit.
  
  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: Derived list searchability, actionForm load and drawer rowClick
  detail: projectionList searchable is derived false for entity-convention lists without searchable fields (searchable true is rejected at boot), actionForm.load registers a query checked at boot, and a drawer row action may set rowClick, counted with navigate rowClick and rejected on projectionDetail header actions.
  -->
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: actionForm load states and drawer row click
  detail: An actionForm with load queries by the route, drawer or URL id and shows loading, error, not-found and missing-id states; loaded values count as prefill for submitPrefilled. A row click fires a rowClick drawer action in entityList, projectionList and relatedList.
  -->
- c3df9a2: Field prefix, suffix and fill action
  
  `EditFieldSpec` takes `prefix` and `suffix` (an i18n key with the literal as fallback, or `{ field }` for the live value of another form field) and `fillAction` (`{ label, query, field, params? }`). The affixes render beside single-line text and number inputs. The fill button runs `query` with the form values picked by `params` and writes `result[field]` (string or number) into the field, which makes the form dirty and submits the value even on a `readOnly` field. A failed query or a result of another type shows an error under the field.
  
  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: Boot checks for field affixes and fillAction
  detail: Boot fails when a fillAction query is not a registered query handler, or when a { field } affix or a fillAction params source is not a field of the same form.
  -->
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: Input prefix, suffix and fill button
  detail: Text and number inputs show prefix and suffix text, and a fillAction renders a button that fetches a suggestion into the field, also for a readOnly field. The Input primitive takes prefix, suffix and fill; renderer-web draws them beside the input.
  -->
- 8e735ed: progress-list rows take used/limit, an unlimited state and a danger tone
  
  A `progress-list` row may return `used` and `limit` (`number | null`) instead of `value` and `fraction`. The panel shows "used / limit" with the viewer's number format and fills the bar with `used / limit`. `limit: null` shows "used / unlimited" without a bar. The new row field `tone` (`DashboardProgressTone`: `"default" | "danger"`) colors bar and value; used/limit rows turn `danger` automatically once `used >= limit`, and an explicit `tone` wins. `ProgressListRow.fraction` accepts `null` (no bar) and gains `tone`. New translation key `kumiko.dashboard.progress.unlimited` in the defaults and the de, es, fr and it bundles.
  
  <!-- kumiko-changes
  feature: renderer-web
  type: improvement
  title: progress-list rows take used/limit, an unlimited state and a danger tone
  detail: A progress-list row may return used and limit (number or null) instead of value and fraction; limit null shows "used / unlimited" without a bar. Row tone "danger" (automatic once used >= limit in used/limit rows) colors bar and value. ProgressListRow.fraction accepts null and gains tone.
  -->
  
  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: DashboardProgressTone type and unlimited label key
  detail: New exported type DashboardProgressTone for progress-list row tones. The default translations gain kumiko.dashboard.progress.unlimited.
  -->

### Patch Changes

- Updated dependencies [40b8667]
- Updated dependencies [de5d674]
- Updated dependencies [47e3a05]
- Updated dependencies [926e08e]
- Updated dependencies [1d72366]
- Updated dependencies [c3df9a2]
- Updated dependencies [1b710f1]
- Updated dependencies [8e735ed]
- Updated dependencies [fc221ab]
  - @cosmicdrift/kumiko-types@0.374.0
  - @cosmicdrift/kumiko-framework@0.374.0
  - @cosmicdrift/kumiko-headless@0.374.0

## 0.373.0

### Patch Changes

- Updated dependencies [6913834]
- Updated dependencies [6913834]
  - @cosmicdrift/kumiko-framework@0.373.0
  - @cosmicdrift/kumiko-types@0.373.0
  - @cosmicdrift/kumiko-headless@0.373.0

## 0.372.0

### Patch Changes

- 5cd8710: Empty values use one placeholder everywhere
  
  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: Empty values use one placeholder everywhere
  detail: Empty table cells, reference columns, read-only fields and dashboard lists now share one em dash placeholder (exported as EMPTY_VALUE_PLACEHOLDER from the headless package) instead of mixing en and em dashes.
  -->
- 5cd8710: Form errors clear once the user edits the affected field
  
  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: Form errors clear once the user edits the affected field
  detail: In RenderEdit, typing into a field removes that field's server issues and the form-level issues, and dismisses the submit error banner. A version_conflict banner and a delete rejection stay until reloaded or retried. Programmatic value changes (initial, draft restore, action patches) leave errors untouched.
  -->
- 5cd8710: Reference fields and columns link to the referenced record
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: Reference fields and columns link to the referenced record
  detail: A resolved reference in a list column or a read-only field links to the detail screen of the referenced entity when the user may open it, so the link also works in a new tab. Unresolved ids, system labels, multi-reference list cells and cells in a clickable first column or card stay plain text. New useOptionalNav hook returns undefined without a NavProvider.
  -->
- 7c04d2a: Screen-reader labels in the app shell are translated
  
  <!-- kumiko-changes
  feature: renderer-web
  type: fix
  title: Sidebar, breadcrumb, drawer and table labels for screen readers follow the user's language
  detail: The sidebar toggle ("Toggle Sidebar"), the sidebar rail, the title of the mobile sidebar sheet, the breadcrumb landmark, the drawer's close button, the close button of the workspace editor panel and the actions column of tables had hard-coded English names. They now come from the translations in de, en, es, fr and it (`kumiko.sidebar.*`, `kumiko.breadcrumb.label`, `kumiko.list.actions`, `kumiko.dialog.close`).
  -->
- 9bc4bc4: Locked screens with a fallback stay in the schema of tenants without the feature
  
  <!-- kumiko-changes
  feature: personal-access-tokens
  type: fix
  title: Tenants whose tier excludes API tokens now reach the lockedFallbackScreen
  detail: GET /api/schema removed every screen of a feature the tenant has switched off, and the role projection then dropped the navs of other features that pointed at them. The token list screen was gone, so the upgrade screen set via lockedFallbackScreen was never shown. Screens that declare a fallback (and the same-feature screens those fallbacks name) now stay in the schema; the server still rejects their queries and writes with feature_disabled, which makes the renderer show the fallback. Navs, content collections and workspaces of the disabled feature are still removed.
  -->
  
  <!-- kumiko-changes
  feature: personal-access-tokens
  type: improvement
  title: The token list looks like any other Kumiko list
  detail: The create button now sits in the page header next to the title, and an empty list shows the standard hint with a create button. The German title of the list screen is "API-Tokens" instead of "Personal Access Tokens", which also fixes the breadcrumb of the mint screen. Renderer, all apps: a projection list without an entity create button now shows its first primary toolbar action (one that needs no confirmation dialog) in the page header on desktop as well, with its label, instead of in the toolbar row; on phones it already did. On desktop only an icon derived from the action id (or declared on the action) is shown; the plus fallback exists only on phones. Consumers get this after the bump without code changes.
  -->
- Updated dependencies [a4401ab]
- Updated dependencies [de53a14]
- Updated dependencies [7c04d2a]
- Updated dependencies [5cd8710]
- Updated dependencies [236858e]
- Updated dependencies [5cd8710]
- Updated dependencies [27b759f]
- Updated dependencies [221f81c]
- Updated dependencies [dca222d]
- Updated dependencies [2cb8b4f]
- Updated dependencies [5cd8710]
- Updated dependencies [4224023]
- Updated dependencies [9bc4bc4]
- Updated dependencies [7c04d2a]
  - @cosmicdrift/kumiko-framework@0.372.0
  - @cosmicdrift/kumiko-headless@0.372.0
  - @cosmicdrift/kumiko-types@0.372.0

## 0.371.1

### Patch Changes

- @cosmicdrift/kumiko-framework@0.371.1
  - @cosmicdrift/kumiko-headless@0.371.1
  - @cosmicdrift/kumiko-types@0.371.1

## 0.371.0

### Patch Changes

- 5a822b2: Consumer findings from the second rollout wave
  
  <!-- kumiko-changes
  feature: server-runtime
  type: improvement
  title: Default mail resolveEmail finds users of any tenant
  detail: The default resolveEmail of the mail boot option loads the user by id only. Rows in read_users carry the system tenant, so the former tenantId filter returned null for every real tenant.
  -->
  
  <!-- kumiko-changes
  feature: server-runtime
  type: improvement
  title: extraContext factories see the boot env, billing hook and new exports
  detail: The merged env, including the defaults of declarative boot options such as FILE_STORAGE_PROVIDER from fileStorage, is passed to extraContext factories as env. resolveBillingOption, parseRunMode, HostDispatchFn, buildDemoModeRoute and withDemoReadOnlyFetch are exported from the package index. The billing boot option accepts afterSync.
  -->
  
  <!-- kumiko-changes
  feature: file-provider-s3
  type: improvement
  title: S3 endpoint over http outside production
  detail: s3EndpointSchema rejects http on non-loopback hosts only when NODE_ENV=production, so compose hostnames such as minio work in smoke setups.
  -->
  
  <!-- kumiko-changes
  feature: auth-foundation
  type: improvement
  title: Boot warning when anonymous routes run without anonymousAccess
  detail: A boot warning names anonymousAccess when host-routing, managed-pages or legal-pages is mounted without it; anonymous requests get no tenant until the option is set.
  -->
  
  <!-- kumiko-changes
  feature: billing-foundation
  type: improvement
  title: Billing webhook sync exposes afterSync
  detail: The billing webhook sync calls afterSync({ tenantId, tier, changed, event }) after every webhook, with changed false when the tier stayed the same.
  -->
  
  <!-- kumiko-changes
  feature: delivery
  type: improvement
  title: Unsubscribe endpoint answers form posts with an HTML page
  detail: POST on the delivery unsubscribe route returns an HTML confirmation page for a form post and JSON for a bare POST. The behavior is unchanged; this only documents it.
  migration: Clients that post the unsubscribe form expect HTML, API clients that post without a form content type expect JSON. No code change is needed.
  -->
  
  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: Dry-run env table and boot check respect required overrides and the fileStorage default
  detail: The env table of KUMIKO_DRY_RUN_ENV=boot shows a variable as required when the app schema overlays required() on an optional field, and the error says required. The schema-cli boot check applies runProdApp's fileStorage default instead of demanding FILE_STORAGE_PROVIDER.
  -->
  
  <!-- kumiko-changes
  feature: testing
  type: improvement
  title: Scaffold test:dom passes without test files
  detail: The scaffold sets test:dom to pass without test files and adds the devDependencies @testing-library/react, @testing-library/dom and @happy-dom/global-registrator.
  -->
  
  <!-- kumiko-changes
  feature: guards
  type: improvement
  title: Pre-push shim stops at the repo boundary, nearest kumiko.json wins, process.env guard covers bin
  detail: The pre-push shim searches upward only through ancestors up to the git root and fails with a message when nothing is found. findLocalRepo prefers the nearest kumiko.json over the git root. guard-no-direct-process-env scans bin/**/*.ts including bin/ops.
  -->
  
  <!-- kumiko-changes
  feature: dev-server
  type: improvement
  title: composeGdprStack access, composePagesStack terms, migrate-step project name
  detail: composeGdprStack({ access }) is passed to compliance-profiles and composeOpsStack({ access }) to delivery as their handler roles. composePagesStack({ terms }) is passed to legal-pages. DevHostDispatch and DevHostDispatchResult are exported. The migrate-step.sh template and the managed pre-push template follow the show-pony version, with the compose project name taken from docker compose config.
  -->
  
  <!-- kumiko-changes
  feature: cli
  type: improvement
  title: kumiko codemod lists and runs codemods
  detail: kumiko codemod lists the codemods without a name. kumiko codemod <name> runs one against the current directory as a dry run and applies it with --write.
  -->
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: Missing-screen page spaces title and hint like other cards
  detail: The page-not-available card renders title and hint through the Card title and subtitle slots.
  -->
  
  <!-- kumiko-changes
  feature: locale-de
  type: improvement
  title: errors.demoReadOnly translated
  detail: The read-only demo error has German copy in the informal and formal catalogs.
  -->
  
  <!-- kumiko-changes
  feature: locale-es
  type: improvement
  title: errors.demoReadOnly translated
  detail: The read-only demo error has Spanish copy.
  -->
- Updated dependencies [5a822b2]
  - @cosmicdrift/kumiko-framework@0.371.0
  - @cosmicdrift/kumiko-headless@0.371.0
  - @cosmicdrift/kumiko-types@0.371.0

## 0.370.0

### Minor Changes

- 2930518: Template variable labels can be i18n keys
  
  <!-- kumiko-changes
  feature: template-resolver
  type: improvement
  title: templateVariable label accepts an i18n key; the designer shows the translation instead of the raw name
  detail: A label given as i18n key (templateVariable.text({ label: "billing:mail.variable.invoiceNumber" }) plus r.translations in each locale) is translated in the designer's variable rail, in the chips on the paper, in the steps and repeat block heads, in the placeholder, button, repeat and steps pickers of the editor toolbar and in the missing-variables footer; the raw variable name stays visible as tooltip. Plain-text labels keep working, a key without translation falls back to the key text. The server preview (sampleValuesFor, now with an optional labelText translator) names sample values by the translated label in the draft's locale. variableLabelMap in document-designer now takes the translator as first argument. VariableChips in the renderer takes optional labels.
  -->

### Patch Changes

- Updated dependencies [8ff5d19]
- Updated dependencies [79a0aa6]
- Updated dependencies [8ff5d19]
- Updated dependencies [4a6e151]
- Updated dependencies [c051152]
- Updated dependencies [8ff5d19]
- Updated dependencies [8ff5d19]
  - @cosmicdrift/kumiko-framework@0.370.0
  - @cosmicdrift/kumiko-types@0.370.0
  - @cosmicdrift/kumiko-headless@0.370.0

## 0.369.0

### Minor Changes

- 57c0cff: Tenant admins edit their own mail server in the settings
  
  <!-- kumiko-changes
  feature: mail-transport-smtp
  type: breaking
  title: Tenant admins edit their own SMTP server on the Email sending screen
  detail: mail-foundation's provider key and the SMTP keys (host, port, SSL/TLS, user name, sender address) carry settings masks, so the generated Settings-Hub shows tenant admins one Email sending form: the provider choice, the chosen provider's connection fields and its password, each field with a help text and every label in English, German and Spanish, saved together by one Save button in one /api/batch. Switching the provider swaps the fields at once; fields of a provider that is not selected are not saved. A selector owner's selection screen (`<owner>-tenant-selection`) now carries the plugins' config keys (field id `<owner>-<key>`) and secrets (field id `<plugin>-<key>`, listed in the new ConfigEditScreenDefinition.secretKeys) behind a visible condition on the provider field; the separate `<plugin>-tenant` and `<plugin>-tenant-secrets` screens and their dashboard panels are gone, and so is the `config.settings.saveProvider` label. A secret with its own writeRoles stays on the global secrets screen. Boot validation checks every secretKeys field (tenant scope, writeOnly text, declared secret). The configEdit renderer loads secretKeys fields from secrets:query:list (set or unset, no preview), writes them with secrets:write:set or secrets:write:delete in the same batch, and leaves hidden fields out. The provider key is no longer required: empty means the tenant has no own server and the platform sends, so readiness no longer reports it as missing (createTransportForTenant still throws on an empty provider). The provider and SMTP keys are written by TenantAdmin and the system identity, no longer by SystemAdmin, because a platform-level provider would reach every tenant without that tenant's password. The secrets set and delete handlers also admit the system identity, so server code stores a tenant secret via dispatchSystemWrite through the same key and value checks as an admin; the settings screens keep showing only the human roles. The provider choice shows each plugin's `<feature>.settings` name, also for a plugin without settings of its own, and keeps the English name when a locale feature mounted earlier declares the same key in its own language only. A MailTransportPlugin with `selectableInSettings: false` stays allowed on the server but is not offered in the form; the in-memory transport sets it, because apps mount it next to smtp in production and a tenant admin picking it would drop every mail. A plugin's secrets section takes an optional `<feature>.settings.secrets` title (SMTP password under "SMTP sign-in").
  migration: E2E specs that used the testIds `dashboard-panel-<plugin>-tenant`, `dashboard-panel-<plugin>-tenant-secrets` or the separate secret input of these screens address the fields of `<owner>-tenant-selection` instead (one Save). Code that wrote these keys as a SystemAdmin user writes them as the tenant's TenantAdmin or via dispatchSystemWrite. Apps that relied on readiness flagging an empty provider check it themselves.
  -->

### Patch Changes

- Updated dependencies [57c0cff]
- Updated dependencies [57c0cff]
- Updated dependencies [a4cab24]
  - @cosmicdrift/kumiko-types@0.369.0
  - @cosmicdrift/kumiko-framework@0.369.0
  - @cosmicdrift/kumiko-headless@0.369.0

## 0.368.0

### Patch Changes

- be3c6eb: A locked screen's fallback page gets the fallback's title in the header
  
  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: A screen that falls back via visibleWhen shows the fallback's title
  detail: When visibleWhen locks a screen and its fallback renders instead, the header no longer stays empty. It shows the title of the fallback screen (resolved like any other screen title, from its nav label), never the locked screen's. A fallback without a title still leaves the header empty. PageHeader takes a new breadcrumbScreenId prop for this.
  -->
- Updated dependencies [133ef08]
- Updated dependencies [fbc0759]
- Updated dependencies [7949df2]
- Updated dependencies [39b5de4]
- Updated dependencies [39b5de4]
- Updated dependencies [478ee1f]
- Updated dependencies [1404b33]
  - @cosmicdrift/kumiko-framework@0.368.0
  - @cosmicdrift/kumiko-types@0.368.0
  - @cosmicdrift/kumiko-headless@0.368.0

## 0.367.0

### Minor Changes

- 10de2c0: projectionDetail title fix and folder picker through the file Input primitive
  
  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: projectionDetail no longer shows an empty type-title block above the record
  detail: The projectionDetail shim dropped recordTitleField, so the duplicate-title fix never applied to real projectionDetail screens. The synthesized edit screen now carries it, and the page header shows the record title once.
  -->
  
  <!-- kumiko-changes
  feature: renderer-web
  type: improvement
  title: Folder picker through the file Input primitive
  detail: Input kind "file" takes directory, onFilesPicked (files with webkitRelativePath, nothing is uploaded), pickLabel for the button text and testId (hidden input gets testId-input, button testId-pick). New platform-neutral type PickedFile. directory is web-only and ignored by native implementations.
  -->
- a0db2ac: Unavailable-screen empty state, projectionDetail title, folder picker
  
  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: A route to a screen missing from the schema shows an empty state
  detail: A tenant-disabled feature, stale link or typo no longer falls back to the first feature or shows "Screen not found: <qn>". The app renders "This page is not available" with a button to the landing screen; the qualified name only goes to the console. New i18n keys kumiko.screen-missing.title, .hint and .home (en, de, es). The access-denied banner of KumikoScreen and the toolbar drawer is now translated too (kumiko.screen-access-denied.title) and no longer prints the qualified name.
  migration: e2e checks on the text "Screen not found" should use the testId kumiko-screen-not-found; the testIds are unchanged.
  -->
  
  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: projectionDetail drops the duplicate title block
  detail: A screen with recordTitleField no longer repeats the screen title above the form when the page header already shows the record title.
  -->
  
  <!-- kumiko-changes
  feature: renderer-web
  type: improvement
  title: FileUploadInput folder mode
  detail: FileUploadInput takes directory (sets webkitdirectory and multiple) and onFilesPicked. In directory mode it uploads nothing and hands the picked File[] with webkitRelativePath to the callback. Web-only: the input is not part of the cross-platform primitive contract.
  -->

### Patch Changes

- Updated dependencies [f6b1803]
- Updated dependencies [f6b1803]
- Updated dependencies [f6b1803]
- Updated dependencies [f6b1803]
- Updated dependencies [f6b1803]
- Updated dependencies [f6b1803]
- Updated dependencies [04bf143]
  - @cosmicdrift/kumiko-types@0.367.0
  - @cosmicdrift/kumiko-framework@0.367.0
  - @cosmicdrift/kumiko-headless@0.367.0

## 0.366.0

### Minor Changes

- 3d58dea: Error boundaries keep a render error from blanking the whole page
  
  <!-- kumiko-changes
  feature: renderer-web
  type: improvement
  title: A throwing screen shows an error card instead of a blank page
  detail: createKumikoApp wraps the active screen in a boundary that keeps the shell and navigation visible, shows a card with the screen name and a reload action, and resets on route change. A second boundary around the whole app shows a minimal provider-free fallback. Both log the error with console.error. createKumikoApp takes an onError option for telemetry. kumiko-testing/e2e exports boundaryGuardedTest, a plain Playwright test that fails a spec when a boundary caught an error; the seeded test builds on it.
  -->

### Patch Changes

- 7053800: The registrar takes one object per call: r.writeHandler, r.queryHandler, r.entity, r.requires and r.hook lose their positional forms
  
  <!-- kumiko-changes
  feature: framework
  type: breaking
  title: Registrar methods take a single object, positional calls throw at registration
  detail: |
    r.writeHandler, r.queryHandler, r.entity, r.requires and r.hook now take one object. The positional overloads are gone from the types and throw when the feature is defined, with a message that points at the codemod. The throw is removed in the first release after 2026-10-29.
  
    writeHandler (queryHandler is the same shape):
      before: r.writeHandler("order:archive", schema, handler, { access });
      after:  r.writeHandler({ name: "order:archive", schema, handler, access });
  
    hook (type picks the handler shape, target is a name, a list or { allOf }):
      before: r.hook("postSave", "order", handler, { escapeHatch });
      after:  r.hook({ type: "postSave", target: "order", handler, escapeHatch });
  
    entity and requires:
      before: r.entity("order", definition, { table: ordersTable });  r.requires("auth", "tenant");
      after:  r.entity({ name: "order", ...definition, backingTable: ordersTable });  r.requires({ features: ["auth", "tenant"] });
  
    registerEntityCrud is no longer exported from @cosmicdrift/kumiko-framework/engine; call r.crud(name, entity, options) instead. The entity option { table } is now backingTable on the r.entity object and lands in the feature's entityTables, not in its entities. HookDefinition and EntityObjectDefinition are exported from @cosmicdrift/kumiko-types. Hook definitions are checked per type: validation takes no escapeHatch, phase only exists on postSave and postDelete, and { allOf } is not accepted on preSave.
  migration: Run `bun kumiko-upgrade --apply`. It rewrites every positional r.writeHandler, r.queryHandler, r.entity, r.requires, r.hook and registerEntityCrud call to the object form. Calls it cannot resolve statically (a spread argument, a registrar that is not typed as FeatureRegistrar) are listed as manual work with file and line; rewrite those by hand.
  codemod: scripts/codemod/object-form.ts
  manualAfterCodemod: true
  -->
- Updated dependencies [22b7f6e]
- Updated dependencies [15d76a8]
- Updated dependencies [8a7d835]
- Updated dependencies [7053800]
- Updated dependencies [3d58dea]
- Updated dependencies [5df8e3a]
- Updated dependencies [22b7f6e]
- Updated dependencies [7053800]
  - @cosmicdrift/kumiko-framework@0.366.0
  - @cosmicdrift/kumiko-types@0.366.0
  - @cosmicdrift/kumiko-headless@0.366.0

## 0.365.1

### Patch Changes

- Updated dependencies [93e1a7d]
- Updated dependencies [9a8abc9]
- Updated dependencies [34530bf]
- Updated dependencies [8633239]
- Updated dependencies [34530bf]
- Updated dependencies [34530bf]
  - @cosmicdrift/kumiko-framework@0.365.1
  - @cosmicdrift/kumiko-types@0.365.1
  - @cosmicdrift/kumiko-headless@0.365.1

## 0.365.0

### Patch Changes

- 7e1b974: Console-spy tests only count the messages of the code under test
  
  <!-- kumiko-changes
  feature: framework
  type: fix
  title: Console-spy tests only count the messages of the code under test
  detail: Unit tests that asserted a silent console.warn/error ran in a process shared with other test files and picked up unrelated async warnings. They now filter the spied calls to the messages the tested code produces. No runtime change.
  -->
- b6b75fa: List search keeps the newest typed text; file lists tolerate duplicate ids; date ranges and locked selects validate correctly
  
  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: List search keeps the newest typed text; file lists tolerate duplicate ids; date ranges and locked selects validate correctly
  detail: A late echo of an older debounced search emit no longer overwrites newer typing. Duplicate file ids no longer collide as React keys. An inverted date range is swapped only when both bounds parse. Select rules on writeExcluded or readOnly fields are now checked by the form schema.
  -->
- efa6253: Statutory system writes skip the select-option check; isUnchangedValue is shared with the form
  
  <!-- kumiko-changes
  feature: framework
  type: fix
  title: Retention and erasure writes skip the select-option rule
  detail: Framework system-user updates that name a writePurpose (retention, erasure) are no longer blocked by conditional select options. The null-clear comparison helper isUnchangedValue moved to engine/screen-helpers and is exported from ui-types so the renderer form and the executor share one definition.
  -->
- Updated dependencies [cd16f29]
- Updated dependencies [72a5c9c]
- Updated dependencies [72a5c9c]
- Updated dependencies [7aa3223]
- Updated dependencies [efa6253]
- Updated dependencies [7e1b974]
- Updated dependencies [ec7d696]
- Updated dependencies [efa6253]
- Updated dependencies [efa6253]
- Updated dependencies [efa6253]
- Updated dependencies [fbc6938]
- Updated dependencies [5a1cdc1]
- Updated dependencies [efa6253]
- Updated dependencies [80e2132]
- Updated dependencies [72a5c9c]
- Updated dependencies [82dc9a4]
- Updated dependencies [82dc9a4]
- Updated dependencies [eef5ff1]
- Updated dependencies [eef5ff1]
- Updated dependencies [82dc9a4]
- Updated dependencies [eef5ff1]
- Updated dependencies [82dc9a4]
- Updated dependencies [eef5ff1]
- Updated dependencies [eef5ff1]
- Updated dependencies [2a33c8d]
- Updated dependencies [eef5ff1]
- Updated dependencies [eef5ff1]
- Updated dependencies [efa6253]
- Updated dependencies [59bbd15]
- Updated dependencies [72a5c9c]
- Updated dependencies [efa6253]
- Updated dependencies [efa6253]
- Updated dependencies [72a5c9c]
- Updated dependencies [a546703]
- Updated dependencies [72a5c9c]
- Updated dependencies [efa6253]
- Updated dependencies [5c276e6]
- Updated dependencies [21c5cbc]
- Updated dependencies [fbc6938]
- Updated dependencies [efa6253]
- Updated dependencies [72a5c9c]
- Updated dependencies [efa6253]
- Updated dependencies [b6b75fa]
- Updated dependencies [0f8bff5]
- Updated dependencies [067aa7b]
- Updated dependencies [efa6253]
- Updated dependencies [efa6253]
- Updated dependencies [72a5c9c]
- Updated dependencies [72a5c9c]
- Updated dependencies [efa6253]
- Updated dependencies [82dc9a4]
- Updated dependencies [72a5c9c]
  - @cosmicdrift/kumiko-framework@0.365.0
  - @cosmicdrift/kumiko-types@0.365.0
  - @cosmicdrift/kumiko-headless@0.365.0

## 0.364.0

### Patch Changes

- 15039ce: A screen gated by visibleWhen stays mounted when a live refetch of the gate query fails
  
  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: A failed refetch of a visibleWhen gate no longer unmounts a screen that is already showing
  detail: ScreenVisibilityGate used to fail closed on every error, so one failed live refetch (SSE reconnect, a short 5xx) removed the content and reset unsaved form input. Only the first evaluation fails closed now; after the content was shown, an error keeps it mounted as long as the last good data still matches the condition. The dashboard panel retry path is unchanged.
  -->
- 15039ce: Multi-select options held at mount stay visible but fixed when unavailable; stored currency codes and mixed arrays render sensibly
  
  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: A held multiSelect value that optionsAvailabilityQuery marks unavailable stays listed but cannot be removed
  detail: The keep-listed set is taken from the values present when the field mounted, not from the live value. In the checkbox grid the entry is rendered disabled and select-all/deselect-all leave it as is; in the combobox a removal is merged back into the value. Previously unchecking such a role hid it for good while the write path kept it, so the form reported a removal that never happened. A stored lower-case currency code such as usd is normalised to upper case instead of falling back to the field currency, and array values with a non-string element keep their string entries instead of being treated as empty.
  -->
- 7482ee2: Screen fallback access, projectionDetail back navigation and stricter prefill
  
  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: Screen fallback access, projectionDetail back navigation and stricter prefill
  detail: A visibleWhen fallback screen the user may not access now shows the standard unavailable notice instead of a "Screen not found" error. The not-found state of a projectionDetail honours returnTo for its back button. Embedded-list prefill rejects calendar-invalid dates, timestamps with numeric offsets and decimals beyond the safe range, and an empty number param keeps the field default instead of becoming 0.
  -->
- Updated dependencies [8e81d73]
- Updated dependencies [e9b032f]
- Updated dependencies [cfbffba]
- Updated dependencies [15039ce]
- Updated dependencies [8e81d73]
- Updated dependencies [6b1567e]
- Updated dependencies [2b255c2]
- Updated dependencies [8e81d73]
- Updated dependencies [8be3807]
- Updated dependencies [8e81d73]
- Updated dependencies [15039ce]
- Updated dependencies [fd5009a]
- Updated dependencies [fd5009a]
- Updated dependencies [8e81d73]
- Updated dependencies [15039ce]
- Updated dependencies [8e81d73]
- Updated dependencies [8e81d73]
- Updated dependencies [dfb2523]
- Updated dependencies [8fb6aa6]
- Updated dependencies [7482ee2]
- Updated dependencies [8e81d73]
- Updated dependencies [5a39305]
- Updated dependencies [8e81d73]
- Updated dependencies [fd5009a]
- Updated dependencies [f1b4367]
- Updated dependencies [fd5009a]
- Updated dependencies [15039ce]
- Updated dependencies [22f40e1]
- Updated dependencies [5a2bea5]
- Updated dependencies [7482ee2]
- Updated dependencies [7482ee2]
- Updated dependencies [7482ee2]
- Updated dependencies [7482ee2]
- Updated dependencies [7482ee2]
- Updated dependencies [7482ee2]
- Updated dependencies [8e81d73]
- Updated dependencies [15039ce]
- Updated dependencies [b5a6395]
- Updated dependencies [fd5009a]
- Updated dependencies [55f003d]
- Updated dependencies [fd5009a]
- Updated dependencies [8e81d73]
  - @cosmicdrift/kumiko-framework@0.364.0
  - @cosmicdrift/kumiko-types@0.364.0
  - @cosmicdrift/kumiko-headless@0.364.0

## 0.363.0

### Patch Changes

- b022cca: Document PDFs are rendered from stored templates by renderer-puppeteer-client

  <!-- kumiko-changes
  feature: renderer-foundation
  type: breaking
  title: document-pdf requests name a template, the response carries fileName
  detail: The document-pdf payload is { slug, locale, variables } instead of ready HTML in content. The response has a fileName, RendererContext gets an optional filesForTenant (file access per tenant) and RendererError has the new code unavailable for a renderer backend that cannot be reached.
  migration: |
    Callers that sent `payload: { content }` switch to a document-pdf template and pass slug, locale and variables (money-horse credit-schedule-pdf follows in #621); renderer-pdf callers pass slug and locale too. The enterprise package @cosmicdriftgamestudio/kumiko-renderer-puppeteer-client no longer builds against these types and is replaced by @cosmicdrift/kumiko-renderer-puppeteer-client.
  -->

  <!-- kumiko-changes
  feature: renderer-puppeteer-client
  type: breaking
  title: renders document-pdf from templates, adds renderAndStorePdf, the rendered-pdf entity and puppeteer-status
  detail: The plugin resolves the document-pdf template and its pdf-layout (header, signature, footer), embeds every image as a data URI and sends finished HTML to the puppeteer-service. renderAndStorePdf(ctx, { slug, locale, variables, attachTo? }) stores the PDF as a file and a rendered-pdf record with the template and layout version. The puppeteer-status query reports whether the service answers; while it does not, rendering fails with PuppeteerUnavailableError (HTTP 503, puppeteer_unavailable). The feature adds the table rendered_pdfs.
  migration: |
    Call renderAndStorePdf(ctx, { slug, locale, variables, attachTo? }) from a write handler; no escape hatch or rendererDb is needed because the tenant db also reads system templates and files. Apps that mount renderer-puppeteer-client need a schema migration for rendered_pdfs (`kumiko schema generate`). PUPPETEER_SERVICE_URL and PUPPETEER_AUTH_TOKEN stay as before. image-snapshot requests are unchanged.
  -->

  <!-- kumiko-changes
  feature: delivery
  type: improvement
  title: Mails can attach a PDF that is rendered from a document template when the mail is sent
  detail: notify data.attachments accepts { kind: "rendered-pdf", templateSlug, variables, fileName, locale? }. The send job renders the PDF through the document-pdf renderer, so the job payload carries the variables (at most 64000 bytes as JSON), not the bytes. Variables are stored in the job payload, so keep personal data out of them or accept that retention.
  -->

  <!-- kumiko-changes
  feature: channel-email
  type: improvement
  title: Email channel sends rendered-pdf attachments
  detail: The channel resolves rendered-pdf entries from notify data next to file entries; without a locale the message locale is used. A render failure fails the send job, so the retry runs it again.
  -->

  <!-- kumiko-changes
  feature: renderer-mail-html
  type: improvement
  title: Images in layout regions, exported document-kit helpers
  detail: A mail layout region can contain images (data-resource) that are sent as inline attachments. The document helpers (createDocumentHandlebars, compileDocumentSource, readDocumentFormat, readTenantName, resolveResourceFileRefs, collectRegionResourceKeys, mergeResourceFileRefs) are exported, so other renderers format documents the same way.
  -->

  <!-- kumiko-changes
  feature: renderer-puppeteer-client
  type: improvement
  title: The service performs no network fetches
  detail: Only data:, about: and blob: requests are allowed, everything else is aborted. The client embeds all resources as data URIs, so there is no DNS rebinding and no reachable node IP or kubelet. Margins accept 0.
  -->

  <!-- kumiko-changes
  feature: renderer-foundation
  type: improvement
  title: renderer plugins can preview a document
  detail: RendererPlugin gets the optional capability previewDocument(req, ctx), which returns the filled-in body and layout regions without calling the print service. template-resolver:query:preview with kind document-pdf uses it, so the editor shows replaced placeholders and the resource and required-placeholder checks; without such a plugin the preview keeps returning the body and raw layout.
  -->

  <!-- kumiko-changes
  feature: template-resolver
  type: fix
  title: Preview uses the examples of a stored or draft variable schema
  detail: A template's variableSchema kept only type and required, label and example were dropped, so the preview showed [name] instead of the declared example. The schema now keeps label and example, for mail and document previews.
  -->

- a12e094: propertyOf type guard and fewer unchecked casts in the UI packages

  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: propertyOf type guard and fewer unchecked casts in the UI packages
  detail: "@cosmicdrift/kumiko-types/type-guards" exports propertyOf, which reads one property off an unknown value. Headless, renderer, renderer-web and dispatcher-live replace unchecked as-casts and globalThis probes with it and with narrowing. Behavior stays the same for well-formed input; a format spec, upload response or stream event with a wrongly typed property is now ignored instead of passed through.
  -->

- Updated dependencies [045f886]
- Updated dependencies [a12e094]
- Updated dependencies [58452ae]
- Updated dependencies [09a4aa2]
- Updated dependencies [fcd6eb4]
- Updated dependencies [2972bc2]
- Updated dependencies [2972bc2]
- Updated dependencies [ef689d8]
- Updated dependencies [4a748c3]
- Updated dependencies [cbed66e]
- Updated dependencies [366d89f]
- Updated dependencies [a12e094]
  - @cosmicdrift/kumiko-framework@0.363.0
  - @cosmicdrift/kumiko-types@0.363.0
  - @cosmicdrift/kumiko-headless@0.363.0

## 0.362.0

### Patch Changes

- 0e8fe37: `entityList` accepts `allowCreate: false` to hide that list's "+ New" button and empty-state create action. Unlike `allowCreate: false` on an `entityEdit` screen, the entity's edit screen keeps its create branch, so a custom action can still open it with a prefill.

  <!-- kumiko-changes
  feature: types
  type: improvement
  title: EntityListScreenDefinition.allowCreate
  detail: allowCreate false hides the list's create button and empty-state create action; the entity's edit screen keeps its create branch.
  -->

  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: entityList honours allowCreate false
  detail: EntityListBody passes no onCreate when the list sets allowCreate false.
  -->

- e5c2657: A declared primaryAction with an icon is icon-only in the phone header

  Regardless of confirm or style; the label is the button's aria-label and title. Without an icon it stays a text button. The ui-walkthrough terminate sample uses the circle-stop icon, since a bare x reads as close.

  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: A declared primaryAction with an icon is icon-only in the phone header
  -->

- Updated dependencies [0e8fe37]
- Updated dependencies [61f7dd2]
- Updated dependencies [b6870d9]
- Updated dependencies [e5c2657]
- Updated dependencies [e5c2657]
- Updated dependencies [e5c2657]
- Updated dependencies [e5c2657]
- Updated dependencies [75d3e38]
- Updated dependencies [ef14b5a]
  - @cosmicdrift/kumiko-types@0.362.0
  - @cosmicdrift/kumiko-framework@0.362.0
  - @cosmicdrift/kumiko-headless@0.362.0

## 0.361.0

### Minor Changes

- a3a51aa: An edit field can be pre-filled when the create form opens. `{ field: "date", prefill: { kind: "today" } }` fills a date field with today's calendar date in the user's time zone, `{ field: "inspector", prefill: { kind: "currentUser", property: "displayName" } }` (or `email`, `id`) fills from the signed-in user. Only empty values are filled, the update form and values from URL params or a handoff are never touched, and unlike a field `default` nothing is applied server-side. The auth session now provides the user through the new `CurrentUserProvider` / `useOptionalCurrentUser()` renderer context, and `user:me` additionally returns `effectiveTimeZone`, the user's effective IANA zone (own setting, else tenant, else UTC); without a user zone the locale resolver's zone is used.

  <!-- kumiko-changes
  feature: types
  type: improvement
  title: EditFieldSpec.prefill
  detail: New EditFieldPrefill, today or currentUser with displayName, email or id, on the object form of EditFieldSpec.
  -->

  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: Boot check for edit field prefill
  detail: validateBoot allows today only on date fields, currentUser displayName and email only on text fields and id on text or reference fields.
  -->

  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: Create form prefill and CurrentUserProvider
  detail: EntityEditCreateBody applies prefill to empty initial values. New exports CurrentUser, CurrentUserProvider and useOptionalCurrentUser.
  -->

  <!-- kumiko-changes
  feature: user
  type: improvement
  title: user:me returns effectiveTimeZone, SessionProvider provides the current user
  detail: The me query adds effectiveTimeZone (ctx.tz.user), CurrentUserProfile.effectiveTimeZone is parsed by fetchCurrentUser and SessionProvider wraps its children in CurrentUserProvider.
  -->

- a3a51aa: An `entityEdit` screen can show an existing record as a read-only view. `readOnly: { field: "acknowledged", eq: true }` (any `FieldCondition`) is evaluated against the loaded record only and never applies to the create form. While it holds, every field including file upload and embedded-list row actions is disabled, and the screen has no save, discard or delete button and no unsaved-changes footer; record actions and cancel stay. The title resolves `screen:<id>.view.title` first and falls back to `screen:<id>.title`. This is UI only: write protection still comes from access rules and handlers on the server.

  <!-- kumiko-changes
  feature: types
  type: improvement
  title: entityEdit screens accept a readOnly condition
  detail: EntityEditScreenDefinition.readOnly is a FieldCondition evaluated against the loaded record. UI only, the server is not affected.
  -->

  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: Boot check for the entityEdit readOnly condition
  detail: validateBoot rejects a screen readOnly condition whose field is not a field of the screen's entity.
  -->

  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: Read-only view mode for entityEdit
  detail: RenderEdit takes viewMode, which disables all fields and removes submit, discard, delete and the dirty footer while keeping record actions and cancel. The update body sets it when screen.readOnly holds for the record and resolves screen:<id>.view.title before screen:<id>.title.
  -->

- a3a51aa: An embedded list field on an edit screen can lock parts of its table. `{ field: "checkpoints", embeddedList: { readOnlyCells: ["text"], fixedRows: true } }` shows the named columns as non-editable cells and removes add, remove, duplicate and move (including Tab-appends-a-row and pasting past the last row), while the other cells stay editable. Boot validation rejects `embeddedList` on a field that is not an embedded list and `readOnlyCells` that are not sub-fields.

  <!-- kumiko-changes
  feature: types
  type: improvement
  title: EditFieldSpec.embeddedList for read-only cells and fixed rows
  detail: New EmbeddedListEditSpec with readOnlyCells and fixedRows on the object form of EditFieldSpec.
  -->

  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: Boot check for embeddedList on edit fields
  detail: validateBoot requires the field to be an embedded list and every readOnlyCells entry to be a sub-field.
  -->

  <!-- kumiko-changes
  feature: headless
  type: improvement
  title: Edit view model carries read-only cells and fixed rows
  detail: EmbeddedListCellViewModel.readOnly and EditFieldViewModel.embeddedListFixedRows are derived from EditFieldSpec.embeddedList.
  -->

  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: EmbeddedListColumn.readOnly and EmbeddedListInput fixedRows
  detail: EmbeddedListField forwards both, skips readOnly columns when pasting and never appends rows from a paste when rows are fixed.
  -->

  <!-- kumiko-changes
  feature: renderer-web
  type: improvement
  title: Embedded list input honours readOnly cells and fixed rows
  detail: A readOnly column renders disabled cells; fixedRows hides the actions column, the add button and the empty-state button and stops Tab/Enter from appending a row.
  -->

- a3a51aa: A select sub-field of an embedded list can be shown as segmented buttons in its table cell. Declare `display: "radio"` on the sub-field, the same option a single select field already has; the default in a cell stays a dropdown.

  <!-- kumiko-changes
  feature: types
  type: improvement
  title: display on embedded select sub-fields
  detail: The select variant of EmbeddedSubFieldDef accepts display radio or dropdown.
  -->

  <!-- kumiko-changes
  feature: headless
  type: improvement
  title: Embedded list cells carry the select display
  detail: EmbeddedListCellViewModel.display is taken from the sub-field.
  -->

  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: EmbeddedListColumn.display
  detail: EmbeddedListField forwards the select display to the EmbeddedListInput primitive.
  -->

  <!-- kumiko-changes
  feature: renderer-web
  type: improvement
  title: Segmented select in embedded list cells
  detail: A select column with display radio renders the SegmentedSelect control, now in its own module so the embedded list input can use it.
  -->

- a3a51aa: An entity can declare `lockedWhen: FieldCondition`, for example `lockedWhen: { field: "status", eq: "closed" }`. The event-store executor refuses `update` and `delete` on a stored row whose state meets the condition, so generic CRUD, custom handlers (whatever they return), nested `ctx.write` and jobs running as a regular user are all covered. The write answers 409 `record_locked` (`errors.recordLocked`) and the transaction rolls back, so no event is written. The check reads the state before the write, so the write that sets the lock still passes. A row that lacks the condition field counts as locked. The check runs after the entity and field ownership checks and before the event append, so a caller without write rights sees `ownership_denied`, not 409. `forget` (Art. 17) never checks the lock. A write by the framework system user skips it only when the executor call names a `writePurpose` (`WritePurposes.retention` or `WritePurposes.erasure`, exported from `@cosmicdrift/kumiko-framework/db`); retention cleanup, the user-data erasure hooks and tenant destroy set it, so statutory deletion and anonymisation reach locked rows. A system-user write without a purpose is rejected like any other. A server-code call site that must change a locked row on purpose passes `{ unsafeSkipLockGuard: true }` as an executor option; neither it nor `writePurpose` is ever read from a request payload. Boot rejects a condition on an unknown field, on a `personal` or `encrypted` field, and on any type other than text, longText, select, boolean, number or reference. An `entityEdit` screen without its own `readOnly` shows a locked record as a read-only view, so the condition is declared once; a record that lacks the lock field (for example no read right on it) is always shown as a view, like the server treats it; `screen.readOnly` adds a UI-only condition on top; either one shows the view. A parent delete with `onDelete: cascade` or `setNull` answers 409 for the parent when a child row is locked, instead of removing or detaching it with the parent; this check runs in the dispatch delete lifecycle, so a write handler that returns the result of a parent `forget` is held back by a locked cascade child too. Remaining limits: `restore` is not guarded (it brings back unchanged data), and a custom projection that reacts to a domain event from `ctx.appendEvent` can still change a locked row, because that bypasses the executor. An app-written erasure hook should use `forget`; one that deletes or anonymises a locked row with `delete` or `update` needs `writePurpose: WritePurposes.erasure` as the system user, or `unsafeSkipLockGuard` as a regular user.

  <!-- kumiko-changes
  feature: types
  type: improvement
  title: EntityDefinition.lockedWhen and the executor options unsafeSkipLockGuard and writePurpose
  detail: lockedWhen is a FieldCondition evaluated against the stored row. update and delete on the EventStoreExecutor take unsafeSkipLockGuard to opt one call out, and writePurpose (WritePurposes.retention or erasure) lets the framework system user through. EntityEditScreenDefinition.readOnly is combined with the entity's lockedWhen (either shows the view).
  -->

  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: Locked records reject executor writes
  detail: The event-store executor checks entity.lockedWhen against the loaded row in update and delete and fails with RecordLockedError (409, code record_locked, i18n key errors.recordLocked); a missing condition field counts as locked. Create, restore, forget, framework-system-user writes that name a writePurpose and the write that sets the lock pass. validateBoot rejects a lockedWhen field that is unknown, personal, encrypted or not a plain scalar type.
  -->

  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: entityEdit shows locked records as a view
  detail: EntityEditUpdateForm shows the view when screen.readOnly matches or entity.lockedWhen matches or its field is missing from the record. Adds the default string errors.recordLocked.
  -->

  <!-- kumiko-changes
  feature: locale-de
  type: improvement
  title: German string for locked records
  detail: Adds errors.recordLocked.
  -->

  <!-- kumiko-changes
  feature: locale-es
  type: improvement
  title: Spanish string for locked records
  detail: Adds errors.recordLocked.
  -->

- f2346e5: `primaryAction` on a projectionDetail screen names the header action that renders as the filled primary button; the boot validator rejects an id that is not a header action.

  `emptyState` on an entityList or projectionList defines the title, description and an optional action for an empty list, and `description` now also shows on searchable lists; a search or filter without matches shows its own "no entries match" text (`kumiko.list.empty.filtered`).

  `header.statusToneField` on a projectionDetail screen picks the `statusTones` entry from another record field, so a badge text like "Terminated on 31.03.2027" keeps its tone.

  A writeHandler `redirect` accepts `tab` to open a specific tab of a projectionDetail target.

  File and image fields render as a rectangular thumbnail (variant, then original, then placeholder) or the file name instead of an id, in read-only forms and in list cells; `{ format: "image" | "file" }` selects the same display for list columns.

  On narrow screens the status badge of a projectionDetail header moves into the page body so a long status stays readable, and the header keeps the edit pencil.

  In a flow layout an edit field with `span` takes a full row.

  Writes now reject file and image field values whose file id does not exist or does not belong to the writer's tenant, with a validation error on the field.

  File and image fields only request ids that are UUIDs and encode the id and variant in the URL path.

  <!-- kumiko-changes
  feature: framework
  type: breaking
  title: Writes with file ids from another tenant are rejected
  detail: A create or update that puts a file id into a file or image field now fails with a ValidationError (code invalid_element, path = field name) when the id is not a UUID, does not exist, or belongs to another tenant. That includes files stored under the SYSTEM tenant. On update only the changed fields are checked. The check runs for every write that returns a save result, inside the transaction, before pending file refs are bound. System users created for a tenant pass with that tenant's own files.
  migration: Check seeds, imports and handlers that copy file ids across tenants or reference files uploaded as SYSTEM. Upload the file in the target tenant (or copy it there) before writing its id. A custom handler that writes through an executor directly, without returning a save result, is not covered and needs its own check.
  -->

  <!-- kumiko-changes
  feature: renderer
  type: breaking
  title: Searchable lists show their description as its own row
  detail: An entityList or projectionList with search used to hide its description. It now renders as a muted row below the toolbar, the same as on lists without search.
  migration: Look at lists that set description together with search. Drop descriptions that were only kept as a hint for developers, or move the text into emptyState if it explains an empty list.
  -->

### Patch Changes

- Updated dependencies [a3a51aa]
- Updated dependencies [a3a51aa]
- Updated dependencies [a3a51aa]
- Updated dependencies [a3a51aa]
- Updated dependencies [a3a51aa]
- Updated dependencies [99d1037]
- Updated dependencies [a3a51aa]
- Updated dependencies [a3a51aa]
- Updated dependencies [4bf01ba]
- Updated dependencies [7f32198]
- Updated dependencies [a3a51aa]
- Updated dependencies [a3a51aa]
- Updated dependencies [91fc70e]
- Updated dependencies [99d1037]
- Updated dependencies [99d1037]
- Updated dependencies [f2346e5]
  - @cosmicdrift/kumiko-types@0.361.0
  - @cosmicdrift/kumiko-framework@0.361.0
  - @cosmicdrift/kumiko-headless@0.361.0

## 0.360.0

### Minor Changes

- 16fe359: Behaviour change: files uploaded from an update form are now attached to the record. `computeEditViewModel` takes the edited record's id (`entityId`, update mode only) and puts it on the hints of `file`, `image`, `files` and `images` fields. `RenderEdit` passes the id it was mounted with, the file input sends it as the `entityId` part of `POST /api/files`, and the new `buildFileUploadFormData` builds that body. Before, such uploads carried only `entityType` and `fieldName`, so `ctx.derivatives.variant(...)` on a qr-overlay variant threw because the FileRef had no `entityId`. Uploads from a create form are bound to the new record by the create itself: after a successful create, every file id in the record's `file`, `image`, `files` and `images` fields that is still pending (same entity and field, no `entityId`, uploaded by the same user) gets the record id through a regular `fileRef.updated` event in the create's transaction.

  Attached files are readable by everyone who may read their record: the default file access guard runs the entity's `<entity>:detail` query as the requesting user (handler access, row ownership and parent visibility apply) when the user is neither the uploader nor in `privilegedRoles`. Delete stays with the uploader and `privilegedRoles`. Entities without a detail query keep the uploader/privileged rule.

  `images` and `files` fields have an edit widget. `FileListField` shows one tile per stored file with move up, move down and remove buttons plus one empty tile to add a file, and hides the add tile at `maxCount` or when the field is read-only. It is composed from the existing `Input kind="file" | "image"`, `Button` and layout primitives, so web and native primitive sets get it without a new primitive kind. `required: true` on `images`/`files` is now allowed and means "at least one file". `NO_WIDGET_FIELD_TYPES` shrinks to `jsonb` and `embedded`. The edit view model carries `maxCount` for these fields.

  Embedded lists are accessible: every cell control has an accessible name ("Qty, row 2"), also in the mobile card layout, and the row-actions column header uses the translated `kumiko.field.embedded-list.actions` instead of a hard-coded "Actions". `EmbeddedListInput` has a new required `actionsLabel` prop; custom primitive sets must pass it through. `MoneyInput`, `DateField`, `TimestampInput` and `ComboboxInput` accept an optional `ariaLabel`.

  <!-- kumiko-changes
  feature: framework
  type: breaking
  title: Uploads from an update form are attached to the record
  detail: computeEditViewModel accepts entityId (the record being edited, update mode only) and sets it on the hints of file, image, files and images fields; RenderEdit passes the id it was mounted with and the file input sends it as the entityId multipart part of POST /api/files. Create forms send no entityId; after a successful create the write pipeline binds the caller's own pending uploads named in the record's file fields (same entityType and fieldName, entityId null, insertedById = caller) to the new record via a fileRef.updated event in the same transaction, for single and plural file fields alike, when the files feature (fileRef entity) is mounted. Behaviour change: such files are now attached to the record. The default file access guard allows read on an attached file to the uploader, privilegedRoles (default Admin/SystemAdmin) and everyone whose run of the entity's <entity>:detail query returns the record; delete stays uploader and privilegedRoles only. A qr-overlay variant of an image field no longer throws for a file uploaded from an update or create form. Write-form sections send no entityId. EmbeddedListInput has a new required actionsLabel prop.
  migration: Files attached through forms now follow the record's read access instead of being tenant-wide: anyone who cannot read the record no longer reads the file, anyone who can read it does. Check image, images, file and files fields whose files must be visible beyond the record's readers (for example an avatar shown in lists to users without detail access) and add those roles to privilegedRoles or set accessGuard in the files feature options. An entity without a detail query falls back to uploader plus privilegedRoles. Files uploaded before the update keep their old attachment. Custom primitive sets that implement EmbeddedListInput accept the new actionsLabel prop and render it as the actions column header; custom file/image Input primitives forward entityId into the upload and offer a remove control that calls onChange(null).
  -->

  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: images and files fields get an edit widget; required is allowed
  detail: NO_WIDGET_FIELD_TYPES now holds only jsonb and embedded. required true on an images or files field passes boot validation and the client-side check treats an empty array as missing. The edit view model carries maxCount for files and images fields.
  -->

  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: FileListField edits images and files fields
  detail: RenderField renders type images and files as FileListField instead of the unsupported banner. One tile per stored FileRef id with move up, move down and remove buttons, one trailing empty tile to add a file (hidden at maxCount or when read-only). It is built from Input kind file or image, Button and the layout primitives, passes accept, maxSize, entityType, entityId, fieldName, imageVariant and capture to every tile, and reads only string ids from the stored value. The read-only text display of these fields lists the ids. New i18n keys kumiko.field.file-list.add, move-up, move-down and empty; kumiko.field.file-upload.upload, change, remove, attached and failed; kumiko.field.embedded-list.actions and cell-label. The file and image Input kinds accept entityId. EmbeddedListInput has a new required actionsLabel prop.
  -->

  <!-- kumiko-changes
  feature: renderer-web
  type: improvement
  title: File inputs post entityId; embedded list cells have accessible names
  detail: FileUploadInput accepts entityId, translates its labels (kumiko.field.file-upload.*) and builds its multipart body with the exported buildFileUploadFormData. Every embedded list cell control (text, number, boolean, date, timestamp, money, select, reference) carries aria-label "<column>, row <n>" in the table and the mobile card layout, and the actions column header uses the actionsLabel prop instead of the fixed "Actions". MoneyInput, DateField, TimestampInput and ComboboxInput accept an optional ariaLabel.
  -->

  <!-- kumiko-changes
  feature: headless
  type: improvement
  title: Edit view model carries entityId and maxCount for file fields
  detail: ComputeEditViewModelInput has an optional entityId (the record being edited, omitted on create). EditFieldViewModel gains entityId for file, image, files and images fields and maxCount for files and images. The file-field hints now also cover type files, which was missing.
  -->

  <!-- kumiko-changes
  feature: locale-de
  type: improvement
  title: German strings for the file list widget and embedded list accessibility
  detail: Adds kumiko.field.file-list.add, empty, move-down and move-up, kumiko.field.file-upload.attached, change, failed, remove and upload, plus kumiko.field.embedded-list.actions and cell-label.
  -->

  <!-- kumiko-changes
  feature: locale-es
  type: improvement
  title: Spanish strings for the file list widget and embedded list accessibility
  detail: Adds kumiko.field.file-list.add, empty, move-down and move-up, kumiko.field.file-upload.attached, change, failed, remove and upload, plus kumiko.field.embedded-list.actions and cell-label.
  -->

### Patch Changes

- Updated dependencies [cc46b78]
- Updated dependencies [b0e8bd3]
- Updated dependencies [16fe359]
  - @cosmicdrift/kumiko-framework@0.360.0
  - @cosmicdrift/kumiko-types@0.360.0
  - @cosmicdrift/kumiko-headless@0.360.0

## 0.359.0

### Minor Changes

- dacda2f: actionForm screens now honour the `excludedFields` of the write handler they call. `buildAppSchema` projects them onto the screen as `writeExcludedFields` (a flat list, since an actionForm has one handler and no create/update mode). The form shows those fields read-only, does not require them and never sends them, so a handler that excludes a field no longer needs a hand-written `readOnly` lock on its screen.

  `custom-fields:write:update-tenant-field` accepts a payload without `serializedField.type` and keeps the stored type. A different type is still refused with 422 `field_type_immutable`. The handler declares `excludedFields: ["type"]`.

  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: actionForm screens honour the called handler's excludedFields
  detail: buildAppSchema projects the handler's excludedFields onto actionForm screens as writeExcludedFields (a flat list, unlike entityEdit's per-verb object). The form shows these fields read-only, not required and never in the payload.
  migration: Drop a hand-written readOnly lock on an actionForm field once the handler it calls declares excludedFields for it.
  -->

  <!-- kumiko-changes
  feature: custom-fields
  type: improvement
  title: update-tenant-field keeps the stored type when serializedField.type is omitted
  detail: custom-fields: update-tenant-field accepts serializedField without type and keeps the stored type; a different type is still refused with 422 field_type_immutable. The handler declares excludedFields ["type"].
  -->

### Patch Changes

- Updated dependencies [dacda2f]
  - @cosmicdrift/kumiko-framework@0.359.0
  - @cosmicdrift/kumiko-types@0.359.0
  - @cosmicdrift/kumiko-headless@0.359.0

## 0.358.0

### Patch Changes

- Updated dependencies [5037fe8]
- Updated dependencies [b182c6c]
- Updated dependencies [067bc4c]
- Updated dependencies [eec3b6b]
- Updated dependencies [e028f23]
  - @cosmicdrift/kumiko-types@0.358.0
  - @cosmicdrift/kumiko-framework@0.358.0
  - @cosmicdrift/kumiko-headless@0.358.0

## 0.357.0

### Minor Changes

- d7872bd: Multi-select options can be hidden per caller, and the member roles form only offers assignable roles

  `MultiSelectFieldDef.optionsAvailabilityQuery` names a query that returns `{ rows: { value, disabled?, hint? }[] }`, called with an empty payload. The renderer hides every option whose row has `disabled: true`, in the combobox and in the `display: "checkboxes"` grid, unless the value is currently selected. `hint` is ignored because the combobox cannot show a per-option hint. Static `options` stay authoritative, and until the result arrives or when the query fails all options are shown, so the write path still has to enforce the rule. Boot fails when the query is empty or not a registered query handler, on entity fields and on form screen fields.

  The tenant feature registers `tenant:query:member-role-availability` and wires it to the `roles` field of `memberRolesEditScreen`. An Admin no longer sees TenantAdmin or an app role declared with `assignableFrom: "TenantAdmin"`; a TenantAdmin sees every role. The rank rule is the one `updateMemberRoles` already enforces, so the server behaviour is unchanged.

  <!-- kumiko-changes
  feature: types
  type: improvement
  title: MultiSelectFieldDef.optionsAvailabilityQuery hides static multiSelect options per caller
  detail: The query returns { rows: { value, disabled?, hint? }[] }; disabled options are hidden unless currently selected.
  -->

  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: Boot validation covers multiSelect optionsAvailabilityQuery on entity and screen fields
  -->

  <!-- kumiko-changes
  feature: headless
  type: improvement
  title: Edit view-model carries selectOptionsAvailabilityQuery for multiSelect fields
  -->

  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: MultiSelect inputs load optionsAvailabilityQuery and hide unavailable options
  -->

  <!-- kumiko-changes
  feature: tenant
  type: improvement
  title: The member roles form only offers roles the signed-in admin may assign
  detail: New query tenant:query:member-role-availability; TenantAdmin still sees every role.
  -->

- b1a40a1: HeaderActionGroup replaces the overflow menu child selector for header action wrappers

  App wrappers around headerActions are no longer restyled into a stacked column inside the phone overflow menu (the [&>div] child selector reached into app markup). Use HeaderActionGroup instead: a horizontal row in the header, a stacked column in the overflow menu.

  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: HeaderActionGroup replaces the overflow menu child selector for header action wrappers
  -->

- eb71a72: List card meta values wrap instead of being clipped; more than 3 meta columns fail boot

  <!-- kumiko-changes
  feature: renderer
  type: breaking
  title: List card meta values wrap instead of being clipped; more than 3 meta columns fail boot
  migration: |
    Narrow list cards (entityList, projectionList, relatedList sections, expandableRow) now render meta values as a dot-separated row that wraps onto further lines instead of being cut off after two lines (and no longer subject to a silent runtime cap of 3 values); only a single value wider than the card is truncated. Meta columns are all columns except the title (first column), the status select and columns with hideOnNarrow: true. validateBoot now rejects a list with more than 3 meta columns and names feature, screen, section and fields. Fix: mark the extra columns hideOnNarrow: true (tables keep them) or drop them. collectCardMetaOverflow(features) from @cosmicdrift/kumiko-framework/engine lists all offenders at once. headless now also honors hideOnNarrow on reference, derived, row-meta and renderer-only columns, which it previously ignored there.
  -->

- f49e849: Section actions render in the title row instead of a footer; WriteFormSection submit moves below its fields

  <!-- kumiko-changes
  feature: renderer
  type: breaking
  title: Section actions render in the title row instead of a footer; WriteFormSection submit moves below its fields
  migration: |
    Section.actions (renderer-web DefaultSection) render top right in the title row since #3241, no longer as a footer. A button that depends on content below it (a confirmation checkbox, a list it acts on) belongs in the section's children instead of actions. WriteFormSection's own submit button now sits below its fields; caller actions stay in the title row.
  -->

### Patch Changes

- 89f414e: projectionList ignores a URL sort param on columns that are not sortable

  A stale link like `?<screen>.sort=<col>` onto a `sortable: false` or unknown column is no longer sent to the server (which answers 400 since 0.355); the screen falls back to its defaultSort.

  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: projectionList ignores a URL sort param on columns that are not sortable
  -->

- 91501d3: secretMint `reveal.acknowledge` (i18n key) renders a checkbox on the reveal card that must be ticked before the confirm step or the acknowledge button can be used; the tick never reaches the payload. Text fields accept an `autoComplete` token that reaches the input. The MFA enable screen uses both: a "saved my recovery codes" gate and `one-time-code` on the code field

  <!-- kumiko-changes
  feature: auth-mfa
  type: improvement
  title: MFA enable asks to confirm saved recovery codes, code field autocompletes one-time codes
  -->

- Updated dependencies [774c60c]
- Updated dependencies [06e8ad8]
- Updated dependencies [d7872bd]
- Updated dependencies [eb71a72]
- Updated dependencies [91501d3]
  - @cosmicdrift/kumiko-framework@0.357.0
  - @cosmicdrift/kumiko-types@0.357.0
  - @cosmicdrift/kumiko-headless@0.357.0

## 0.356.0

### Minor Changes

- 77c6851: entityEdit actions can go into the header "..." menu via placement: "menu"

  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: entityEdit actions can go into the header "..." menu via placement: "menu"
  -->

  `EntityEditScreenDefinition.actions` entries accept `placement: "inline" | "menu"` (new types `EntityEditAction` and `EntityEditActionPlacement`). The default stays inline: the action renders with the secondary form actions in the footer. `"menu"` puts it into the header "..." menu ahead of copy-link and delete, with the same confirm dialog and busy lock as other menu items. Without a header menu (drawer, card form, shell without a header slot) a `"menu"` action falls back to a footer button. The role projection keeps `placement`.

### Patch Changes

- Updated dependencies [4e110c4]
- Updated dependencies [4c06248]
- Updated dependencies [77c6851]
  - @cosmicdrift/kumiko-framework@0.356.0
  - @cosmicdrift/kumiko-types@0.356.0
  - @cosmicdrift/kumiko-headless@0.356.0

## 0.355.0

### Patch Changes

- 44650be: Edit and detail screens show a localized empty state with a way back to the list for an unknown or deleted record id instead of a hard-coded English banner, and an entity list or detail no longer fails with a 500 when one row's encrypted field cannot be decrypted: that field reads null, the rest of the row and list are served, and the failure is logged at error level with entity, row id and field

  <!-- kumiko-changes
  feature: framework
  type: fix
  title: Unknown record ids show a localized empty state; an undecryptable encrypted field reads null instead of failing the whole list
  -->

- Updated dependencies [17496fd]
- Updated dependencies [326bfb5]
- Updated dependencies [c40ac62]
- Updated dependencies [32d725c]
- Updated dependencies [44650be]
  - @cosmicdrift/kumiko-framework@0.355.0
  - @cosmicdrift/kumiko-headless@0.355.0
  - @cosmicdrift/kumiko-types@0.355.0

## 0.354.1

### Patch Changes

- Updated dependencies [a5f13a7]
- Updated dependencies [a7b381b]
  - @cosmicdrift/kumiko-framework@0.354.1
  - @cosmicdrift/kumiko-headless@0.354.1
  - @cosmicdrift/kumiko-types@0.354.1

## 0.354.0

### Minor Changes

- 8307320: Renderer exports translationsByKeyFromLocales (inverse of translationsByLocaleFromKeys); bundled-features exposes the auth-email-password and user-data-rights email-templates as subpath exports

  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: translationsByKeyFromLocales export and email-template subpath exports
  -->

- cc7e2ce: actionForm and secretMint screens gain `submitPrefilled`: a row action that navigates in with `params` can submit the form right away, with the record id carried in a hidden or read-only field.

  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: Row actions can open a secretMint or actionForm that submits without edits
  -->

- 8d5fa1a: Select fields gain `conditionalOptions`: options that are only available while a condition on a sibling field holds, filtered in the form and enforced on write.

  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: Select field options can depend on another field
  -->

### Patch Changes

- 15e6930: Navigate actions no longer inject the current record's id into entityEdit targets of another entity; entityList rowActions now recognise same-entity entityEdit targets across features and open them in UPDATE mode

  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: Navigate no longer injects the current id into entityEdit targets of another entity
  -->

- 67d8d41: Final review batch F: renderer, renderer-web, types

  The boot validator rejects a `listScreenId` that matches no mounted screen, a `sortable` column that the list cannot sort (entityList: any value; projectionList: `true`) and an authored `urlPrefillFields`. `TreeAction` is a union: exactly one of `screen` or `target`. `Button` without children needs `icon` and `ariaLabel`. `RenderEditControls` gains `next` and `back`, and `controls.submit()` saves on an intermediate wizard step. An actionForm money field with a tenant currency that cannot be loaded shows an error instead of submitting with a guessed EUR. The MFA setup and recovery-code buttons sit below the content. The boot context passes Redis to the delivery service, so `notify` with an `idempotencyKey` dedupes. `user:query:user:detail` skips the tenants label when the tenant feature is not mounted.

  <!-- kumiko-changes
  feature: renderer
  type: breaking
  title: Grid columns is number | "auto"
  migration: Pass a number or "auto" to Grid columns; other values no longer type-check.
  -->

  <!-- kumiko-changes
  feature: renderer
  type: breaking
  title: Button without children requires icon and ariaLabel
  migration: A custom wrapper that forwards ButtonProps must pass either children or both icon and ariaLabel.
  -->

  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: RenderEditControls has next and back; submit saves on an intermediate wizard step
  migration: No action needed. A host that renders its own wizard buttons with hideActions can call controls.next(), controls.back() and controls.submit().
  -->

  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: actionForm money fields with a tenant currency block the form when the currency cannot be loaded
  migration: No action needed. secretMint and the reference create dialog keep their fallback currency.
  -->

  <!-- kumiko-changes
  feature: renderer-web
  type: breaking
  title: MFA setup and recovery-code buttons moved from Section actions to the section body
  migration: Section actions always render in the title row. Put a footer button into the section children instead of Section actions.
  -->

  <!-- kumiko-changes
  feature: framework
  type: breaking
  title: Boot validator rejects inert sortable, authored urlPrefillFields and an unknown listScreenId
  migration: Remove sortable from entityList columns and sortable true from projectionList columns (declare sorting on the entity field), remove urlPrefillFields from form screens (buildAppSchema derives it from navigate params), and point listScreenId at a mounted screen short id.
  -->

  <!-- kumiko-changes
  feature: framework
  type: breaking
  title: TreeAction is screen XOR target at the type level
  migration: Give every createAction and actions[] entry either screen or target, not both and not neither; the boot validator already rejected the other forms.
  -->

  <!-- kumiko-changes
  feature: user
  type: fix
  title: user:query:user:detail skips the tenants label when the tenant feature is not mounted
  -->

  <!-- kumiko-changes
  feature: server-runtime
  type: fix
  title: Boot context passes Redis to the delivery service
  detail: notify with an idempotencyKey used to throw because the delivery service had no idempotencyRedis. Production boot, dev boot and the worker boot now hand over the existing Redis.
  migration: No action needed.
  -->

  <!-- kumiko-changes
  feature: dev-server
  type: fix
  title: Dev boot passes Redis to the delivery service so notify idempotencyKey dedupes
  migration: No action needed.
  -->

- Updated dependencies [36a08aa]
- Updated dependencies [81153cb]
- Updated dependencies [03c000a]
- Updated dependencies [03c000a]
- Updated dependencies [03c000a]
- Updated dependencies [03c000a]
- Updated dependencies [03c000a]
- Updated dependencies [a734025]
- Updated dependencies [94eb2fc]
- Updated dependencies [f060e44]
- Updated dependencies [fde53b0]
- Updated dependencies [8307320]
- Updated dependencies [03c000a]
- Updated dependencies [03c000a]
- Updated dependencies [f060e44]
- Updated dependencies [f1a576b]
- Updated dependencies [a2bafb2]
- Updated dependencies [c10805f]
- Updated dependencies [edcb2d0]
- Updated dependencies [2873c76]
- Updated dependencies [357f33d]
- Updated dependencies [a62e62c]
- Updated dependencies [6bd7df1]
- Updated dependencies [a6d5c20]
- Updated dependencies [b15e90d]
- Updated dependencies [67d8d41]
- Updated dependencies [a7bbfc3]
- Updated dependencies [cc7e2ce]
- Updated dependencies [8d5fa1a]
- Updated dependencies [4803d4c]
- Updated dependencies [a62e62c]
- Updated dependencies [2b0566a]
- Updated dependencies [fde53b0]
- Updated dependencies [13f6b6f]
  - @cosmicdrift/kumiko-framework@0.354.0
  - @cosmicdrift/kumiko-types@0.354.0
  - @cosmicdrift/kumiko-headless@0.354.0

## 0.353.0

### Patch Changes

- 4c9cf19: Tabs-mode section descriptions render again, Save stays disabled on an untouched projectionDetail with extensions, select radiogroups and tab triggers no longer reference missing elements

  In `layout.mode: "tabs"` a fields section's `description` is shown as the card subtitle instead of being dropped. A projectionDetail without a fields section whose extension registers with the form host no longer shows an always-active Save. A select rendered as radio group outside a `Field` is named via `aria-label` instead of a dangling `aria-labelledby`, tab triggers drop the `aria-controls` that pointed at a tabpanel the strip never renders, and card-list meta items are pinned to one line height so the two-line clamp cuts between lines.

  <!-- kumiko-changes
  feature: renderer-web
  type: fix
  title: Tabs-mode section descriptions, disabled Save on untouched projectionDetail extensions and radiogroup/tab ARIA references are fixed
  -->

- 50f6ccb: Number inputs no longer keep a typed prefix, secretMint honours tenant currency, refEntity respects real field types

  A `NumberInput` draft that does not parse ("12abc", "12,5" on an integer field) now clears the value instead of leaving the last parseable prefix ("12") to be submitted. A `secretMint` screen with `currency: { kind: "tenant" }` money fields now waits for the tenant currency in both the mint and the confirm step, like `actionForm`, instead of seeding a bare `0`. `refEntity` on an `entityList` column or `entityEdit` field no longer overrides a real non-text entity field (a multi-reference stays multi, a sortable column stays sortable). The Tailwind scan skips compiled `__tests__` in `dist`.

  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: secretMint with tenant currency waits for the tenant currency in mint and confirm step
  -->

  <!-- kumiko-changes
  feature: renderer-web
  type: fix
  title: NumberInput clears an unparseable draft instead of keeping the last parseable prefix
  -->

  <!-- kumiko-changes
  feature: headless
  type: fix
  title: refEntity no longer overrides a real non-text entity field on list columns and edit fields
  -->

- d32c9b3: Stricter boot checks and role projection for screens and handlers

  Inline handler registration without `options.access` now throws immediately, a section with `fields: []` and `groups: []` fails boot, and unknown tones in `header.statusTones` or select `optionTones` fail boot instead of dropping the badge colour. The renderer falls back to the value heuristic for an unknown tone, and `statusToneForOptionTone` now returns `undefined` for it. `secretMint` confirm-step actions are stripped for roles that cannot see the target screen.

  Entity convention `create` handlers keep tenant-filtered lookups even when the handler declares `escapeHatch`/`crossTenant`. Duplicate `waitForEvent` steps on the same `awaits` event are rejected when the workflow pipeline is built. An empty `PROMETHEUS_METRICS_TOKEN` counts as unset instead of failing boot.

  `GET /api/sse` now closes itself when the JWT it was opened with expires. File uploads must attach to a registered file field (a non-file field answers 400 `unresolvable_field`), and a `.docx` upload must be a ZIP containing `word/` entries. Signature extra routes outside `/api` get the request-body cap (`maxRequestBytes`) before their body is read. `EXT_USER_DATA` registrations with neither an export nor a delete hook fail boot. The dashboard updated-at stamp follows live refetches and retries.

  Text fields accept `minLength` (enforced by the generated write schema), `enumOption` renders array values per entry, list columns can opt out of sorting with `sortable: false`, and `BUILT_IN_MEMBERSHIP_ROLES` exposes the ranked membership roles. The PAT list translates its scopes column, MFA code fields enforce their minimum length, plan checkout no longer repeats the billing-enabled and active-subscription gates.

  <!-- kumiko-changes
  feature: framework
  type: fix
  title: Unknown status tones fail boot and secretMint confirm actions respect role gating
  -->

  `jobs:query:list` (job-runs screen) now pages with a `cursor` and returns `nextCursor` while older runs exist. Ledger `create-transaction` requires `subjectType` and `subjectId` together and rejects empty strings (also on schedule fields). The form-draft sweep re-check is tenant-scoped. A workflow run resumed without a stored definition fingerprint logs a warning.

  `EventDef.piiFields` is now required in the type, screen definitions accept only `agent: { expose }` (`AgentScreenHints`), and `FormController.validate(scope)` rejects field names that the form values do not have. The dedupe doc and the security-baseline recipe note that late-bound state (sessions auto-revoke) binds on the kept instance.

  A text or longText field with `multiline.rows` that is not a positive integer now fails the app-schema build with the entity or screen and field name instead of silently rendering four rows. List columns of type multiSelect render one pill per value like select columns. `config:query:values` accepts an optional `keys` list, and the tenant-currency lookup of money fields asks for its one key only.

  `createKumikoApp` accepts `schemaUrl` for the schema fetch when the API lives on another origin than the SPA (a cross-origin URL is fetched with `credentials: "include"`). List select cells and a danger `Dialog` now follow the registered primitives: select pills use the registered `StatusBadge`, and a danger dialog focuses Cancel by default. Form drafts no longer store fields marked `sensitive: true`.

  German and Spanish translations for `jobs.errors.invalidCursor` were missing.

  The release workflow waits for npm `latest` only on the packages the changesets run actually published and skips packages published under another dist-tag. `check:dist` compiles the installed `styles.css` and fails when classes from renderer-web or the renderer's compiled dist are missing.

- Updated dependencies [3932e47]
- Updated dependencies [f05c4e7]
- Updated dependencies [4ec1c59]
- Updated dependencies [0609d09]
- Updated dependencies [50f6ccb]
- Updated dependencies [d32c9b3]
- Updated dependencies [a9ab2be]
- Updated dependencies [b5466a7]
  - @cosmicdrift/kumiko-framework@0.353.0
  - @cosmicdrift/kumiko-types@0.353.0
  - @cosmicdrift/kumiko-headless@0.353.0

## 0.352.0

### Minor Changes

- 9fb0657: Select options can be disabled per tenant, and the tier-engine gates them on write

  A select option in the `select` primitive takes `disabled`, with the existing `description` as the hint. `renderer-web` mutes a disabled option and does not let it be chosen in the dropdown, the radio list, the radio cards and the segmented control; the dropdown appends the hint to the label in parentheses, the radio variants show it as the description line.

  `SelectFieldDef.optionsAvailabilityQuery` names a query that returns `{ rows: { value, disabled?, hint? }[] }`. The renderer loads it, resolving `optionsQueryPayload` like `optionsQuery` does, and merges it onto the static `options`: `disabled` disables the option, `hint` becomes its description. Static options stay authoritative, rows for unknown values are ignored, and the currently stored value always stays enabled so a downgraded tenant keeps seeing it. The field is also allowed on entity fields, and boot fails when the query is not a registered query handler.

  `createTierOptionGate` in the tier-engine takes the ascending tier order, `capsForTier` and `resolveTier`. Its `optionAvailability` builds the rows for such a query (an option the current tier does not allow is disabled and its hint names the lowest tier that allows it), and `withTierOptionGate` rejects a disallowed option on write with `UnprocessableError(code, { i18nKey, details: { field, value, requiredTier } })`. An update that resends the unchanged stored value of a no longer allowed option passes when the spec names the entity `table`. The wrapper spreads the wrapped handler, so `withCapEnforcement` and rate limits keep working.

  <!-- kumiko-changes
  feature: types
  type: improvement
  title: SelectFieldDef.optionsAvailabilityQuery marks static select options as unavailable per tenant
  detail: The query returns { rows: { value, disabled?, hint? }[] }; the renderer merges it onto options and keeps the stored value enabled.
  -->

  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: Boot validation and the client schema cover select optionsAvailabilityQuery on entity and screen fields
  -->

  <!-- kumiko-changes
  feature: headless
  type: improvement
  title: Edit view-model carries selectOptionsAvailabilityQuery for select fields
  -->

  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: Select inputs accept disabled options and load their availability from optionsAvailabilityQuery
  -->

  <!-- kumiko-changes
  feature: renderer-web
  type: improvement
  title: Disabled select options are muted and not choosable in dropdown, radio list, radio cards and segmented control
  -->

  <!-- kumiko-changes
  feature: tier-engine
  type: improvement
  title: createTierOptionGate builds the availability rows and gates select options by tier on write
  detail: withTierOptionGate rejects a disallowed option with the lowest tier that allows it and lets an unchanged stored value pass on update.
  -->

### Patch Changes

- Updated dependencies [9fb0657]
- Updated dependencies [9fb0657]
- Updated dependencies [b905d4b]
- Updated dependencies [9fb0657]
- Updated dependencies [9fb0657]
- Updated dependencies [9fb0657]
  - @cosmicdrift/kumiko-framework@0.352.0
  - @cosmicdrift/kumiko-types@0.352.0
  - @cosmicdrift/kumiko-headless@0.352.0

## 0.351.0

### Patch Changes

- 44be746: One Temporal implementation: `@cosmicdrift/kumiko-types/temporal`

  The new export returns the native `globalThis.Temporal` when the runtime has it (Bun 1.4, current browsers) and falls back to `temporal-polyfill` otherwise, installing it on `globalThis`. Framework, bundled features and renderers import from there, so values made by the framework pass `instanceof` and `z.instanceof(Temporal.Instant)` checks in app code. `ensureTemporalPolyfill()` puts the same instance on the global. Apps should import `Temporal` from `@cosmicdrift/kumiko-types/temporal` instead of `temporal-polyfill`.

  <!-- kumiko-changes
  feature: types
  type: improvement
  title: New @cosmicdrift/kumiko-types/temporal export resolves one Temporal (native first, polyfill as fallback) for framework and app code
  migration: Replace imports from "temporal-polyfill" with "@cosmicdrift/kumiko-types/temporal" so app code and framework share one set of Temporal classes.
  -->

- Updated dependencies [44be746]
- Updated dependencies [44be746]
- Updated dependencies [44be746]
- Updated dependencies [44be746]
  - @cosmicdrift/kumiko-types@0.351.0
  - @cosmicdrift/kumiko-framework@0.351.0
  - @cosmicdrift/kumiko-headless@0.351.0

## 0.350.0

### Minor Changes

- 80ca7d3: Responsive row actions, Lightbox actions, navigate with search params, fresh facet counts

  `RowActionDisplay` gets `"responsive"`: a labelled button with icon in the table (768px and up), icon only in the narrow card layout with the label as accessible name. Without an icon it stays a button. Existing values keep their look. Below 768px, icon-only row actions and the row expand arrow have a 44px touch target.

  `Lightbox` takes `actions` (nodes in the top-left corner, e.g. a download button) and `showPosition` (default `true`; `false` hides the `{current} / {total}` counter).

  `NavApi.navigate`, `replace` and `hrefFor` take an optional `{ searchParams }` (`NavigateOptions`). Without it the query is dropped as before. `listFilterUrlKey(screenId, field)` builds the URL key a list reads a facet filter from.

  Facet chip counts refetch after a write from a row action, toolbar action, drawer or expanded row, and follow the entity's live events. Before, they kept the count from the first load.

  <!-- kumiko-changes
  feature: renderer-web
  type: improvement
  title: Row actions with display "responsive", Lightbox actions and showPosition, navigate with searchParams, facet counts refresh after writes
  -->

### Patch Changes

- Updated dependencies [80ca7d3]
  - @cosmicdrift/kumiko-types@0.350.0
  - @cosmicdrift/kumiko-framework@0.350.0
  - @cosmicdrift/kumiko-headless@0.350.0

## 0.349.0

### Patch Changes

- Updated dependencies [6e850b8]
- Updated dependencies [6e850b8]
  - @cosmicdrift/kumiko-types@0.349.0
  - @cosmicdrift/kumiko-framework@0.349.0
  - @cosmicdrift/kumiko-headless@0.349.0

## 0.348.1

### Patch Changes

- @cosmicdrift/kumiko-framework@0.348.1
- @cosmicdrift/kumiko-types@0.348.1
- @cosmicdrift/kumiko-headless@0.348.1

## 0.348.0

### Minor Changes

- 0c0c4d2: ModeSwitch pill variant and LanguageSwitcher chip variant

  `ModeSwitch` gets `variant="pill"` (grey track, raised active segment, dark mode aware) and a `className` prop; `outline` stays the default. `LanguageSwitcher` gets `variant="chip"`, a compact monospace chip with the uppercase locale code in a border; `default` stays as it was.

  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: ModeSwitch gains a pill variant and className, LanguageSwitcher gains a compact chip variant
  -->

- 0c0c4d2: TimeseriesChart: height, y-axis gridlines and a date axis

  `height` (px) replaces the fixed `h-16`; without it the chart looks as before. `yAxis: { ticks, format? }` draws that many gridlines with rounded value labels (0/200/400/600) in a left gutter, and the y-scale reaches the top tick. `xAxis: { ticks, format }` renders n evenly spaced date labels instead of the fixed start/mid/end of `axisLabels`.

  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: TimeseriesChart takes a height, an optional y-axis with gridlines and a date axis with n labels
  -->

- 0c0c4d2: useQuery option `concurrency` caps parallel requests per query name

  `useQuery(type, payload, { concurrency: n })` lets at most n `dispatcher.query` calls of that query name run at once. The pool lives in the DispatcherProvider and is shared by every hook with the same name; the rest wait in line with `loading` still true. A hook that unmounts, refetches or changes its payload while waiting leaves the line without holding a slot, and a finished or failed request hands its slot to the next waiter. Without the option nothing changes.

  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: useQuery accepts concurrency to cap parallel requests per query name through a pool in the DispatcherProvider
  -->

### Patch Changes

- Updated dependencies [400490e]
- Updated dependencies [d7fd7e0]
  - @cosmicdrift/kumiko-framework@0.348.0
  - @cosmicdrift/kumiko-types@0.348.0
  - @cosmicdrift/kumiko-headless@0.348.0

## 0.347.0

### Minor Changes

- a35ad24: actionForm screens can confirm a submit with the chosen record

  A new `successMessage` i18n key on an `actionForm` screen shows a confirmation above the form after a successful submit, for screens that stay put (no `redirect`, not in a drawer). `{field}` placeholders take the submitted values, and a `reference` field shows the chosen record's label instead of its id. The tier-engine admin form uses it: "Tier assigned: Acme → Pro", so choosing the wrong tenant is visible right away. New i18n key: `tier-admin.success` (en/de/es). `RenderEdit`'s `onSubmit` receives the submitted values as a second argument.

  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: actionForm successMessage names the chosen record's label after a successful submit
  -->

### Patch Changes

- a35ad24: Settings screens show their stored values after switching screens

  Moving from one generated settings screen to another kept the previous screen's form state, so the fields of the new screen rendered empty and a select showed no active option even though a tenant value was set. Each config and secrets screen now mounts its own form.

  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: Switching between generated config screens no longer shows empty fields for stored values
  -->

- a35ad24: A locked screen's fallback shows no breadcrumb

  When `visibleWhen` is unmet, the route still names the locked screen, so the shell header kept that screen's breadcrumb above the fallback or the unavailable notice. The gate now mounts `<PageHeader hideBreadcrumb />`, and the shell header drops the breadcrumb while it is mounted. Embedded screens (dashboard panels, drawers) are not affected.

  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: The shell header drops the locked screen's breadcrumb while a visibleWhen fallback or notice is shown
  -->

- Updated dependencies [a35ad24]
- Updated dependencies [a35ad24]
- Updated dependencies [a35ad24]
- Updated dependencies [a35ad24]
- Updated dependencies [69c182c]
  - @cosmicdrift/kumiko-types@0.347.0
  - @cosmicdrift/kumiko-framework@0.347.0
  - @cosmicdrift/kumiko-headless@0.347.0

## 0.346.0

### Patch Changes

- Updated dependencies [6b8dde4]
  - @cosmicdrift/kumiko-framework@0.346.0
  - @cosmicdrift/kumiko-types@0.346.0
  - @cosmicdrift/kumiko-headless@0.346.0

## 0.345.0

### Patch Changes

- Updated dependencies [cef5fa0]
- Updated dependencies [07495cf]
- Updated dependencies [07495cf]
- Updated dependencies [07495cf]
- Updated dependencies [c325eb2]
  - @cosmicdrift/kumiko-framework@0.345.0
  - @cosmicdrift/kumiko-headless@0.345.0
  - @cosmicdrift/kumiko-types@0.345.0

## 0.344.0

### Patch Changes

- @cosmicdrift/kumiko-framework@0.344.0
- @cosmicdrift/kumiko-types@0.344.0
- @cosmicdrift/kumiko-headless@0.344.0

## 0.343.0

### Minor Changes

- 6adca33: Screens take `visibleWhen` and `fallback`. Every screen definition accepts an optional `visibleWhen: { query, field, eq }` (the same `DashboardPanelVisibility` as dashboard screen panels) and an optional `fallback` (same-feature short id or `<feature>:screen:<id>`). `KumikoScreen` evaluates the condition before the screen content mounts, so it also applies when the screen is opened by URL. While the query loads only a loading banner shows. If the condition is not met or the query fails, the fallback screen renders, or without a fallback a standard notice (`kumiko.screen.unavailable`, en/de/es). The gate is UI only; handlers still enforce access. The boot validator checks the query, the output field and the fallback screen, and rejects a `fallback` without `visibleWhen`. Panels with `visibleWhen` behave as before and share the new `evalVisibleWhen` helper exported from the renderer.

  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: Screens take visibleWhen and fallback
  detail: |
    Any screen can gate itself on a query field with `visibleWhen`, including on direct URL access. Unmet or failed conditions render the `fallback` screen or a standard notice instead of the content. New i18n key: `kumiko.screen.unavailable`.
  -->

### Patch Changes

- Updated dependencies [23b0bec]
- Updated dependencies [446b714]
- Updated dependencies [cf6d31b]
- Updated dependencies [446b714]
- Updated dependencies [446b714]
- Updated dependencies [446b714]
- Updated dependencies [446b714]
- Updated dependencies [d32e123]
- Updated dependencies [6adca33]
- Updated dependencies [cf6d31b]
- Updated dependencies [446b714]
  - @cosmicdrift/kumiko-framework@0.343.0
  - @cosmicdrift/kumiko-types@0.343.0
  - @cosmicdrift/kumiko-headless@0.343.0

## 0.342.0

### Minor Changes

- e7f2d36: Banner takes title, titleTestId and variant "primary"

  `BannerProps` gets `title` (bold heading above the text), `titleTestId` and the variant `"primary"` for call-to-action notices: left accent in the primary color, neutral background, `actions` right of the text on wide screens and below it on narrow ones. Existing variants render unchanged.

  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: Banner gets title, titleTestId and variant "primary"
  -->

### Patch Changes

- Updated dependencies [0978e85]
- Updated dependencies [e7f2d36]
- Updated dependencies [0978e85]
- Updated dependencies [0978e85]
  - @cosmicdrift/kumiko-framework@0.342.0
  - @cosmicdrift/kumiko-headless@0.342.0
  - @cosmicdrift/kumiko-types@0.342.0

## 0.341.0

### Patch Changes

- 37c0974: Add errors.rate_limit_unavailable default text

  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: Add errors.rate_limit_unavailable default text
  -->

- Updated dependencies [610201f]
- Updated dependencies [c5a7dc2]
- Updated dependencies [82309a5]
- Updated dependencies [c2c7862]
- Updated dependencies [610201f]
- Updated dependencies [37c0974]
- Updated dependencies [e7dbdb6]
- Updated dependencies [1feae69]
- Updated dependencies [dba5100]
- Updated dependencies [c5e6814]
- Updated dependencies [8443f22]
- Updated dependencies [1f0a63b]
  - @cosmicdrift/kumiko-framework@0.341.0
  - @cosmicdrift/kumiko-types@0.341.0
  - @cosmicdrift/kumiko-headless@0.341.0

## 0.340.0

### Patch Changes

- Updated dependencies [483bb16]
  - @cosmicdrift/kumiko-framework@0.340.0
  - @cosmicdrift/kumiko-types@0.340.0
  - @cosmicdrift/kumiko-headless@0.340.0

## 0.339.0

### Minor Changes

- d5b87a1: Both framework lightboxes can now page through several images. The React `Lightbox` primitive accepts `images`, `index` and `onIndexChange` as an alternative to `src`/`alt`, and the Apex marketing lightbox walks all `.shot-frame` screenshots on the page. Both wrap around at the ends and respond to the arrow keys.

  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: Lightbox pages through multiple images
  detail: |
    `LightboxProps` is now a union: the existing `src`/`alt` form is unchanged, and the new `images` + `index` + `onIndexChange` form renders previous/next buttons, a position counter and ArrowLeft/ArrowRight navigation with wrap-around when more than one image is given. The Apex lightbox collects every `.shot-frame img` on open and gains previous/next buttons; its CSP script hash changed. New i18n keys: `kumiko.lightbox.previous`, `kumiko.lightbox.next`, `kumiko.lightbox.position`.
  -->

- b4c15f6: Theme mode auto follows prefers-color-scheme

  <!-- kumiko-changes
  feature: renderer-web
  type: improvement
  title: Theme preference auto follows the OS color scheme live; ThemeToggle and ThemeMenuItem step through light, dark and auto, a stored choice wins, and defineAppTheme accepts defaultColorScheme
  migration: |
    Apps with a theme-restore inline script in their host HTML must update it. The toggle can now store "auto", which an old script that only checks for "dark" treats as light, so dark-mode users see a light flash on load. Use the script from the comment in renderer-web tokens.ts, which also handles "auto" via matchMedia. Under a strict CSP, update the script hash or keep the nonce.
  -->

### Patch Changes

- Updated dependencies [5b6e5f7]
- Updated dependencies [c1e6186]
- Updated dependencies [fcbf184]
- Updated dependencies [d5b87a1]
- Updated dependencies [e3adda3]
- Updated dependencies [1954386]
- Updated dependencies [b040ca7]
- Updated dependencies [252f749]
  - @cosmicdrift/kumiko-framework@0.339.0
  - @cosmicdrift/kumiko-types@0.339.0
  - @cosmicdrift/kumiko-headless@0.339.0

## 0.338.0

### Patch Changes

- 42450a6: configEdit number and money fields without a default now start empty instead of showing 0, so saving no longer writes an unintended 0. Clearing a stored number or money value resets this scope's override.

  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: configEdit number and money fields start empty without a default
  detail: |
    Number and money fields without a default no longer show 0, so saving does not write an unintended 0. Clearing a stored value resets this scope's override instead of sending an empty number.
  -->

- Updated dependencies [c710f1e]
- Updated dependencies [3613e5a]
- Updated dependencies [3451156]
- Updated dependencies [4a13a0e]
- Updated dependencies [57467b5]
- Updated dependencies [e8e5e2f]
- Updated dependencies [bac056f]
- Updated dependencies [f4f3d4a]
- Updated dependencies [87938e0]
- Updated dependencies [51b4867]
- Updated dependencies [d1bba78]
  - @cosmicdrift/kumiko-types@0.338.0
  - @cosmicdrift/kumiko-framework@0.338.0
  - @cosmicdrift/kumiko-headless@0.338.0

## 0.337.1

### Patch Changes

- 6c1c1d4: The generated secrets screen now hides fixed secret keys the current user may not write according to the key's `writeRoles`, and drops sections left without visible keys. The generator emits a per-field `fieldAccess` map on the screen for this. It only affects what the UI shows; the server-side write check is unchanged and still decides.

  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: Secrets screen hides keys the user cannot write
  -->

- Updated dependencies [b1b01b8]
- Updated dependencies [6c1c1d4]
  - @cosmicdrift/kumiko-framework@0.337.1
  - @cosmicdrift/kumiko-types@0.337.1
  - @cosmicdrift/kumiko-headless@0.337.1

## 0.337.0

### Minor Changes

- a7fcca9: A number field's unit now always sits inside the field. Before, a label wider than the input (for example once the "changed" marker appeared) widened the form cell, and the unit moved to the right edge of the cell, next to the field. relatedList `groupBy.label` is optional: a group with neither `label` nor a `labels` entry shows its rows without a header and stays open, so a list can keep a header for one group only, such as the done posts. Boot rejects a `collapsedWhen` group that has no header. `DataTableRowGrouping.headerLabel` may return `undefined` for such a group. The required i18n keys now include the `groupBy` header keys of an entityList `expandableRow`, not only those of projectionDetail sections.

  <!-- kumiko-changes
  feature: renderer-web
  type: fix
  title: A number field's unit stays inside the field when the label is wider than the input
  detail: |
    Icon, input and unit of a `kind: "number"` input share one box (`data-slot="number-field"`), and the form grid's number cell sizes that box to 8rem instead of the bare input. Before, a label wider than the input (a long label, or the "changed" marker appearing while editing) widened the cell, and the unit was anchored to the cell's right edge, next to the field.
  migration: |
    No code change needed. Custom CSS that sized number inputs through `[&_input]` inside the number cell targets `[data-slot=number-field]` now.
  -->

  <!-- kumiko-changes
  feature: types
  type: improvement
  title: relatedList groupBy.label is optional; groups without a header show their rows directly
  detail: |
    `RelatedListGroupBy.label` is optional. The header key of a group is `labels[value] ?? label`; a group without one renders its rows without a header row and never collapses. `relatedListGroupKey` and `relatedListGroupHeaderLabel` resolve the group key and its header key; `collapsedWhen: null` now matches rows whose field is empty.
  migration: |
    No code change needed. To hide a header, drop `label` and name only the groups that keep one in `labels`, for example `{ field: "status", collapsedWhen: "done", labels: { done: "<key>" } }`.
  -->

  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: Boot rejects a collapsed relatedList group without a header; expandableRow groupBy keys are required i18n keys
  detail: |
    Boot fails when `groupBy.collapsedWhen` names a group that has neither `label` nor a `labels` entry, because its rows could never be opened. The required surface keys now include `groupBy.label` and `groupBy.labels` of an entityList `expandableRow`, as they already did for projectionDetail relatedList sections.
  migration: |
    Add translations for expandableRow `groupBy` header keys if the i18n check reports them missing.
  -->

  <!-- kumiko-changes
  feature: renderer
  type: breaking
  title: DataTableRowGrouping.headerLabel may return undefined
  detail: |
    `DataTableRowGrouping.headerLabel` returns `string | undefined`. `undefined` means the group has no header: the default web DataTable renders its rows without a header row and never collapses them.
  migration: |
    Custom DataTable primitives that render `rowGrouping` handle `undefined` from `headerLabel` by rendering the group's rows without a header.
  -->

### Patch Changes

- 9237bbc: A configEdit screen shows a server validation error at the field whose value was rejected, for example the pattern message of a Stripe webhook secret. Before, it showed only the generic "Invalid input." banner. `groupIssuesByPath` is exported from `@cosmicdrift/kumiko-headless`.

  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: configEdit shows server validation errors at the affected field
  detail: |
    `config:write:set` reports its issues at path `value`. The configEdit submit maps the issues of the failed batch command (`failedIndex`) to that command's field, and RenderEdit puts server field issues from a `customSubmit` into the form controller, the same way `controller.submit()` does. The banner stays for issues no rendered field can show and for network failures.
  migration: |
    No code change needed.
  -->

- 3ad5398: Anonymous SSE signals no longer carry row id or version

  An anonymous /api/sse connection gets every row signal of a declared liveEntities entity, including rows the anonymous query hides. The frame now carries only aggregateType, eventType and createdAt, so a public viewer can no longer see which hidden rows exist or change; signed-in connections keep id and version. LiveEvent.data.id and version are optional in kumiko-renderer accordingly.

  <!-- kumiko-changes
  feature: framework
  type: fix
  title: Anonymous SSE signals no longer carry row id or version
  -->

- f813603: A tabs layout on a host with `Tabs` but no `WizardStepGroup` now falls back to a stacked form instead of throwing. After a server validation error the form jumps to the first tab that actually shows the errored field, skipping tabs where it is hidden. A delete handler that returns a non-error value no longer shows an empty error banner. The list search box keeps keystrokes typed while the parent echoes the previous search value late. A money value whose stored currency is not a three-letter code falls back to the field currency instead of crashing the screen. Embedded-list reference columns remount instead of breaking hook order when the column set changes. The wizard step check parses the form once per change instead of once per step.

  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: Tabs fallback, error-tab jump, list search echo and money currency no longer misbehave
  -->

- b79a8a3: A projectionDetail header subtitle stays visible on a host with `PageHeader` but no `MetricBand`. `navigateToReturn` applies the restored host state only when the return target is the host the `returnTo` value names, so a caller-supplied target no longer inherits a foreign host's tab, filters and nested `returnTo`. The `screenPadding` and `scrollBody` docs now state that `scrollBody` wins, and the number input docs match the web behavior.

  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: Header subtitle without MetricBand and navigateToReturn state no longer misbehave
  -->

- 7d00ea9: An entityEdit delete action with a `redirect` now still reports the deletion to its host, and a delete with no entity list screen reloads the record instead of leaving the form on the deleted record. Overflow-menu actions are disabled while one is running, so a second click can no longer fire the write twice. URL prefill ignores an empty money param, non-finite number params, embedded-list cells with too many decimals or invalid dates, and a dateRange filter with `from` after `to` is put in order before it reaches the handler.

  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: Screen actions and URL prefill no longer leave stale, doubled or invalid state
  -->

- Updated dependencies [9237bbc]
- Updated dependencies [c68ebb6]
- Updated dependencies [3ad5398]
- Updated dependencies [3ad5398]
- Updated dependencies [3ad5398]
- Updated dependencies [3ad5398]
- Updated dependencies [a7fcca9]
- Updated dependencies [469df86]
- Updated dependencies [8b6daed]
- Updated dependencies [c2da99c]
- Updated dependencies [7949847]
- Updated dependencies [a5023de]
- Updated dependencies [edc2b80]
- Updated dependencies [acde687]
- Updated dependencies [e889f3f]
  - @cosmicdrift/kumiko-headless@0.337.0
  - @cosmicdrift/kumiko-framework@0.337.0
  - @cosmicdrift/kumiko-types@0.337.0

## 0.336.1

### Patch Changes

- Updated dependencies [ad3999e]
  - @cosmicdrift/kumiko-framework@0.336.1
  - @cosmicdrift/kumiko-headless@0.336.1
  - @cosmicdrift/kumiko-types@0.336.1

## 0.336.0

### Minor Changes

- b83c348: Live updates over `/api/sse` no longer carry field values. A frame now holds only the entity, the event type, id, version and createdAt, and clients load the data with a query, which runs its own access check. Anonymous connections receive signals only for entities that an anonymously callable query declares through the new `liveEntities` option on a query handler. Frames without an entity, such as in-app notifications, now go only to the addressed user. `createSseRoute` takes a second argument with the entities that anonymous connections may follow, and `collectAnonymousLiveEntities(registry)` computes it. Boot fails when `liveEntities` names an unknown entity.

  <!-- kumiko-changes
  feature: framework
  type: breaking
  title: /api/sse sends change signals without field values; anonymous connections only for declared entities
  detail: |
    The SSE broadcast consumer no longer puts the event payload (changes, previous) on the tenant channel, because that channel fans out to every tenant member and to anonymous connections. Entity frames carry `{ id, aggregateType, eventType, version, createdAt }`. Anonymous connections get entity signals only for entities named by an anonymously callable query via the new `liveEntities` option; the query name alone grants nothing, because a signal carries the id of every row, including rows the query filters out. Frames without an entity are delivered only when `data.userId` matches the connected user. Boot fails when `liveEntities` names an unregistered entity.
  migration: |
    Code that reads `data.payload` from SSE frames must load the data with a query after the signal instead. Public pages that update anonymously add `liveEntities: ["<entity>"]` to the anonymous query they refetch (for example a `page:current` query), otherwise the live update stays off for anonymous visitors. `createSseRoute(broker)` now needs a second argument, `{ anonymousLiveEntities: collectAnonymousLiveEntities(registry) }`.
  -->

  <!-- kumiko-changes
  feature: renderer
  type: breaking
  title: LiveEvent data has no payload, it carries eventType
  detail: |
    `LiveEvent.data` is now `{ id, aggregateType, eventType, version, createdAt }`. The server sends signals only, so consumers refetch through a query.
  migration: |
    Replace reads of `event.data.payload` with a query refetch. `useQuery({ live: true })` already does this and needs no change.
  -->

  <!-- kumiko-changes
  feature: renderer-web
  type: improvement
  title: EventSource live events parse the signal-only frame
  detail: |
    `createEventSourceLiveEvents` forwards the new frame shape without payload and with `eventType`.
  migration: |
    No code change needed.
  -->

  <!-- kumiko-changes
  feature: types
  type: improvement
  title: Query handlers can declare liveEntities
  detail: |
    `QueryHandlerDefinition` and the inline `queryHandler` options accept `liveEntities`, the entities whose changes the query reflects. Anonymous callers with access to the query receive /api/sse change signals for them.
  migration: |
    No code change needed.
  -->

- 7d5428e: New framework hook `useReportStepComplete(reportStepComplete, complete)` in `@cosmicdrift/kumiko-renderer`. Extension wizard steps report whether they hold their data without a raw `useEffect`, which the no-raw-hooks guard rejects in app screens. With `complete === null` (data still loading) it reports nothing; otherwise it reports on every change. The no-raw-hooks guard hint names the hook.

  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: useReportStepComplete reports an extension wizard step's completeness without a raw useEffect
  detail: |
    `useReportStepComplete(props.reportStepComplete, complete)` with `complete: boolean | null`. `null` reports nothing (data loading), a boolean is reported whenever it changes. Outside update-mode wizards `reportStepComplete` is undefined and the hook does nothing.
  migration: |
    Extension steps that call `reportStepComplete` from a `useEffect` should switch to `useReportStepComplete(reportStepComplete, complete)`; app repos need this to pass the no-raw-hooks guard.
  -->

### Patch Changes

- 47e769d: On narrow viewports, a wizard that edits an existing record shows the step label as an expandable step list (same done and jump rules as the rail), so phones can jump between steps. Below `sm` the pinned form footer is always one fixed-height row: Back as an icon button, every other action in a "…" popover (shown only while one of them is enabled, with a dot when there are unsaved changes), and the primary action filling the rest with a one-line label. `@cosmicdrift/kumiko-renderer` exports `FOOTER_ACTION_ROLE_PROP` and `NARROW_LABEL_PROP` so custom footer buttons can mark themselves as Back or primary and give a short phone label.

  <!-- kumiko-changes
  feature: renderer-web
  type: improvement
  title: Update-mode wizards get a step picker on narrow viewports; the pinned footer is a single fixed row on phones
  detail: |
    `StepBar` with `onStepSelect` and `selectableSteps="all"` renders the compact label as a dropdown listing every step. Below `sm` the pinned footer is one row: Back as icon, other actions in a "…" popover that only shows while one of them is enabled, primary action filling the rest. New renderer markers `FOOTER_ACTION_ROLE_PROP` and `NARROW_LABEL_PROP` classify custom footer buttons.
  migration: |
    No code change needed.
  -->

- Updated dependencies [e91de78]
- Updated dependencies [e19453a]
- Updated dependencies [83378b1]
- Updated dependencies [c95f017]
- Updated dependencies [58154f0]
- Updated dependencies [b83c348]
- Updated dependencies [4618e1d]
  - @cosmicdrift/kumiko-framework@0.336.0
  - @cosmicdrift/kumiko-types@0.336.0
  - @cosmicdrift/kumiko-headless@0.336.0

## 0.335.0

### Minor Changes

- 7cdc623: A wizard that edits an existing record now shows each step as done by what the record already holds, and every step is a jump target. A fields step counts as done when its fields validate and at least one visible, editable field that is not a select or boolean has a value, or when the user passed it with Next. Jumping forward still validates the step you leave. Extension steps report completeness through the new `reportStepComplete` prop of `ExtensionSectionProps`. `StepBar` gets `doneSteps` and `selectableSteps`. Create-mode wizards are unchanged. A `writeHandler` record action on a projectionDetail or entityEdit screen gets an optional `redirect` (same forms as entityEdit `redirect`, a valid `returnTo` wins), and a delete action that removes the shown record now leaves the screen (`returnTo`, else `listScreenId` or the entity's list screen) instead of showing "record not found". The boot validator checks `redirect` targets on these actions.

  <!-- kumiko-changes
  feature: renderer
  type: breaking
  title: Wizard editing an existing record shows data-based done state and allows jumping to any step; delete record actions leave the screen
  detail: |
    Update-mode wizards compute done per step from the record (valid, non-empty fields, or passed via Next) and make every non-current step a jump target; forward jumps run the current step's validate gate. `ExtensionSectionProps.reportStepComplete` lets extension steps report completeness. `StepBar` gets `doneSteps` and `selectableSteps`. A writeHandler record action with `redirect`, or a delete of the shown record, navigates away (returnTo, redirect, listScreenId, entity list) instead of refetching.
  migration: |
    Extension wizard steps in an entityEdit that edits an existing record should call `reportStepComplete(true)` (usually from an effect) once they hold their data, otherwise the step bar shows them as not done until the user passes them with Next. This also applies to singleton wizards (e.g. a company-setup wizard), whose steps now show done by data and are all jump targets; tests that assumed back-only chips must be updated. A delete writeHandler action on a projectionDetail or entityEdit now navigates away after success (returnTo, else listScreenId or the entity's list) instead of refetching into "record not found"; set `redirect` to choose another target. List row actions are unchanged.
  -->

  <!-- kumiko-changes
  feature: renderer-web
  type: improvement
  title: StepBar supports explicit done state and jumping to any non-current step
  detail: |
    The default `StepBar` forwards the new `doneSteps` and `selectableSteps` props: an upcoming chip can be a button that shows its number, and done state no longer has to follow position.
  migration: |
    No code change needed.
  -->

  <!-- kumiko-changes
  feature: types
  type: improvement
  title: RowActionWriteHandler gets an optional redirect for record actions
  detail: |
    `redirect` takes the same forms as entityEdit `redirect` and is honored on projectionDetail and entityEdit header and section actions, not on list row actions.
  migration: |
    No code change needed.
  -->

  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: Boot validator checks redirect targets of writeHandler record actions
  detail: |
    An unknown `redirect` screen on a projectionDetail or entityEdit action or section action fails boot, like entityEdit `redirect`.
  migration: |
    If a writeHandler record action already carries a `redirect` that does not resolve to a registered screen, fix or remove it.
  -->

### Patch Changes

- a4fa088: A projectionDetail screen with a header card (headerRegion with metrics or header actions) on a full-height screen form without tabs now defaults to a `4xl` column instead of 640px, and the metric band lines up with the form column instead of carrying its own padding. An explicit `layout.width` still wins. Explicit screen form widths (`3xl`, `4xl`, `full`) now left-align with the form column instead of centering, which moves screens such as the showcase item edit. Typing into a password input that shows a clear or undo action no longer remounts the input and drops focus after the first character.

  The secretMint reveal phase with a confirm step renders as one screen form. The reveal block (title, warning, secret) leads the confirm form through the new `RenderEdit` prop `leadContent`, and the confirm form no longer sits in a second card. The `kumiko-screen-secret-mint-card` test id now marks only that reveal block. The confirm step shows the parent screen's translated title (new `RenderEdit` prop `i18nScreenId`) instead of the raw key `<screen>:confirm`.

  Text config keys stored encrypted at rest (`encrypted: true` or `backing: "secrets"`, such as the Stripe API key and webhook secret) are write-only on generated settings screens. The field shows whether this scope stores a value, keeps it unless a new one is typed, and resets it when cleared. Hand-written configEdit text fields over such keys become write-only as well, and form drafts never store write-only fields. `config:write:set` answers with the mask for these keys, and pattern, select option and extension validation errors no longer return the value. A hand-written configEdit screen may declare `writeOnly` only on a field whose key is encrypted at rest; other keys fail at boot.

  <!-- kumiko-changes
  feature: renderer-web
  type: fix
  title: Header-card detail screens default to a 4xl column; metric band aligns with the form column; explicit screen form widths left-align; password input keeps focus
  -->

  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: secretMint reveal and confirm render as one screen form with the translated screen title; new RenderEdit props leadContent and i18nScreenId
  -->

  <!-- kumiko-changes
  feature: framework
  type: fix
  title: Encrypted-at-rest text config keys derive writeOnly settings fields; boot validator allows writeOnly on configEdit only for those keys
  -->

  <!-- kumiko-changes
  feature: config
  type: breaking
  title: config:write:set masks the echoed value for encrypted-at-rest keys; validation errors no longer include the value
  migration: |
    A caller that reads `data.value` from a `config:write:set` result for a key with `encrypted: true` or `backing: "secrets"` now gets the mask. Use the value it sent instead. Tests that match the `value` param of a validation error on such a key need to drop that expectation.
  -->

- 70aa253: Review round 2 fixes across the feature AST, codemods, the template-resolver and the renderer router.

  - feature-ast: handler lookup falls back to the header when the body carries no match, a `zod` namespace import (`import * as z`) is recognised, and patch edits no longer overlap.
  - Codemods: the PII heuristic matches segment-aligned names, the open-to-all codemod sets its exit code, and `failUnprocessable` calls are migrated.
  - template-resolver: the row types and the public output now use the real base columns. `by-slug`, `by-tenant`, `list`, `find-by-id` and the `TemplateResource` API return `modifiedAt` (null until the first edit) instead of `updatedAt`, which was always undefined at runtime. The user-content export reads `modifiedAt` too.
  - renderer: `formatPath` and `parsePath` encode and decode every path segment, so an entity id like `foo/bar` or `ä b` survives a round trip. A malformed percent-escape in the URL resolves to no route.

  <!-- kumiko-changes
  feature: template-resolver
  type: breaking
  title: TemplateResource and text-block/collection query outputs expose modifiedAt instead of updatedAt
  migration: |
    Rename reads of `updatedAt` to `modifiedAt` on TemplateResource, the by-slug, by-tenant, list, find-by-id and collection queries, and the template-resolver web BlockSummary. The old field was never populated at runtime; the new one is an ISO timestamp, or null for a row that was never edited.
  -->

  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: Router paths encode and decode each segment, so entity ids with slashes or spaces round-trip
  -->

- 567a4bd: The app-schema JSON-safety check now rejects `NaN`/`Infinity` defaults and guards against self-referencing values. The agent doc lint reports exposed handlers whose input schema cannot be converted to JSON Schema (they were silently left out of the agent manifest). Icon-only list and edit action buttons now also set `title`, so sighted mouse users get the hover tooltip.

  <!-- kumiko-changes
  feature: framework
  type: fix
  title: App-schema JSON-safety rejects NaN/Infinity and cyclic defaults
  -->

  <!-- kumiko-changes
  feature: agent-tools
  type: fix
  title: Agent doc lint reports exposed handlers with a non-convertible input schema
  -->

  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: Icon-only list and edit action buttons set a hover title
  -->

- d7d5bd7: Renderer review fixes. Deleting a secret on a secretsEdit screen now asks for confirmation first (new `config.secrets.deleteConfirm` key) and the delete button is disabled while a save or delete is running. The multiSelect checkbox group is exposed as a labelled group (`GridProps.ariaLabelledBy`). The inline reference-create dialog seeds `currency: { kind: "tenant" }` money fields from the tenant currency. Fields declared only inside a section `groups` entry now get their `visible`/`readOnly`/`required` conditions registered. `onChange`'s `valid` ignores issues on hidden fields and outside the `fields` scope, like submit does (shared `relevantFieldIssues` helper). Copy-link in the form footer keeps a 44px touch target on narrow viewports. A free-text sibling-field number unit longer than 8 characters is no longer rendered as a suffix.

  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: Secret delete confirmation, grouped-field conditions, scoped valid flag, tenant currency in reference-create dialog
  -->

  <!-- kumiko-changes
  feature: renderer-web
  type: fix
  title: Labelled multiSelect checkbox group, mobile touch target for secondary form actions, bounded number unit suffix
  -->

- e4171a0: Form and list fixes. A scoped `validate()` entry such as `address.city` no longer reports sibling issues like `address.zip`. Root-level `.refine()` issues now show as a banner in `RenderEdit` instead of blocking submit silently. In tabs mode the active tab follows its id when a field change hides an earlier tab, and an explicit subtitle override is kept. An entityEdit update redirect with `idFrom` reads the saved projection, so a changed parent FK redirects to the new parent. A row-extractor key missing from the row no longer wipes the target field's default. `relatedList` client-side sorting orders numeric strings by value, puts empty values last and compares text locale-aware. A reference list facet warns in dev when the lookup hits its row cap.

  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: Scoped validation matches exact paths, root refine issues are visible, tabs keep the active tab by id, update redirects use the saved FK, related list sorting handles numeric strings, nulls and locales
  -->

- 1e25ae5: A writeForm section keeps its error banner when the server reports an issue no rendered field can show (`version`, `id`, a root-level refine, a hidden field), instead of failing the save without any visible message.

  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: writeForm section shows the error banner for issues no rendered field can display
  -->

- 8a49831: Ended session leads back to the login screen

  When the server ends a session (revoked, expired), the app now shows the login screen with a short hint instead of a raw error banner. After signing in again the user lands on the same screen as before.

  <!-- kumiko-changes
  feature: auth-email-password
  type: fix
  title: Ended session leads back to the login screen
  -->

- Updated dependencies [ff1dea2]
- Updated dependencies [d973444]
- Updated dependencies [a4fa088]
- Updated dependencies [ed072dc]
- Updated dependencies [44c5898]
- Updated dependencies [c97a39a]
- Updated dependencies [bf12ac5]
- Updated dependencies [6d4068f]
- Updated dependencies [1e9cc86]
- Updated dependencies [1da9e2c]
- Updated dependencies [a86aa83]
- Updated dependencies [f86bcd2]
- Updated dependencies [a8f5305]
- Updated dependencies [0705037]
- Updated dependencies [4805c38]
- Updated dependencies [4f6e8d7]
- Updated dependencies [099f406]
- Updated dependencies [70aa253]
- Updated dependencies [837245e]
- Updated dependencies [5b6f9da]
- Updated dependencies [4805c38]
- Updated dependencies [4805c38]
- Updated dependencies [c791abd]
- Updated dependencies [782fdea]
- Updated dependencies [0191e3e]
- Updated dependencies [b18daf9]
- Updated dependencies [ff29a06]
- Updated dependencies [dae5a21]
- Updated dependencies [67703a0]
- Updated dependencies [567a4bd]
- Updated dependencies [f5ff653]
- Updated dependencies [5bca19c]
- Updated dependencies [85dead2]
- Updated dependencies [9acf185]
- Updated dependencies [d7d5bd7]
- Updated dependencies [e4171a0]
- Updated dependencies [57f0e78]
- Updated dependencies [5e9cc10]
- Updated dependencies [a86aa83]
- Updated dependencies [a39d8a6]
- Updated dependencies [9061d9e]
- Updated dependencies [e550021]
- Updated dependencies [4e617da]
- Updated dependencies [3d37d50]
- Updated dependencies [7cdc623]
  - @cosmicdrift/kumiko-framework@0.335.0
  - @cosmicdrift/kumiko-types@0.335.0
  - @cosmicdrift/kumiko-headless@0.335.0

## 0.334.0

### Minor Changes

- 6633f59: Form gaps for settings screens:

  - A `writeForm` section that fills a whole tab puts its submit button into the pinned form footer.
  - `optionsQuery` rows may carry `description` (muted second line) and `group` (heading). The combobox and the radio list show both. Options with either one never render as segments.
  - `optionsQueryPayload` values may be `{ field: "<sibling>" }`. The select reloads when that field changes and clears a value the new rows no longer contain. A cleared config select resets the key, so the inherited value applies again. On config keys, `field` names another key of the same feature on the same settings mask. The boot validator checks the names, and `writeForm` fieldDefs now go through the select checks too.
  - The origin line and cascade level rows on `configEdit` fields show the option label instead of the raw value or id.
  - New `writeOnly: true` on entity text fields with `find: "secret"`. Reads return `true` (set) or `null` and never the value. On write, `""` keeps the stored value and `null` clears it. The edit form shows a masked input with a "set" placeholder and a remove action. `maskWriteOnlyFields(entity, row)` is exported from `@cosmicdrift/kumiko-framework/engine` for custom query handlers that return executor rows.

  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: Settings form gaps: writeForm footer submit, option description/group, dependent optionsQueryPayload, config badge label, writeOnly secret fields
  -->

- bc0172a: Generated config screens (configEdit, secretsEdit, extension-selector dashboard) render as a settings list: section header on top, one row per key with label, description, origin and reset on the left and the control on the right, hairlines between rows and an accent line on values set at the current level. `EditLayout.variant: "settings-list"` enables the layout, `RenderEditProps.dirtyFooter` shows the unsaved count with Discard and Save changes, `validateOnChange` shows field errors while typing. Number bounds on config keys are validated on the client and read "Must be 1000 or less" / "Must be at least 1". Rows split into two columns by container width, so they stack next to a sidebar on tablets.

  `DashboardScreenDefinition.showUpdatedAt` (default true) hides the "As of" timestamp; the selector dashboard sets it to false. `DashboardScreenPanel.chromeless` embeds a panel's screen without card frame and without its own screen padding, aligned to the page grid; the selector dashboard uses it. Features can name the config section via `<feature>.settings.section`; tenant-settings uses it and the platform screen is titled "Tenant defaults" to match the navigation.

  Consumer tests on secretsEdit need updating: the `required-marker-<field>` test id is gone (a missing required secret now shows as the `secret-not-set-<field>` status), a stored secret gets `secret-saved-<field>`, and `secrets-edit-submit` stays disabled until at least one secret is entered.

  <!-- kumiko-changes
  feature: renderer-web
  type: improvement
  title: Settings list layout for generated config and secrets screens
  -->

### Patch Changes

- b35fe6b: Screen layouts line up across screen types. Forms, lists and dashboards share one screen inset (`px-4 md:px-10`), stacked related lists no longer pad themselves inside their section, the reference create dialog renders its form bare under the modal title, secretMint reveal and done phases use the form screen layout (new `CardOptions.screenBody`), and a projectionDetail with a header card renders as a screen form instead of a card form.

  A projectionDetail with a header card and without `layout.width` now uses the screen form column width (640px), the same as the edit screen of that record. Set `layout.width` on the detail screen to keep it wider.

  <!-- kumiko-changes
  feature: renderer-web
  type: improvement
  title: Shared screen inset and aligned layouts for lists, forms, dialogs and secret mint
  -->

- Updated dependencies [6633f59]
- Updated dependencies [6633f59]
- Updated dependencies [b35fe6b]
- Updated dependencies [bc0172a]
  - @cosmicdrift/kumiko-types@0.334.0
  - @cosmicdrift/kumiko-framework@0.334.0
  - @cosmicdrift/kumiko-headless@0.334.0

## 0.333.0

### Minor Changes

- 90420cb: Additive screen options for list, drawer, form and wizard screens

  entityList: `facets` (per-field `display: "chips"`, `showCounts`, `hideEmpty`, `extraOptions`, or `false` to hide), `defaultFilters` (initial value only, the URL wins, "no filter" stays chosen) and `rowActionMode`. Row actions get `display: "button" | "link" | "icon"`; with `display` set an action stays inline next to the kebab. Drawer actions get `title` / `subtitle` (i18n keys, `{param}` filled from the row prefill). Edit fields get `submit: false` (kept out of the payload), actionForm gets `footerActions` (patch values, then submit), relatedList gets `groupBy` / `rowTone` / `rowActionMode`. Wizard sections get `subtitle`, `layout.wizard.aside.upNext` adds an "up next" box, entityEdit gets `titleTemplate`. `Button` gets a `pressed` style, the DataTable contract `rowGrouping` / `rowTone`, `StepBar` `subtitles` / `upNext`, `Drawer` `subtitle`.

  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: New optional screen options for facet chips, default filters, row action display, drawer titles, footer actions, grouped related lists and wizard side info
  migration: No code change needed.
  -->

  - Screenshot runner: `SCREENSHOT_DESKTOP_WIDTH` overrides the desktop viewport width (default 1920).

### Patch Changes

- Updated dependencies [2d7f76f]
- Updated dependencies [90420cb]
  - @cosmicdrift/kumiko-framework@0.333.0
  - @cosmicdrift/kumiko-types@0.333.0
  - @cosmicdrift/kumiko-headless@0.333.0

## 0.332.0

### Minor Changes

- b81f794: projectionDetail header subtitle with several parts and links

  `header.subtitle` accepts a list of parts (field name or `{ field, navigate }`). Empty parts drop out, the rest are joined by a "·" separator, and a part with `navigate` links to the referenced record (entity or screen target, only when reachable). The Link primitive gets an optional `onPress` for SPA navigation, Text an optional `decorative` flag. `subtitleHref` stays valid with the string form only; the boot validator rejects the combination with a list.

  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: projectionDetail header subtitle can show several parts, each optionally linking to the referenced record
  migration: No code change needed.
  -->

### Patch Changes

- ae6d506: Narrow-card meta separator ("·") is now rendered as an element instead of `before:content`, so it survives consumer Tailwind scans of the published dist. The value span keeps its `data-testid` and exact text. The mobile page-header overflow trigger (`shell-header-overflow-trigger`) now has its own aria-label "Page actions" (was "More actions", same as row menus); E2E selectors by label need updating.

  <!-- kumiko-changes
  feature: renderer-web
  type: fix
  title: Card subtitle separators render in apps again, header overflow trigger has its own label
  -->

- 14c0fb8: The phone header overflow is now a right-aligned menu (`role="menu"`, arrow-key navigation) instead of a full-width panel, and `ThemeToggle` renders as a labelled row inside it. `ThemeToggle` titles default to the new i18n keys `kumiko.theme.dark` / `kumiko.theme.light`. On phones, a list's primary toolbar action without `onCreate` moves into the page header as an icon button.

  Inline embedded-list tables no longer squeeze reference, select and number columns: columns have realistic minimum widths (the table scrolls horizontally below their sum), widths sit on `<col>` so text and reference columns take the free space, and the sticky actions column fits its four buttons.

  <!-- kumiko-changes
  feature: renderer-web
  type: fix
  title: Phone header overflow is a right-aligned menu with labelled rows, primary list toolbar action moves into the header on phones
  -->

  <!-- kumiko-changes
  feature: renderer-web
  type: fix
  title: Embedded list tables keep readable column widths and scroll instead of squeezing, actions column fits its buttons
  -->

- b4e827d: `ActionMenuItemSpec` takes an optional `testId` that overrides the menu entry's default `data-testid` in the action overflow menu and the phone header menu. `Button` takes `expanded` (rendered as `aria-expanded`). New icon key `chevron-up`. Below 768 px the whole `header-actions` container sits in the closed "…" menu: E2E settled checks should wait for `[data-kumiko-layout="shell-header"]` and open header actions via `shell-header-overflow-trigger`.

  <!-- kumiko-changes
  feature: renderer-web
  type: improvement
  title: Menu items accept testId, Button accepts expanded, chevron-up icon
  -->

- Updated dependencies [991ed87]
- Updated dependencies [dcf135e]
- Updated dependencies [3917e63]
- Updated dependencies [b81f794]
- Updated dependencies [541d24b]
- Updated dependencies [e82b023]
- Updated dependencies [b4e827d]
- Updated dependencies [dcf135e]
- Updated dependencies [dcf135e]
  - @cosmicdrift/kumiko-framework@0.332.0
  - @cosmicdrift/kumiko-types@0.332.0
  - @cosmicdrift/kumiko-headless@0.332.0

## 0.331.0

### Minor Changes

- 16797a4: entityList rows can expand into a related list

  `expandableRow` on an entityList declares a related list under each row, with the same fields as a projectionDetail `relatedList` section (query, `parentFilter` or `parentParam`, columns, row and toolbar actions, emptyState). The parent id is the row's `id`. An arrow button at the start of the row opens and closes the area, carries `aria-expanded`, and works by keyboard. Several rows can be open at once. A successful write from the area reloads both the related list and the parent list, so counters on the parent row update. The boot validator and the role projection check the area like a relatedList section. `DataTableProps` gains `expandedRowIds`, `onToggleRowExpanded` and `renderExpandedRow` for custom DataTable primitives.

  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: entityList rows can expand into a related list with its own row actions (expandableRow)
  -->

- 50ddb3c: Phone-width shell header keeps the title readable and moves actions into one menu

  Below 768px the shell header no longer squeezes or clips the title next to header actions. The title stays on one line with an ellipsis and takes the free space. The primary action renders as an icon-only button with `aria-label` and tooltip; a primary that is `style: "danger"`, needs a confirm, or has no icon goes into the menu instead. All other screen actions and the app's `headerActions` move into a single "…" menu in the shell header. This applies to entityList, edit and projectionDetail screens without any app opt-in. Desktop layout is unchanged.

  `PageHeaderProps` gains `overflowItems` (screen actions for that menu), and `usePageHeaderCompact()` tells a screen whether the compact header is active. App header actions stay mounted while the menu is closed, so global listeners such as a ⌘K shortcut keep working. Icon-only buttons now get `title` from `ariaLabel` when no title is set.

  Also on phones: card subtitles with several meta values wrap to two lines instead of truncating each value; dates, numbers, money and badges never break inside. In the inline form table, "add row" sits below the horizontal scroll area so it stays reachable, and row action buttons in the card layout are 40px.

  <!-- kumiko-changes
  feature: renderer-web
  type: improvement
  title: Phone-width header keeps the title and collects actions in one menu; card meta wraps; inline table add-row stays reachable
  migration: |
    No code change is required. Below 768px, app `headerActions` and secondary screen actions now live in the shell's "…" menu (`shell-header-overflow-trigger`, panel `shell-header-overflow`, items `shell-header-overflow-item-<actionId>`). Mobile e2e tests that clicked these buttons inline must open the menu first. The list "create" button keeps its test id but has no visible text on phones; select it by its aria-label. App header actions stay mounted while the menu is closed, so keyboard shortcuts registered in effects keep working. Apps that replace the `PageHeader` primitive lose the secondary actions on phones, because only the default primitive forwards `overflowItems` to the shell menu.
  -->

- 3ea4ffc: relatedList columns can be formatted like entityList columns

  A relatedList section (projectionDetail tab or entityList `expandableRow`) takes an optional `entity`: an entity name or `feature:entity`. Columns that name a field of that entity render through the same cell formatter as an entityList column. A select shows as a status badge with its translated option label, dates are locale-formatted, and the header defaults to the field's label key. A column's own `sortable` still controls the header sort. The boot validator rejects an `entity` that does not resolve. Without `entity`, columns render as before.

  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: relatedList columns format select, date and other field types like entityList columns (entity)
  -->

- e4ea9f0: Select fields can load their options from a query

  A `select` config key and a `select` field on configEdit and actionForm screens accept `optionsQuery` (a query QN returning `{ rows: { value, label }[] }`) plus an optional static `optionsQueryPayload`. The Settings-Hub derives the field from the config key, the renderer mounts the query and shows the returned labels as they are. The boot validator rejects dead QNs, static `options` together with `optionsQuery`, `allowPerRequest` keys, and `optionsQuery` on entity fields. The write side does not check the value against the query result.

  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: Select fields in configEdit and actionForm screens and select config keys can load their options from a query (optionsQuery)
  migration: No code change needed. Existing select fields and config keys keep their static options.
  -->

### Patch Changes

- Updated dependencies [16797a4]
- Updated dependencies [6b95958]
- Updated dependencies [3ea4ffc]
- Updated dependencies [e4ea9f0]
  - @cosmicdrift/kumiko-types@0.331.0
  - @cosmicdrift/kumiko-framework@0.331.0
  - @cosmicdrift/kumiko-headless@0.331.0

## 0.330.2

### Patch Changes

- Updated dependencies [32a6102]
  - @cosmicdrift/kumiko-framework@0.330.2
  - @cosmicdrift/kumiko-headless@0.330.2
  - @cosmicdrift/kumiko-types@0.330.2

## 0.330.1

### Patch Changes

- d064b0d: Boolean fields in flow forms use the new FieldCellWidth "toggle", which replaces "auto"

  In flow forms (screen forms and drawers) a boolean field's label now shares the top line with its neighbours' labels and the switch sits on the input line. The `FieldCellWidth` union loses `"auto"` and gains `"toggle"`; the default web Grid maps it to a fixed minimum width.

  <!-- kumiko-changes
  feature: renderer
  type: breaking
  title: Boolean fields in flow forms use FieldCellWidth "toggle" instead of "auto"
  migration: |
    Custom Grid/GridCell primitives keyed by FieldCellWidth: rename `auto` to `toggle`.
  -->

- 39c2fbd: projectionDetail tab panels get page padding, recordTitleField on projectionDetail

  Tab panels on a projectionDetail with `layout.mode: "tabs"` now pad their content like the rest of the page: extension, field-section, groups and writeForm tabs render as an unframed padded panel with space below the tab strip. relatedList tabs stay flush. This fixes extension tabs sitting flush against the shell edge since 0.330.0. `CardOptions.framed` (default true) drops the card frame and keeps the padding. A projectionDetail without `header` can set `recordTitleField`: the query output field then titles the page header (breadcrumb "list > record"). The boot check requires the field to be in the query's outputSchema and rejects it next to `header`.

  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: projectionDetail tab panels get page padding, recordTitleField on projectionDetail
  migration: |
    Extension tab panels get their padding back, so extension components that added their own padding to make up for the flush panel in 0.330.0 should drop it. Set `recordTitleField: "<field>"` on a projectionDetail without `header` to show the record name in the breadcrumb.
  -->

- Updated dependencies [63a63d6]
- Updated dependencies [39c2fbd]
- Updated dependencies [03ad4bc]
  - @cosmicdrift/kumiko-framework@0.330.1
  - @cosmicdrift/kumiko-types@0.330.1
  - @cosmicdrift/kumiko-headless@0.330.1

## 0.330.0

### Minor Changes

- dc5981b: Dashboard screens get new chart kinds, panel states and a time range; admin-shell overviews are built from metrics

  Dashboard panels gain the chart kinds `stacked-bars`, `segment-bars` and `stacked-area`, a subtitle, per-series tones, static query `params`, `ignoreScreenFilter`, an empty label and hint, a `span` (half/full width), a stat `sparklineField` and static `tone`, a `negative` tone, an unlabelled `stat-group` KPI strip and bar/badge list columns. Every panel shows skeleton, empty and error states with retry. A screen can declare a `timeRange` control and a `scope` badge and notice. The admin-shell overview screens use all of this and show the metrics of the new `metrics` and `metrics-system` features. `deliveries-by-channel` now labels the email, in-app and push channels.

  <!-- kumiko-changes
  feature: renderer-web
  type: improvement
  title: Dashboard screens get stacked-bars, segment-bars and stacked-area charts, panel states, time range, scope badge and bar/badge list columns
  -->

  <!-- kumiko-changes
  feature: renderer-web
  type: breaking
  title: Dashboard screens show screen.description only when it is an i18n key; plain-text descriptions stay agent-facing and are no longer rendered
  migration: |
    To keep a visible subtitle under a dashboard title, set screen.description to an i18n key (for example "my-feature:screen.overview.description") and register its translations.
  -->

  <!-- kumiko-changes
  feature: metrics
  type: fix
  title: deliveries-by-channel shows readable channel labels instead of raw channel ids
  -->

  <!-- kumiko-changes
  feature: admin-shell
  type: breaking
  title: admin-shell requires the metrics and metrics-system features and builds its overview dashboards from a metrics list
  migration: |
    Mount createMetricsFeature({ metrics: DEFAULT_METRICS }) and createSystemMetricsFeature({ metrics: DEFAULT_METRICS }) from the metrics bundled feature before admin-shell. DEFAULT_METRICS also requires the delivery, sessions, jobs and tenant features.

    If you do not mount all of them, pass the same reduced list to all three: createMetricsFeature({ metrics }), createSystemMetricsFeature({ metrics }) and createAdminShellFeature({ metrics }). Overview panels exist only for metric ids in that list.
  -->

### Patch Changes

- 7a886f1: Published `.d.ts` resolve without extra setup; READMEs ship; renderer-web is a declared dependency

  The emitted declarations that mention `Temporal` or `Bun` now carry a preserved `/// <reference types>` for `temporal-polyfill/global` and `bun-types`, so a consumer without `bun-types` in its tsconfig no longer gets unresolved `Temporal`/`Bun` errors from our declarations. `kumiko-server-runtime` and `kumiko-dev-server` declare `@cosmicdrift/kumiko-renderer-web` as a dependency (they resolve its `styles.css`; it was already installed through bundled-features) and `bun-types` as a dependency. `bundled-features`, `server-runtime`, `dev-server`, `dispatcher-live`, `headless`, `renderer`, `renderer-web` and `cli` ship the README.md their `files` list already named. `bun run check:dist` now typechecks the packed install, checks README shipping, runtime-resolved package declarations and the `styles.css` resolve.

  <!-- kumiko-changes
  feature: server-runtime
  type: fix
  title: server-runtime and dev-server declare their renderer-web dependency and their .d.ts resolve Bun and Temporal types without consumer setup
  -->

- f0dabdf: entityEdit screens show the server's reason when a delete is rejected

  The reason (for example from a preDelete hook) now appears in the form-error banner instead of the confirm dialog closing silently. `RenderEdit`'s `onDelete` may return the rejected write's `DispatcherError` for this.

  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: entityEdit screens show the server's reason when a delete is rejected
  -->

- 1e18129: Number fields use a locale-aware text input (role textbox, not spinbutton)

  Number, bigInt and decimal fields render a text input (role `textbox`) with a decimal or numeric keypad instead of `<input type="number">`. The blurred value is formatted with the app locale and the field `grouping` option (false hides the thousands separator); while focused the raw value is edited. Invalid locale tags fall back to en-US instead of throwing. Numeric and date table cells use tabular figures; the global body default is removed.

  <!-- kumiko-changes
  feature: renderer-web
  type: improvement
  title: Number fields use a locale-aware text input (role textbox, not spinbutton)
  migration: |
    Number inputs are now text inputs. Tests that query a number field by the `spinbutton` role must use `textbox`; code that read `input.valueAsNumber` must parse `input.value`.
  -->

- 1e18129: Screen schema gains createScreen on entityList, recordTitleField on entityEdit and fillHeight on configEdit; extension tabs render unframed

  `createScreen` on an entityList names the screen opened by the create button. `recordTitleField` on an entityEdit shows a field value as the record title in the header breadcrumb (list > record > screen title). `fillHeight` on a configEdit (default true) switches it to the screen-form layout with a pinned footer; `false` restores the card layout. All three are optional and validated at boot. Extension tabs on a projectionDetail no longer wrap their content in a Card, like relatedList tabs. A `headerSlot` now renders inside the page-header slot instead of replacing the header.

  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: Screen schema gains createScreen, recordTitleField and configEdit fillHeight; extension tabs render unframed
  migration: |
    Additive. Set `createScreen: "<screen-id>"` on an entityList and `recordTitleField: "<field>"` on an entityEdit to use them. configEdit screens now fill the shell height; set `fillHeight: false` to keep the card layout. Apps with screenshot tests of extension tabs lose the surrounding card frame.
  -->

- Updated dependencies [dc5981b]
- Updated dependencies [7a886f1]
- Updated dependencies [89e32ce]
- Updated dependencies [f19fb5c]
- Updated dependencies [1e18129]
  - @cosmicdrift/kumiko-framework@0.330.0
  - @cosmicdrift/kumiko-types@0.330.0
  - @cosmicdrift/kumiko-headless@0.330.0

## 0.329.0

### Minor Changes

- 9bbdb64: Button gains `title` and `pressed`; icon set gains `camera` and `headphones`

  `title` renders the native tooltip attribute, `pressed` renders `aria-pressed` for toggle buttons. `camera` and `headphones` join the `NavIconKey` vocabulary and the lucide-backed icon registry.

  <!-- kumiko-changes
  feature: renderer-web
  type: improvement
  title: Button gains title and pressed props; icon set gains camera and headphones
  -->

### Patch Changes

- Updated dependencies [9bbdb64]
- Updated dependencies [9bbdb64]
  - @cosmicdrift/kumiko-types@0.329.0
  - @cosmicdrift/kumiko-framework@0.329.0
  - @cosmicdrift/kumiko-headless@0.329.0

## 0.328.1

### Patch Changes

- 51a6a91: kumiko-headless, kumiko-dispatcher-live, kumiko-renderer and kumiko-renderer-web are published as compiled JavaScript plus .d.ts

  The four client packages now ship `dist` (`.js` and `.d.ts`) instead of TypeScript source. Export keys are unchanged; only the targets behind them move to `dist`. `kumiko-renderer-web` still ships `src/styles.css` and `src/fonts` as source, because the stylesheet and the font server resolve them by path; its Tailwind `@source` list now also scans the compiled `dist` of renderer-web and renderer. `kumiko-renderer-web` now declares `kumiko-framework` and `kumiko-types` as dependencies, which its code already imported.

  <!-- kumiko-changes
  feature: renderer-web
  type: improvement
  title: kumiko-headless, kumiko-dispatcher-live, kumiko-renderer and kumiko-renderer-web are published as compiled JavaScript plus .d.ts
  -->

- Updated dependencies [51a6a91]
- Updated dependencies [863e8e4]
- Updated dependencies [863e8e4]
  - @cosmicdrift/kumiko-headless@0.328.1
  - @cosmicdrift/kumiko-framework@0.328.1
  - @cosmicdrift/kumiko-types@0.328.1

## 0.328.0

### Minor Changes

- 822928f: UI design defaults: fixed-height screens, warm-neutral tokens, IBM Plex

  Declarative screens now follow the Kumiko design refresh. List, detail, form, action form and wizard screens fill the shell height by default (`fillHeight`, opt out with `fillHeight: false` on the screen to get page scrolling back). The renderer ships IBM Plex Sans and Mono instead of hard-wiring Inter (apps that expect Inter set `--font-sans`), uses warm-neutral light and dark tokens with 6px radius, and redesigns pager, row actions, select presentation, form and wizard footers and the detail layout. New optional schema fields (`createLabel`, `searchPlaceholder`, option tones, `description`, `itemNoun`, `valueType`, `summary`, `hideOnNarrow`) and widgets (`PageHeader`, `MetricBand`, `SideBySideTable`) are additive. See docs/reference/theming.md and docs/reference/screen-layout.md.

  <!-- kumiko-changes
  feature: renderer
  type: breaking
  title: Screens fill the shell height by default
  detail: |
    entityList, projectionList, projectionDetail, entityEdit, actionForm and wizard screens now fill the height of the shell content. The table or the form body scrolls inside, the toolbar stays on top and the pager or action bar stays pinned at the bottom (`scrollBody`, `stickyActions`). The shell header is 56px. Custom screens and direct DataTable or Form usage are unchanged.
  migration: |
    Set `fillHeight: false` on a screen to restore the old page scrolling (table grows with its rows, pager below the last row, form footer in the flow). Apps with e2e or screenshot tests that scroll the page to reach the pager or the form footer need to adjust them or opt out per screen.
  -->

  <!-- kumiko-changes
  feature: renderer
  type: breaking
  title: Pager shows a status line, page size select and Page X of Y instead of page numbers
  detail: |
    The numbered page list is gone. The list footer shows "1-19 of 19 <entities>" (with the entity plural label when known), "Page X of Y", previous and next buttons and a page size select (25, 50, 100). Lists without a pager show a plain entry count. The chosen size is kept in the URL under `<screen>.size`.
  migration: |
    Remove code and tests that click numbered page buttons (`-page-N` test ids); use the next and previous buttons. The screen's declared `pageSize` stays the default, `<screen>.size` in the URL overrides it. The new keys `kumiko.pager.pageOf`, `kumiko.pager.status.noun`, `kumiko.pager.pageSize`, `kumiko.pager.pageSizeLabel`, `kumiko.list.count.*` exist in en, de and es; apps with their own locale need them too.
  -->

  <!-- kumiko-changes
  feature: renderer
  type: breaking
  title: rowActionMode adaptive has new semantics and mobile rows lose the kebab for plain navigation
  detail: |
    With `rowActionMode: "adaptive"` (the default), a table with `onRowClick` renders the first cell as a keyboard-operable link and puts all row actions into the kebab. Without `onRowClick` the primary row action is a link-button and the remaining actions go into the kebab (a single action gets no kebab). Below the md breakpoint a row that only navigates shows a chevron and no kebab.
  migration: |
    Code or tests that expect up to two inline row action buttons must open the kebab or use `rowActionMode: "inline"`, which is unchanged. To keep a visible action next to the row link, drop `onRowClick` and declare the action as the primary row action.
  -->

  <!-- kumiko-changes
  feature: renderer
  type: breaking
  title: Form, wizard and detail screens use the board layout
  detail: |
    Screen forms have no card, sections are separated by lines, fields flow in rows with widths by type (text 240px, number 96px, money 160px, date and select 200px, textarea full row) and the page title lives in the shell header. Delete and Copy link move into the header kebab, the footer reads status, Cancel, Save, and the wizard footer has no Cancel. Wizard steps sit in a vertical rail from the lg breakpoint. The first detail header action is a button, further ones sit in the kebab. Detail screens have no header card and use the full width: metrics render as a dl band, tabs are underlined only when active, related lists are full-bleed with a count footer. Required-field asterisks are omitted when every field is required and "All fields are required." is shown instead.
  migration: |
    Adjust screenshots and DOM tests that pin the old card layout. `fillHeight: false` restores page scrolling only; the footer order, the moved actions and the new field layout apply in both modes. Empty list cells render a dash.
  -->

  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: PageHeader slot, MetricBand, wizard Save and close, drawer row actions with unsaved-input guard
  detail: |
    Core primitives `PageHeader` (status and actions portalled into the shell header when a shell provides the slot, otherwise the caller keeps its placement) and `MetricBand` (borderless dl of metrics) are new and optional. Wizards on an existing record show "Save and close". Row actions and related list row actions with `kind: "drawer"` open the action form in a flush drawer. Closing it with unsaved input (X, Escape, overlay, Cancel) asks for confirmation first; nothing is asked after a successful submit. Row action drawers are prefilled from the row through `params`. The action form `summary` renders a context box above the fields.
  -->

  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: Related list no longer claims "showing the first N entries" for a complete list
  detail: |
    The hint "Zeigt die ersten 1 Einträge. Es gibt weitere, die hier nicht angezeigt werden." appeared for a single row even when nothing else existed. It now appears only when more rows exist than were loaded.
  -->

  <!-- kumiko-changes
  feature: renderer-web
  type: breaking
  title: IBM Plex replaces Inter as the default typeface
  detail: |
    renderer-web ships IBM Plex Sans (400, 500, 600) and IBM Plex Mono (400, 500) as self-hosted woff2 files under the SIL Open Font License. `--font-sans` and `--font-mono` default to Plex. Inter is no longer wired in.
  migration: |
    Apps that expect Inter set `--font-sans` (and load the font themselves) in their styles.css or through the theme plugin. Nothing else is needed for apps happy with Plex. Custom server setups that do not use the dev server or the prod build of server-runtime must serve `/assets/kumiko/fonts/*.woff2` from the renderer-web `fonts` folder with the MIME type `font/woff2`, and `font-src 'self'` covers it.
  -->

  <!-- kumiko-changes
  feature: renderer-web
  type: breaking
  title: Warm-neutral design tokens, 6px radius, content on the surface color
  detail: |
    Light and dark themes were rebuilt. Light: surface #FFFFFF, page #F3F2EE, sunken #F6F5F1, line #E2E0D9, strong line #CFCCC3, row line #ECEAE4, control border #908D85, text #1A1C1E, text 2 #474B50, text 3 #5F6368, disabled #8A8E93. New tokens: `--color-foreground-secondary`, `--color-foreground-disabled`, `--color-border-strong`, `--color-border-row`, `--color-status-*-surface` (ok, warn, bad, critical), `--color-status-neutral` and `--color-status-neutral-surface`, `--color-sidebar-muted`, `--color-sidebar-input`. `--radius` is 0.5rem so controls use 6px. The shell content, header and toolbars sit on the card surface, the sidebar (232px wide) takes the page color. Buttons: the secondary variant is a surface with a border, a ghost variant was added. Controls are 36px high (32px small), at least 44px below md.
  migration: |
    Apps that override tokens keep working, but check contrast pairs for the new roles and add overrides for the new tokens if the brand needs them. Apps with hard-coded colors that relied on the page color behind content, on grey secondary buttons or on the 10px radius must adjust. Screenshot tests need new baselines.
  -->

  <!-- kumiko-changes
  feature: renderer-web
  type: breaking
  title: Field presentation follows option count, label length and type
  detail: |
    A select without an explicit `display` renders as a segmented control for up to 3 options with labels of at most 16 characters, as a vertical radio list for up to 3 longer options and as a dropdown for 4 or more. MoneyInput has no stepper, right-aligns its value and shows the currency as a suffix. Number inputs are left-aligned. Fields get a control width by type (number 96px, money 160px, date 200px, select at least 200px, text 240px), labels never wrap, radio lists and textareas take their own row.
  migration: |
    Set `display: "radio"` or `display: "dropdown"` on the select field to pin a presentation. Selects with 4 options no longer render as radio groups by default. Tests that spin a money value with the stepper buttons must type the value instead.
  -->

  <!-- kumiko-changes
  feature: renderer-web
  type: breaking
  title: Drawer widget defaults to the flush variant, Link with target _blank sets rel
  detail: |
    The `Drawer` widget renders flush against the right edge with full height, no margin, no radius and a strong left border unless `variant="floating"` is passed. Every `<Drawer>` without `variant` changes its look. `Link` now forwards `rel` and `target`; with `target="_blank"` the default `rel` is `noopener noreferrer`.
  migration: |
    Pass `variant="floating"` to keep the detached panel look. Tests that assert a missing `rel` on `target="_blank"` links need updating.
  -->

  <!-- kumiko-changes
  feature: renderer-web
  type: improvement
  title: StatusBadge accent tone, ModeSwitch counts, radio cards, SideBySideTable, InfinityList selection
  detail: |
    `StatusBadge` gets an `accent` tone (primary tint with dot). `ModeSwitch` options take `count`, shown as a muted tabular counter. A select input takes `radioVariant: "card"` and each option a `description` for card-style radio choices. `SideBySideTable` renders a semantic table (th scope, ReactNode cells) for comparisons. `InfinityList` takes `selectedId` and `onSelectionChange({ index, total, prevId, nextId })`. `ProgressBar` takes `ariaLabel` and `size: "thin"`. `Button` has a `ghost` variant, DataTable rows take `DataTableRowAction.rowClick`, columns take `hideOnNarrow`. Tables and wizard steps use the new flush layout, tabs show counters.
  -->

  <!-- kumiko-changes
  feature: renderer-web
  type: improvement
  title: Shell: user menu holds tenant, language and theme controls
  detail: |
    The sidebar user block sits in the sidebar footer and its menu contains the tenant, language and theme controls (`LanguageMenuItems` and `ThemeMenuItem` are exported). Sidebar items are 32px high on desktop, at least 44px below md.
  -->

  <!-- kumiko-changes
  feature: renderer-web
  type: fix
  title: Floating user block no longer overlaps the toolbar
  detail: |
    The "Admin" block hovered at the top left over the content below the header and covered the search field. The user block is part of the sidebar footer now.
  -->

  <!-- kumiko-changes
  feature: types
  type: improvement
  title: Screen schema gains fillHeight, createLabel, searchPlaceholder, optionTones, statusTones, description, itemNoun, valueType, summary, hideOnNarrow
  detail: |
    `fillHeight` (default true) on entityList, projectionList, projectionDetail, entityEdit and actionForm. `createLabel` and `searchPlaceholder` (i18n keys) on lists. `optionTones` on select fields and `statusTones` on projectionDetail map values to ok, warn, bad or neutral (`SelectOptionTone`). `description` and `itemNoun` on relatedList sections. `valueType` on relatedList columns (numbers and money align right), `hideOnNarrow` on list columns. `summary: { title, subtitle }` on actionForm with `{name}` placeholders from the drawer prefill. New nav icon `chevron-left`.
  -->

  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: build-app-schema carries optionTones and collects the new screen i18n keys
  detail: |
    Select `optionTones` reach the client schema. `createLabel`, `searchPlaceholder`, `summary`, related list `description` and `itemNoun` are collected as i18n keys of the screen, so they are translated like other screen text.
  -->

  <!-- kumiko-changes
  feature: headless
  type: breaking
  title: Dates format with two-digit day and month
  detail: |
    `formatValue` for date values passes `day: "2-digit"` and `month: "2-digit"`, so German output is 01.10.2026 instead of 1.10.2026 in lists, details and related lists. List view models carry `hideOnNarrow` onto columns.
  migration: |
    Update tests and snapshots that expect single-digit day or month.
  -->

  <!-- kumiko-changes
  feature: locale-de
  type: improvement
  title: New pager, list, form, wizard and drawer strings
  detail: |
    Adds the keys for the pager, list counts, sort label, form changed marker, unsaved counter, "All fields are required.", the on-this-page nav, wizard "Save and close" and "Next: {title}" and the drawer discard dialog.
  -->

  <!-- kumiko-changes
  feature: locale-es
  type: improvement
  title: New pager, list, form, wizard and drawer strings
  detail: |
    Adds the keys for the pager, list counts, sort label, form changed marker, unsaved counter, "All fields are required.", the on-this-page nav, wizard "Save and close" and "Next: {title}" and the drawer discard dialog.
  -->

  <!-- kumiko-changes
  feature: server-runtime
  type: improvement
  title: Production build copies the renderer-web fonts
  detail: |
    `buildProdBundle` copies the IBM Plex woff2 files to `dist/assets/kumiko/fonts/`, where the compiled CSS expects them. The new export `@cosmicdrift/kumiko-server-runtime/renderer-web-fonts` holds the URL prefix, the file name allowlist and the resolver, and the woff2 MIME type is known to the static file server.
  -->

  <!-- kumiko-changes
  feature: auth-email-password
  type: improvement
  title: User menu and tenant menu items fit the new shell
  detail: |
    The web user menu and tenant menu items are adapted to the sidebar footer user block, which now hosts the tenant, language and theme controls.
  -->

  <!-- kumiko-changes
  feature: dev-server
  type: improvement
  title: Dev server serves the renderer-web fonts
  detail: |
    GET `/assets/kumiko/fonts/<file>.woff2` streams the packaged IBM Plex files with `font/woff2` and a one day cache header. Names outside the allowlist answer 404.
  -->

  <!-- kumiko-changes
  feature: renderer-web
  type: breaking
  title: Money field shows the currency symbol as a suffix inside the field, date field has its calendar button inside the input
  detail: |
    MoneyInput renders the value right-aligned with the currency symbol as a separate muted adornment (`<id>-currency`), placed before the number for locales that put it there. The input text no longer contains the symbol ("1.234,56", not "1.234,56 €"); parsing and the stored minor-unit value are unchanged. DateField and TimestampInput draw the calendar button as an icon inside the right edge of the input instead of a separate square button; the button keeps its aria-label and keyboard operation.
  migration: |
    Tests that read the money input value and expect the symbol must read the `<id>-currency` element or drop the symbol from the expected text. Selectors that find the calendar button by role and label keep working.
  -->

  <!-- kumiko-changes
  feature: renderer-web
  type: improvement
  title: Mobile list cards keep the status badge top right, pager page size select uses the shared chevron
  detail: |
    On narrow viewports the status badge sits in the title row (top aligned) and the meta line runs across the full card width up to the chevron. The page size select in the pager hides the native arrow and shows the same chevron icon as the other selects.
  -->

  <!-- kumiko-changes
  feature: renderer-web
  type: improvement
  title: Sidebar marks the list while an existing record is edited
  detail: |
    When the route carries an `entityId`, the nav entry of the screen's parent list is active instead of the edit screen's own nav entry (for example "Add vehicle"), the same rule the shell breadcrumb already applies.
  -->

  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: writeForm section Save button without icon, parity with entityEdit
  detail: |
    The Save button of a writeForm section no longer shows a check icon; it matches the entityEdit submit button. Tests that look for the icon inside the section Save button need updating.
  -->

  <!-- kumiko-changes
  feature: renderer-web
  type: improvement
  title: Money input keeps the currency symbol beside the value and survives an invalid locale
  detail: |
    The currency symbol is a flex sibling of the input inside one bordered wrapper, so multi-character symbols (CHF, R$, kr) never overlap the digits; without a symbol there is no extra padding. An invalid locale tag renders the plain number without a symbol instead of throwing. Native controls (date input, scrollbars, select) follow the theme through `color-scheme`.
  -->

- fa7b1ff: useQuery gains a refetchIntervalMs option for polling

  With `refetchIntervalMs` set, an enabled query re-runs on a timer. Background ticks keep `loading` false, are skipped while a fetch is still in flight, and stop on unmount or when enabled, the interval, type or payload change. Only timers are used, so it works on web and React Native.

  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: useQuery gains a refetchIntervalMs option for polling
  -->

### Patch Changes

- Updated dependencies [424f49a]
- Updated dependencies [eae8d2b]
- Updated dependencies [9cc1787]
- Updated dependencies [2a4350b]
- Updated dependencies [c3fbe54]
- Updated dependencies [10685ec]
- Updated dependencies [822928f]
  - @cosmicdrift/kumiko-framework@0.328.0
  - @cosmicdrift/kumiko-types@0.328.0
  - @cosmicdrift/kumiko-headless@0.328.0

## 0.327.0

### Minor Changes

- 7341d07: FloatingPanel widget and r.webSocketRoute

  renderer-web gains `FloatingPanel` (movable, resizable, non-modal panel with persisted geometry and a full-screen sheet on narrow viewports) and exports `useIsNarrowViewport`. Features can declare `r.webSocketRoute` under `/api/ws/` with session auth, an Origin check (allowlist, or same host without one), a per-route message cap, backpressure protection (4 MiB, the socket is closed beyond it) and a per-user connection cap (`maxConnectionsPerUser`, default 5, per server process; over it the upgrade gets 429). Handlers run one after another in arrival order per socket; on close `onClose` runs immediately (not queued behind a hung handler), queued messages never start, and `connection.signal` aborts. A 25 s heartbeat revalidates session, roles, tenant lifecycle and the token's own expiry (close 1008); a session store that keeps failing closes the socket with 1013 after three failed checks in a row. A server without upgrade wiring answers 501 `websocket_upgrade_not_wired` and logs the fix. `buildBunServeOptions` takes an optional `{ upgradeFetch, heartbeatIntervalMs? }` object as 4th argument and `runProdApp` handles expose `webSocketUpgradeFetch`; the dev server wires it. Upgrade rejections carry the same security headers as other responses. Additive, no migration.

  <!-- kumiko-changes
  feature: renderer-web
  type: improvement
  title: FloatingPanel widget and exported useIsNarrowViewport
  -->

  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: r.webSocketRoute for authenticated WebSocket routes under /api/ws/
  -->

### Patch Changes

- Updated dependencies [7341d07]
- Updated dependencies [268c3bd]
- Updated dependencies [532a197]
- Updated dependencies [eef5a2f]
- Updated dependencies [da6e569]
  - @cosmicdrift/kumiko-types@0.327.0
  - @cosmicdrift/kumiko-framework@0.327.0
  - @cosmicdrift/kumiko-headless@0.327.0

## 0.326.1

### Patch Changes

- @cosmicdrift/kumiko-framework@0.326.1
- @cosmicdrift/kumiko-types@0.326.1
- @cosmicdrift/kumiko-headless@0.326.1

## 0.326.0

### Patch Changes

- Updated dependencies [6af6be2]
  - @cosmicdrift/kumiko-framework@0.326.0
  - @cosmicdrift/kumiko-headless@0.326.0
  - @cosmicdrift/kumiko-types@0.326.0

## 0.325.2

### Patch Changes

- 45ce791: Keep the form error banner when a server validation issue has no rendered field to show it on.

  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: Server validation issues without a rendered field keep the error banner
  detail: |
    RenderEdit suppressed the banner as soon as the server returned any field issue, even one
    that no rendered field can display (`version`, `id`, a root-level refine, a condition-hidden
    field), so the save failed silently. The banner now stays whenever at least one issue has no
    visible field; tabs/wizard layouts still jump to the step holding the first matched field.
  -->

  - @cosmicdrift/kumiko-framework@0.325.2
  - @cosmicdrift/kumiko-types@0.325.2
  - @cosmicdrift/kumiko-headless@0.325.2

## 0.325.1

### Patch Changes

- f3482c4: Map server field errors of entity update forms back to their form fields, so they show inline and a tabs/wizard edit jumps to the step holding the erroring field.

  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: Server validation errors on entityEdit update forms reach their fields again
  detail: |
    The update form sends `{ id, version, changes }`, so server validation issues arrive as
    `changes.<field>`. The form controller stored them under that key, so no field showed the
    error, tabs/wizard layouts never jumped to the erroring tab (only the generic banner), and
    single-section forms failed silently. A new submit option `serverFieldPathPrefix` strips the
    nesting key; KumikoScreen's update form sets it to `changes.`. Paths without the prefix are unchanged.
  -->

- Updated dependencies [f3482c4]
  - @cosmicdrift/kumiko-headless@0.325.1
  - @cosmicdrift/kumiko-framework@0.325.1
  - @cosmicdrift/kumiko-types@0.325.1

## 0.325.0

### Patch Changes

- Updated dependencies [100732a]
  - @cosmicdrift/kumiko-framework@0.325.0
  - @cosmicdrift/kumiko-types@0.325.0
  - @cosmicdrift/kumiko-headless@0.325.0

## 0.324.0

### Patch Changes

- Updated dependencies [efa4114]
- Updated dependencies [3c0095d]
  - @cosmicdrift/kumiko-framework@0.324.0
  - @cosmicdrift/kumiko-types@0.324.0
  - @cosmicdrift/kumiko-headless@0.324.0

## 0.323.0

### Patch Changes

- Updated dependencies [d7bba26]
- Updated dependencies [72727cd]
- Updated dependencies [1343b18]
  - @cosmicdrift/kumiko-framework@0.323.0
  - @cosmicdrift/kumiko-types@0.323.0
  - @cosmicdrift/kumiko-headless@0.323.0

## 0.322.0

### Minor Changes

- 9e7bedc: i18n plural forms via Intl.PluralRules

  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: Translation values may now be CLDR plural-form objects, resolved per locale with Intl.PluralRules
  migration: |
    A translation entry's value type widens from `string` to
    `string | PluralForms`, so an existing `TranslationEntry` locale value can
    now also be an object with `one`/`few`/`many`/`other` (etc.) CLDR
    categories, where `other` is required:

    ```ts
    { de: { one: "{count} Status-Seite", other: "{count} Status-Seiten" } }
    ```

    `createI18n(...).t(key, locale, { count })` resolves the CLDR category for
    the given locale via a per-locale-cached `Intl.PluralRules` and interpolates
    `{count}`; it falls back to `other` when `count` is missing/non-finite, the
    locale tag is invalid, or `Intl.PluralRules` is unavailable (older Hermes).
    `mailT` and the renderer's `translateWithFallbacks` resolve plural values
    the same way, through the shared `resolveTranslationValue` helper.

    Existing string-only translations keep working unchanged. Code that reads
    values back out of a bundle (`TranslationBundle`, `TranslationsByLocale`,
    `TranslationEntry`) and annotates them as `string` no longer typechecks:
    annotate as `TranslationValue` (from `@cosmicdrift/kumiko-framework/ui-types`)
    or flatten with `translationValueOtherText(value)`.
  -->

### Patch Changes

- Updated dependencies [d0c631a]
- Updated dependencies [9e7bedc]
  - @cosmicdrift/kumiko-framework@0.322.0
  - @cosmicdrift/kumiko-types@0.322.0
  - @cosmicdrift/kumiko-headless@0.322.0

## 0.321.0

### Patch Changes

- Updated dependencies [959b3fb]
- Updated dependencies [fa27809]
- Updated dependencies [fa27809]
- Updated dependencies [8246f13]
- Updated dependencies [b74db24]
- Updated dependencies [5616ad9]
- Updated dependencies [fa27809]
  - @cosmicdrift/kumiko-framework@0.321.0
  - @cosmicdrift/kumiko-types@0.321.0
  - @cosmicdrift/kumiko-headless@0.321.0

## 0.320.0

### Minor Changes

- c61cc7a: ToolbarAction's navigate variant gets `tab`, merged into the navigate search params and checked by the boot validator against the target projectionDetail's sections, same as RowActionNavigate.tab and MetricNavigate.tab (fw#3260)

  <!-- kumiko-changes
  feature: types
  type: improvement
  title: ToolbarAction's navigate variant gets `tab`
  detail: |
    The navigate-kind ToolbarAction (entityList, projectionList and
    relatedList-section toolbars) accepts `tab?: string`, the section id of the
    tab to activate on the target projectionDetail (layout.mode "tabs"),
    analogous to RowActionNavigate.tab and MetricNavigate.tab.
  -->

  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: Toolbar navigate actions merge `tab` into the search params
  detail: |
    buildNavigateToolbarAction (shared by entityList, projectionList and
    relatedList-section toolbars) sets `tab` in the same params object as any
    declared `params`/prefill, so it lands in the single navigateWithReturnTo
    call next to returnTo.
  -->

  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: Boot validator checks the target tab of toolbar navigate actions
  detail: |
    A ToolbarAction with kind "navigate" and `tab` fails boot when its target
    is not a projectionDetail with layout.mode "tabs" or has no section with
    that id. The check covers entityList, projectionList and relatedList
    section toolbars.
  -->

### Patch Changes

- c61cc7a: `navigateWithReturnTo` accepts entity ObjectTargets, so row navigate actions, legacy rowClick and the default detailFor row click now carry `returnTo` the same way screen targets already do (fw#3260)

  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: navigateWithReturnTo carries returnTo for entity ObjectTargets
  detail: |
    navigateWithReturnTo now accepts a NavTarget (ScreenTarget or ObjectTarget),
    not just ScreenTarget. For an entity target it compares the resolved href
    against the host's to detect a self-navigate (no returnTo) and otherwise
    sets returnTo to the host snapshot, same as the existing screen-target
    path. runProjectionRowNavigate, buildNavigateRecordAction, EntityListBody's
    row navigate and related-list-section's legacy rowClick now go through
    this for entity actions.
  -->

  <!-- kumiko-changes
  feature: renderer-web
  type: improvement
  title: The default detailFor row click carries returnTo
  detail: |
    create-app's default row click to a declared detailFor screen now calls
    navigateWithReturnTo with the current host, so navigating to an entity's
    detail screen from a list carries returnTo like every other navigate
    action already does.
  -->

- fe36eeb: AppSchema now leaves the server only via an authenticated GET /api/schema

  <!-- kumiko-changes
  feature: server-runtime
  type: breaking
  title: Static fallback no longer injects __KUMIKO_SCHEMA__ into HTML
  migration: |
    `HostDispatchResult.injectSchema` is deprecated and ignored — HTML never
    carries the schema anymore, in prod or dev. `createKumikoApp` now fetches
    the schema itself from the authenticated `GET /api/schema` after its
    clientFeature gates (e.g. an auth gate) let rendering through, so a
    signed-in admin app keeps working without changes. Anything that read
    `window.__KUMIKO_SCHEMA__` directly (custom clients, e2e fixtures) must
    switch to fetching `/api/schema` instead. An anonymously reachable page
    that used to render schema-based screens needs `createPublicSurface`,
    which never carries a schema. The `@cosmicdrift/kumiko-server-runtime/inject-schema`
    subpath export is removed.
  -->

  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: New GET /api/schema route
  detail: |
    Behind the existing `/api/*` auth guard. A signed-in, non-anonymous user
    gets the built `AppSchema` as JSON with `Cache-Control: private, no-cache`
    and a strong `ETag`; a matching `If-None-Match` gets a bodyless 304 (still
    behind the same auth check, so an anonymous request with a stolen/guessed
    ETag still 401s instead of getting a 304). Anonymous or missing auth gets
    the same 401 `unauthenticated` response shape as every other non-public
    route.
  -->

  <!-- kumiko-changes
  feature: dev-server
  type: breaking
  title: Dev-server HTML no longer injects __KUMIKO_SCHEMA__ either
  migration: |
    Same semantics as the prod change: `DevHostDispatchResult.injectSchema`
    is deprecated and ignored. The dev-server's auto-mint mode still sets
    the `kumiko_auth`/`kumiko_csrf` cookies on the HTML response, so a
    client-side fetch to `/api/schema` is authenticated immediately without
    a real login round-trip.
  -->

  <!-- kumiko-changes
  feature: renderer-web
  type: improvement
  title: createKumikoApp loads the schema after the auth gate, with loading/error states
  detail: |
    When neither `options.schema` nor `window.__KUMIKO_SCHEMA__` is set,
    `createKumikoApp` now fetches the schema from `GET /api/schema` itself,
    only after its clientFeature gates let rendering through (so an
    unauthenticated visitor never triggers the request). While the fetch is
    in flight a minimal loading placeholder renders; a 401/403 shows a clear
    "sign in required" message with no auto-retry; any other failure shows a
    retry button. Losing schema access mid-session (a gate withdrawing
    children, e.g. on logout) resets the fetched schema so the next mount
    re-fetches instead of reusing a previous session's — important once
    schemas become role-dependent. An explicit `options.schema` never resets
    this way.
  -->

- 02cc7b3: GET /api/schema now returns a per-role projection instead of the full AppSchema to every authenticated user

  `buildAppSchema`'s output previously shipped every screen, nav, workspace and content-collection to any signed-in caller, regardless of role — a screen's own `access` rule only ever hid it in the UI, never removed it from the payload a curious client could still read. `projectAppSchemaForRoles` now strips every screen/nav/workspace/content-collection reference the caller's roles can't see (screens, nav entries, row/toolbar/related-list actions, entityEdit redirects, dashboard panels and metric navigation targets, tree actions, workspace nav membership) before the route serializes a response, closing empty parent nav sections and workspaces left with no surviving members along the way. Entities and translations are still shipped in full — the projection is a UI-visibility concern, not an entity-authorization concern; the dispatcher's `hasAccess` default-deny check is unchanged.

  The route now builds the full schema lazily once per process and caches the projected JSON/ETag per canonical (deduplicated, sorted) role set — tenant is deliberately not part of the cache key, since the projection only depends on roles.

  `isUiAccessGranted` is the new shared default-visible UI predicate in `@cosmicdrift/kumiko-types`, re-exported through `framework/ui-types`. The renderer's `screenAccessAllows` is now an alias of it, and headless nav resolution and renderer-web's workspace filter call it directly instead of carrying their own copies.

  A deep link to a screen the caller's roles no longer receive now shows the "screen not found" banner instead of the access-denied banner, because the screen is no longer part of that caller's schema.

  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: GET /api/schema now returns a per-role projection instead of the full AppSchema to every authenticated user
  -->

- Updated dependencies [0ab9874]
- Updated dependencies [c61cc7a]
- Updated dependencies [c61cc7a]
- Updated dependencies [c61cc7a]
- Updated dependencies [c61cc7a]
- Updated dependencies [c61cc7a]
- Updated dependencies [c61cc7a]
- Updated dependencies [3a99ac1]
- Updated dependencies [fe36eeb]
- Updated dependencies [02cc7b3]
- Updated dependencies [c498565]
- Updated dependencies [9907bc6]
- Updated dependencies [c61cc7a]
- Updated dependencies [c61cc7a]
  - @cosmicdrift/kumiko-framework@0.320.0
  - @cosmicdrift/kumiko-types@0.320.0
  - @cosmicdrift/kumiko-headless@0.320.0

## 0.319.0

### Patch Changes

- @cosmicdrift/kumiko-framework@0.319.0
- @cosmicdrift/kumiko-types@0.319.0
- @cosmicdrift/kumiko-headless@0.319.0

## 0.318.0

### Minor Changes

- 4fac08d: App theme as one input: `createThemePlugin` from `@cosmicdrift/kumiko-renderer-web/theme-plugin`, plus font, shadow and spacing tokens

  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: App theme as one Tailwind plugin instead of duplicated @theme and :root blocks
  detail: |
    An app declares its colors (a string, or `{ light, dark }`), base radius, fonts, card shadow and card padding once in `defineAppTheme({...})`, default-exports `createThemePlugin(theme)` from e.g. `src/theme.ts`, and adds `@plugin "./theme.ts";` after the renderer-web import in its styles.css. The plugin writes into the same base layer after the framework palette, so the app values win in light and dark mode without repeating them in `:root`/`.dark`; colors the framework does not know get utilities (`bg-brand-soft`). `fonts.sans` also sets the body font. The framework's `--card-padding/--card-radius/--card-shadow` defaults moved into `@layer base` (an app's unlayered `:root` still overrides them, an app `@theme` value still does not). CoreTokens gain `font`, `shadow.card` and `spacing.card`. Apps that already duplicate their palette in unlayered `:root`/`.dark` blocks must drop those blocks when switching to the plugin, since unlayered CSS beats it.
  -->

- 4fac08d: Formal or informal address per surface: FormalityProvider, `createPublicSurface({ formality })` and a `de-x-formal` bundle in locale-de

  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: Formal or informal address per surface
  detail: |
    `FormalityProvider` (and `createPublicSurface({ formality: "formal" })`) makes `t()` look up `<locale>-x-formal` across all plugin bundles before the plain locale, so public pages can say "Sie" while the app keeps "du". `formalLocaleTag(locale)` builds the tag. locale-de now ships `de-x-formal` overrides for its framework strings. Only bundle lookups are affected: an app resolver that already knows a key answers first, and an app that overrides a framework key in plain "de" needs a matching "de-x-formal" entry for formal surfaces.
  -->

- 4fac08d: Building blocks for public and wizard pages: clickable StepBar, success progress tone, StickyActionBar, CopyButton/ShareButton, PromoPanel, PhotoSlots and PublicShell

  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: Public-page building blocks (StepBar back navigation, sticky actions, copy/share, promo, photo slots, public shell)
  detail: |
    StepBar takes `onStepSelect` (completed steps become buttons, so a wizard can jump back) and `narrowLayout` ("label" or "steps"); wizard forms wire it to jump back without validating. ProgressBar gains `tone: "success"`. New optional primitives: StickyActionBar (bottom-pinned action row with safe-area padding and an optional back action), CopyButton (clipboard with a copied state), ShareButton (`target: "whatsapp"` opens wa.me, `target: "system"` opens the share sheet and renders nothing where the browser has none, so pair it with a CopyButton) plus `buildWhatsAppShareUrl`, and PromoPanel (offer surface on its own `--color-promo*` tokens instead of an info banner). New widgets: PhotoSlots (one tile per required shot with thumbnail, per-slot upload and error, optional camera capture; UploadZone forwards `capture` too) and PublicShell (`variant` "marketing", "focus" with a progress slot, or "card"). The new primitives are optional in CorePrimitives, so existing registries keep compiling.
  -->

### Patch Changes

- Updated dependencies [5d3b3e8]
- Updated dependencies [4fac08d]
  - @cosmicdrift/kumiko-framework@0.318.0
  - @cosmicdrift/kumiko-types@0.318.0
  - @cosmicdrift/kumiko-headless@0.318.0

## 0.317.0

### Patch Changes

- Updated dependencies [fd40653]
- Updated dependencies [b13c820]
- Updated dependencies [94ce380]
  - @cosmicdrift/kumiko-framework@0.317.0
  - @cosmicdrift/kumiko-headless@0.317.0
  - @cosmicdrift/kumiko-types@0.317.0

## 0.316.0

### Minor Changes

- aa32979: An app footer-slot action can now opt into the wizard's sticky primary group (fw#1918 follow-up)

  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: An app footer-slot action can opt into the wizard's sticky primary group
  detail: |
    fw#1918 pinned the primary action into a sticky footer on mobile by checking
    each form-action element's `type === "submit"` prop. An app's
    `screen.slots.footer` renders through EditSlotMount, which never carries
    `type="submit"` (its button is opaque app code), so that slot always landed
    in the non-sticky secondary group even on a wizard's last step — regressing
    apps like offlot-app whose wizard-final "Publish" action lives in the footer
    slot. `ScreenSlots.footerPrimary?: boolean` now marks that slot as the
    sticky-primary action; `FormFooter` in kumiko-renderer-web recognizes it via
    the shared `STICKY_PRIMARY_ACTION_PROP` marker exported from kumiko-renderer.
    Built-in submit buttons are unaffected.
  migration: |
    Additive — no action needed unless a footer-slot action must become the
    sticky primary action on mobile. Set `slots.footerPrimary: true` next to
    that screen's `slots.footer` registration to opt in.
  -->

### Patch Changes

- Updated dependencies [aa32979]
- Updated dependencies [aa32979]
  - @cosmicdrift/kumiko-types@0.316.0
  - @cosmicdrift/kumiko-framework@0.316.0
  - @cosmicdrift/kumiko-headless@0.316.0

## 0.315.0

### Patch Changes

- Updated dependencies [0f2643d]
  - @cosmicdrift/kumiko-framework@0.315.0
  - @cosmicdrift/kumiko-headless@0.315.0
  - @cosmicdrift/kumiko-types@0.315.0

## 0.314.0

### Patch Changes

- Updated dependencies [483666f]
- Updated dependencies [22d89ec]
- Updated dependencies [483666f]
- Updated dependencies [3434a94]
- Updated dependencies [3434a94]
  - @cosmicdrift/kumiko-framework@0.314.0
  - @cosmicdrift/kumiko-headless@0.314.0
  - @cosmicdrift/kumiko-types@0.314.0

## 0.313.0

### Patch Changes

- 8e5e170: Four mobile-viewport (390px) fixes: tab-strip overflow, sticky wizard footer, facet-reset i18n, segmented-select placeholder/borders

  <!-- kumiko-changes
  feature: renderer-web
  type: fix
  title: DefaultTabs shows an edge fade and keeps the active tab scrolled into view when the strip overflows on narrow viewports
  detail: |
    At 390px, a tab strip with more tabs than fit gave no visible hint that
    it scrolled, and the active tab could end up scrolled out of view with
    no way to tell. The scroller now renders a mask-image edge fade on
    whichever side is scrollable (updated on scroll/resize via a guarded
    ResizeObserver), and scrolls the active trigger into view via
    `scrollLeft` — not `scrollIntoView`, which would also scroll the page
    vertically — on mount and on every activeId change.
  -->

  <!-- kumiko-changes
  feature: renderer-web
  type: fix
  title: Wizard form footer on mobile now only pins the primary action, not Back/Cancel
  detail: |
    Below 640px, DefaultForm's stickyActions pinned the whole footer
    (Back, Next/Submit, and secondaryActions like Cancel) to the viewport
    bottom together. Only the actual submit-type action needs that
    treatment (fw#1918: stay reachable above a virtual keyboard) — Back and
    secondaryActions now render in normal document flow alongside each
    other, while the primary action keeps its own `max-sm:fixed` bar.
    Desktop (sm+) layout is unchanged.
  -->

  <!-- kumiko-changes
  feature: renderer-web
  type: fix
  title: DataTable's facet-reset button is now translatable ("Reset")
  detail: |
    The facet-filter Reset button rendered a hardcoded English "Reset"
    regardless of locale. It now resolves kumiko.list.filter.reset (falling
    back to "Reset"), with German ("Zurücksetzen") and Spanish
    ("Restablecer") translations added to locale-de/locale-es.
  -->

  <!-- kumiko-changes
  feature: renderer-web
  type: fix
  title: Select-as-SegmentedSelect excludes the placeholder option and fixes borders on wrapped segments
  detail: |
    A `""`-value placeholder option counted toward the ≤4-option segmented-
    control threshold and rendered as its own (permanently unchecked)
    segment — it's now filtered out of both the eligibility count and the
    rendered segments, consistently for the radio-group and dropdown
    fallback. Separately, the container's `divide-x` only drew vertical
    borders between siblings in source order, which misplaced borders once
    segments wrapped to a second row (a stray left border, no line between
    rows); each segment now carries its own collapsing top/left border
    instead, correct for any wrap arrangement.
  -->

- Updated dependencies [a14fd1f]
- Updated dependencies [42c5298]
- Updated dependencies [93d7b77]
- Updated dependencies [4dea3ec]
- Updated dependencies [b99240c]
- Updated dependencies [e7dc624]
  - @cosmicdrift/kumiko-framework@0.313.0
  - @cosmicdrift/kumiko-types@0.313.0
  - @cosmicdrift/kumiko-headless@0.313.0

## 0.312.0

### Patch Changes

- Updated dependencies [f662b79]
- Updated dependencies [f662b79]
- Updated dependencies [f662b79]
  - @cosmicdrift/kumiko-framework@0.312.0
  - @cosmicdrift/kumiko-headless@0.312.0
  - @cosmicdrift/kumiko-types@0.312.0

## 0.311.0

### Patch Changes

- @cosmicdrift/kumiko-framework@0.311.0
- @cosmicdrift/kumiko-types@0.311.0
- @cosmicdrift/kumiko-headless@0.311.0

## 0.310.0

### Minor Changes

- 4f36c3f: RowActionNavigate gets `tab`: navigate actions open the target projectionDetail on a given tab (fw#3254)

  <!-- kumiko-changes
  feature: types
  type: improvement
  title: RowActionNavigate.tab selects the tab on the target projectionDetail
  detail: |
    Navigate row actions, screen/section actions and relatedList emptyState
    actions accept `tab?: string`, the section id of the tab to activate on the
    target projectionDetail (layout.mode "tabs"), analogous to MetricNavigate.tab.
    Example: `{ kind: "navigate", id: "edit-channels", label: "...",
    screen: "vehicle-detail", entityId: "vehicleId", tab: "channels" }`.
  -->

  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: Navigate actions merge `tab` into the search params next to returnTo
  detail: |
    Row, record and section navigate actions set `tab` in the same
    setSearchParams call as their `params` and `returnTo`, so the back
    navigation survives. Metric navigate with screen/entity plus tab now also
    lands in that single call instead of a second setSearchParams after it.
  -->

  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: Boot validator checks the target tab of navigate actions
  detail: |
    A navigate action with `tab` fails boot when its target is not a
    projectionDetail with layout.mode "tabs" or has no section with that id.
    The check covers list rowActions, relatedList rowActions, screen actions,
    section actions and relatedList emptyState actions.
  -->

### Patch Changes

- Updated dependencies [4f36c3f]
  - @cosmicdrift/kumiko-types@0.310.0
  - @cosmicdrift/kumiko-framework@0.310.0
  - @cosmicdrift/kumiko-headless@0.310.0

## 0.309.0

### Patch Changes

- Updated dependencies [75925be]
- Updated dependencies [cb0adcf]
- Updated dependencies [11b6f67]
- Updated dependencies [ac9bdae]
- Updated dependencies [8f109b5]
- Updated dependencies [711de11]
  - @cosmicdrift/kumiko-framework@0.309.0
  - @cosmicdrift/kumiko-headless@0.309.0
  - @cosmicdrift/kumiko-types@0.309.0

## 0.308.0

### Minor Changes

- 6e5ed00: projectionDetail/entityEdit-tabs sections render through one Card frame, get section-level actions and a relatedList emptyState (fw#3234)

  Every section kind in a tabs-mode layout (fields, extension, relatedList, writeForm) now renders inside exactly one card — extension and writeForm sections previously fell back to a borderless divider there because Section always flattens when rendered inside RenderEdit's own <Form>, so their content (and, for writeForm, its submit button) had no card chrome. EditFieldsSection, EditExtensionSection, EditRelatedListSection and EditWriteFormSection all gain an optional `actions?: readonly RowAction[]`, rendered as buttons in that section's own title row (never a footer). EditRelatedListSection also gains an optional `emptyState?: { title, description?, action? }`, forwarded to the related list's DataTable when it has zero rows. RenderEdit gains a `buildSectionActions` prop the caller uses to resolve a section's RowAction[] against the record being viewed/edited — kumiko-screen.tsx wires this via a new shared `buildRecordActions` helper (row-actions.ts), replacing what used to be two separately maintained header-actions builders.

  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: projectionDetail/entityEdit-tabs sections render through one Card frame, get section-level actions and a relatedList emptyState (fw#3234)
  migration: |
    Additive: existing screens are unaffected. A projectionDetail/entityEdit-tabs screen with an extension or writeForm section previously relying on the flattened (no card) look in tabs mode now sees that section framed like every other section kind.
  -->

### Patch Changes

- 685ecc9: `import { z } from "zod"` pulled the whole zod namespace — including all 63 locales and the json-schema module — into every client bundle that imported it (359 KB in a publicstatus admin bundle). All framework packages now use `import * as z from "zod"`, which Bun.build can tree-shake (a probe bundle went from 264 KB to 67 KB). A new Biome rule (`noRestrictedImports` on `packages/*/src/**`) keeps `{ z }` from coming back.

  <!-- kumiko-changes
  feature: framework
  type: fix
  title: zod namespace import lets client bundles tree-shake unused locales
  -->

- Updated dependencies [49e07f5]
- Updated dependencies [ad701ed]
- Updated dependencies [6e5ed00]
- Updated dependencies [6e5ed00]
- Updated dependencies [3ae4b82]
- Updated dependencies [9816d20]
- Updated dependencies [6b8b0ed]
- Updated dependencies [6e5ed00]
- Updated dependencies [685ecc9]
  - @cosmicdrift/kumiko-framework@0.308.0
  - @cosmicdrift/kumiko-headless@0.308.0
  - @cosmicdrift/kumiko-types@0.308.0

## 0.307.0

### Patch Changes

- Updated dependencies [c5c5ddb]
- Updated dependencies [e682776]
- Updated dependencies [cc23d3d]
- Updated dependencies [4179f26]
- Updated dependencies [aae3f5d]
  - @cosmicdrift/kumiko-framework@0.307.0
  - @cosmicdrift/kumiko-headless@0.307.0
  - @cosmicdrift/kumiko-types@0.307.0

## 0.306.0

### Patch Changes

- 961c8c2: List search no longer drops a keystroke typed while the list is mounting: the search buffer syncs from the prop during render instead of in a mount-time effect that could reset it.

  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: List search no longer drops input typed while the list mounts
  -->

- d92ebf4: projectionDetail without a fields section no longer shows a no-op Save; extension tabs no longer repeat their title

  A projectionDetail layout of only extension/relatedList sections synthesized a fieldless entity and drew a Save that did nothing. Extensions that register with the form host still get their Save. In layout.mode tabs, extension sections now honour hideSectionTitles like relatedList and writeForm.

  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: projectionDetail without a fields section no longer shows a no-op Save; extension tabs no longer repeat their title
  -->

- Updated dependencies [fdf9377]
- Updated dependencies [499b9c2]
- Updated dependencies [4f96ced]
- Updated dependencies [2e332a3]
- Updated dependencies [5785f57]
- Updated dependencies [cb31fad]
- Updated dependencies [b43fe63]
- Updated dependencies [cbbbb19]
- Updated dependencies [946f7e7]
- Updated dependencies [c6013bd]
- Updated dependencies [659c575]
  - @cosmicdrift/kumiko-framework@0.306.0
  - @cosmicdrift/kumiko-headless@0.306.0
  - @cosmicdrift/kumiko-types@0.306.0

## 0.305.0

### Patch Changes

- Updated dependencies [90c5398]
- Updated dependencies [9de2cde]
- Updated dependencies [05b87d7]
- Updated dependencies [0ee6000]
- Updated dependencies [0567906]
- Updated dependencies [d98d172]
- Updated dependencies [d42d76a]
  - @cosmicdrift/kumiko-framework@0.305.0
  - @cosmicdrift/kumiko-types@0.305.0
  - @cosmicdrift/kumiko-headless@0.305.0

## 0.304.0

### Patch Changes

- @cosmicdrift/kumiko-framework@0.304.0
- @cosmicdrift/kumiko-types@0.304.0
- @cosmicdrift/kumiko-headless@0.304.0

## 0.303.0

### Patch Changes

- Updated dependencies [3d28528]
  - @cosmicdrift/kumiko-framework@0.303.0
  - @cosmicdrift/kumiko-headless@0.303.0
  - @cosmicdrift/kumiko-types@0.303.0

## 0.302.0

### Patch Changes

- Updated dependencies [deede20]
  - @cosmicdrift/kumiko-framework@0.302.0
  - @cosmicdrift/kumiko-headless@0.302.0
  - @cosmicdrift/kumiko-types@0.302.0

## 0.301.0

### Patch Changes

- Updated dependencies [bae6958]
  - @cosmicdrift/kumiko-framework@0.301.0
  - @cosmicdrift/kumiko-headless@0.301.0
  - @cosmicdrift/kumiko-types@0.301.0

## 0.300.0

### Patch Changes

- Updated dependencies [2414932]
  - @cosmicdrift/kumiko-framework@0.300.0
  - @cosmicdrift/kumiko-headless@0.300.0
  - @cosmicdrift/kumiko-types@0.300.0

## 0.299.0

### Patch Changes

- @cosmicdrift/kumiko-framework@0.299.0
- @cosmicdrift/kumiko-types@0.299.0
- @cosmicdrift/kumiko-headless@0.299.0

## 0.298.0

### Patch Changes

- Updated dependencies [4ae8163]
- Updated dependencies [6735981]
  - @cosmicdrift/kumiko-framework@0.298.0
  - @cosmicdrift/kumiko-headless@0.298.0
  - @cosmicdrift/kumiko-types@0.298.0

## 0.297.0

### Patch Changes

- Updated dependencies [f20a9d6]
  - @cosmicdrift/kumiko-types@0.297.0
  - @cosmicdrift/kumiko-framework@0.297.0
  - @cosmicdrift/kumiko-headless@0.297.0

## 0.296.0

### Minor Changes

- cb6e8a4: entityEdit accepts `layout.mode: "tabs"` (fw#3134)

  A long edit form no longer has to choose between one endless page
  (`mode: "single"`) and a forced walk through every step (`mode: "wizard"`).
  Tabs were rejected at boot because a required field on a hidden tab would block
  submit with nothing on screen to explain it.

  What resolves that is not scoping validation to the active tab — that would
  skip the field instead of showing it — but the opposite: every tab stays
  mounted, one submit validates across all of them, and a field error activates
  the tab holding it. Values from a tab the user never opened travel with that
  submit. The tab strip needs the same per-tab `id` and title projectionDetail
  already requires, now checked by a shared validator for both.

  `actionForm`, `configEdit` and `secretMint` still reject tabs: none of them has
  a jump-to-erroring-tab path, so the silent-block failure would remain.

  The tab is activated, not focused — focus would need a platform-specific call
  this layer does not have. The error renders inline on the now-visible field.

  Two side effects worth knowing before declaring a tabs layout: a section that
  omits `columns` defaults to 2 under tabs (the existing projectionDetail rule now
  also reaches entityEdit), and the section title is dropped from the panel
  because the tab label already carries it.

  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: entityEdit accepts layout.mode "tabs" (fw#3134)
  migration: |
    Nothing to change: `single` and `wizard` behave as before. A screen that
    switches to `mode: "tabs"` needs at least two sections, each with a title and
    a kebab-case `id` — the same shape projectionDetail already requires. Two
    defaults differ from `single` inside a tabs layout: a section that omits
    `columns` renders in 2 columns, and its title is dropped from the panel
    because the tab label carries it.
  -->

### Patch Changes

- 3c34575: User reference columns show display names for TenantAdmins, not only SystemAdmins (fw#3107)

  Every `user:user` reference (the audit-log actor, the sessions user column, their detail screens) resolved its label through the entity-convention query `user:query:user:list`. That handler is the SystemAdmin cross-tenant user roster, so a TenantAdmin got a 403 and every cell fell back to the raw UUID — in practice every tenant admin reading their own audit log.

  The roster stays SystemAdmin-only: its `tenants` column joins every membership of a user and would expose foreign tenant names. Instead the new `tenant:query:member-directory` (`access.admin`) returns just `{ id, label }` pairs — the display name, no email, no roles. An admin gets their own tenant's members; a SystemAdmin keeps the global reach the roster gave them, so operator actions in tenants they are no member of still resolve. The query is not exposed to agents. The new central `REFERENCE_LOOKUP_SOURCES` map in `@cosmicdrift/kumiko-framework/ui-types` routes `user:user` lookups there, the same way `SYSTEM_REFERENCE_LABELS` already applies per referenced entity. The list lookup, the read-only detail value, the reference combobox and embedded-list reference cells all consult it; a reference field's own `optionsQuery` still wins.

  <!-- kumiko-changes
  feature: tenant
  type: improvement
  title: User reference columns show display names for TenantAdmins (fw#3107)
  migration: No code change needed. Two behavior shifts to be aware of: for a non-SystemAdmin, a `user:user` reference picker in an edit form now offers the active tenant's members (it used to fail with a 403 and stay empty) — set `optionsQuery` on the reference field if a screen needs a different source. And a `user:user` label now only resolves when the `tenant` feature is mounted. In an app that mounts `sessions` without `tenant`, a SystemAdmin — who used to see names there — now sees the raw id, the same fallback a TenantAdmin got before; mount `createTenantFeature()` to get names back.
  -->

- Updated dependencies [cb6e8a4]
- Updated dependencies [bfa7536]
- Updated dependencies [42b0562]
- Updated dependencies [f042685]
- Updated dependencies [d8cdd8a]
- Updated dependencies [3c34575]
  - @cosmicdrift/kumiko-framework@0.296.0
  - @cosmicdrift/kumiko-headless@0.296.0
  - @cosmicdrift/kumiko-types@0.296.0

## 0.295.0

### Patch Changes

- @cosmicdrift/kumiko-framework@0.295.0
- @cosmicdrift/kumiko-types@0.295.0
- @cosmicdrift/kumiko-headless@0.295.0

## 0.294.1

### Patch Changes

- Updated dependencies [7f6fbc6]
  - @cosmicdrift/kumiko-framework@0.294.1
  - @cosmicdrift/kumiko-headless@0.294.1
  - @cosmicdrift/kumiko-types@0.294.1

## 0.294.0

### Patch Changes

- Updated dependencies [ea10c90]
  - @cosmicdrift/kumiko-framework@0.294.0
  - @cosmicdrift/kumiko-headless@0.294.0
  - @cosmicdrift/kumiko-types@0.294.0

## 0.293.0

### Patch Changes

- Updated dependencies [7fb8a62]
  - @cosmicdrift/kumiko-framework@0.293.0
  - @cosmicdrift/kumiko-headless@0.293.0
  - @cosmicdrift/kumiko-types@0.293.0

## 0.292.0

### Minor Changes

- 6d53c10: A projectionList can declare a time-range filter

  A list bound to a query that already accepts time bounds had no way to expose them: `ListFacetSpec` knew `select`, `boolean` and `reference`, so every list with a timestamp — which, through `createdAt`, is practically every list — could be searched but not narrowed to "the week the incident happened". The audit log shipped a `description` promising date filters that no control backed.

  `{ type: "dateRange", field, label, params: { from, to } }` closes that. The renderer maps it to two native `<input type="date">` next to the facet dropdowns (no date dependency; the browser supplies the calendar, the locale and the keyboard handling) and sends the picked bounds as the two query params the facet names — explicit rather than a `from`/`to` convention, since a query is free to call them anything, and checked against the handler's Zod schema at boot. Filtering stays server-side; either bound alone is a valid open interval; changing the range resets the page like every other facet; an inverted range is clamped in the UI instead of reaching the handler's `from <= to` refine.

  A calendar date covers a whole day in the viewer's time zone: "to the 14th" includes everything through the last instant of the 14th, computed across DST boundaries rather than by adding 24 hours. `audit:screen:audit-log` now declares the facet on `createdAt`, so its description holds.

  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: A projectionList can declare a time-range filter
  -->

### Patch Changes

- 787c572: Audit log shows actor display names instead of raw UUIDs (fw#3103)

  The `Actor` column of `audit:screen:audit-log` and the `createdBy` field of its detail screen rendered the raw `createdBy` UUID. The framework primitive for this already existed — `ListColumnSpec.refEntity` / `refLabelField`, used by `sessions` and `delivery` — the audit feature just did not declare it. Both now carry `refEntity: "user:user"`, `refLabelField: "displayName"`, which also makes the `createdBy → user:user` relation machine-readable in the app schema instead of implicit.

  `audit:query:list` and `audit:query:details` are unchanged and still return the plain id.

  A system write (`SYSTEM_USER_ID`, the null UUID) has no `read_users` row, so the bulk reference lookup can never resolve it. `SYSTEM_REFERENCE_LABELS` gained a `user:user` entry with the new `kumiko.reference.system-user` key, so every screen referencing `user:user` — not just the audit log — renders "System" for it. An actor that resolves to no row at all (deleted user) keeps the existing generic fallback: the raw id, no throw.

  `SYSTEM_USER_ID` moved from `framework/engine/system-user` to `kumiko-types/identifiers`, next to `SYSTEM_TENANT_ID`, so the client-side reference-label map can read it without importing a runtime module. `engine/system-user` re-exports it — every existing import keeps working.

  <!-- kumiko-changes
  feature: audit
  type: improvement
  title: Audit log shows actor display names instead of raw UUIDs (fw#3103)
  migration: The audit feature now declares `r.requires("tenant", "user")`. An app that mounts `createAuditFeature()` without the `user` feature fails at boot with `Feature "audit" requires feature "user" which is not registered` — mount `createUserFeature()`. Apps using `securityBaselineFeatures()` already had to mount it.
  -->

- b0e4cd4: A projectionDetail metric is only clickable when its navigate target is reachable

  `MetricNavigate` declares no access rule of its own, so a metric could jump to a screen the current user is not allowed to open — the destination rendered its access-denied banner, or the target's query rejected the request server-side, after the user had already clicked. The metric now derives its gate from the destination: `navigate.screen` is resolved by short id, `navigate.entity` through the screen declaring `detailFor`, and the screen's own `access` decides whether the metric renders clickable at all. No second copy of the rule on the metric, so it cannot drift from the screen's. A `navigate` with only `tab` set stays on the record and is unaffected.

  Two consequences worth knowing. A navigate target that resolves to no registered screen is treated as denied — the boot-validator does not check metric navigate targets, so a typo'd target used to render a clickable metric that went nowhere and now renders a plain one. And the gate needs the app-wide screen registry `createKumikoApp` provides; a `KumikoScreen` rendered outside it sees no registry and every metric stays clickable, exactly as before.

  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: A projectionDetail metric is only clickable when its navigate target is reachable
  -->

- Updated dependencies [787c572]
- Updated dependencies [fbe8ffa]
- Updated dependencies [7b5ac24]
- Updated dependencies [6d53c10]
  - @cosmicdrift/kumiko-framework@0.292.0
  - @cosmicdrift/kumiko-types@0.292.0
  - @cosmicdrift/kumiko-headless@0.292.0

## 0.291.0

### Minor Changes

- 0fd6bb5: A `money` field on an entity-less form screen must declare its currency source (fw#2839)

  `actionForm` and `secretMint` have no entity, so their money fields never received `entity.defaultCurrency`: an untouched one seeded a bare `0` that the handler's zod schema then rejected on submit. fw#2763 closed the prefill half of this; the default half stayed open. `MoneyCurrencySource` gains `{ kind: "literal", code }` next to the existing `{ kind: "tenant" }`, and the field maps of `actionForm`, `secretMint` and its `confirm` step are narrowed so a money field there requires `currency` — enforced by the compiler at bump time and by the boot validator for untyped callers. A literal code is checked against the app's `currencies` list, the same rule `entity.defaultCurrency` already follows. Entity fields, embedded-list money cells and `configEdit`'s plain-number contract are unchanged.

  <!-- kumiko-changes
  feature: framework
  type: breaking
  title: money fields on actionForm/secretMint screens declare their currency source (fw#2839)
  migration: |
    Only affects entity-less form screens — `actionForm`, `secretMint` and a
    secretMint's `confirm` step — that hold a `money` field. Entity money fields
    are unchanged (`entity.defaultCurrency` is already boot-enforced for them),
    as are embedded-list money cells (currency at the head, fw#2764) and
    `configEdit`, which keeps its plain-number contract.
    Add a `currency` to each money field in such a screen's `fields` map:
    `currency: { kind: "literal", code: "EUR" }` for one fixed currency, or
    `currency: { kind: "tenant" }` for the tenant's own currency.
    A `literal` code must be in the app's `currencies` list (`createApp({ currencies })`,
    which already includes the defaults). A `tenant`-declared field resolves through
    the tenant-settings bundle and holds the form until the value has landed, so that
    bundle has to be mounted. Missing declarations fail at compile time; an untyped
    caller fails at boot with the screen and field name in the message.
  -->

- 229298b: Reference fields can source their picker from a query handler

  `labelField` names one column of the referenced entity, so an entity whose identity is composed from joined rows — a lease identified by its tenant and unit, not by any column on the lease row — has no right answer, only a least-wrong one, and its picker lists raw dates or UUIDs. `ReferenceFieldDef.optionsQuery` (also on a reference sub-field of an embedded field) names a query handler that returns `{ rows: { id, label }[] }` and receives `{ limit, search? }` like the default list handler, so the app composes the label itself. The picker, the read-only display of a reference value and an embedded-list reference cell all read it; the QN is pinned at boot against the registered handlers, the same treatment `DashboardFilterDefinition.optionsQuery` gets.

  It is additive, not a replacement: `labelField` keeps serving the paths a query handler cannot back, since list cells, `searchable` and `sortable` all resolve to an SQL column on the referenced table. A field without `optionsQuery` behaves exactly as before.

  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: Reference fields can source their picker from a query handler
  -->

- 4c06abc: returnTo restores the host screen's search params and nests return chains

  A `returnTo` value may now carry the host's search params as a nested query (`token-detail/abc?tab=keys&orders.sort=name`), so jumping back lands on the tab, filter and sort the user left — `use-list-url-state` keys and `layout.mode: "tabs"` included, with no per-key allowlist to keep in sync. The host's own `returnTo` travels inside that snapshot, so a chain (list → edit → action form → back → save) unwinds one level per jump instead of losing its tail. Two syntactic caps bound the URL: at most three screen levels per value, and a snapshot over 512 characters is dropped whole. Both degrade to the previous bare value rather than failing, and a value without a snapshot is byte-identical to before, so existing links keep working. Target validation is unchanged: `resolveReturnTarget` sees only the path part and still rejects anything that is not an accessible in-app screen.

  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: returnTo restores the host screen's search params and nests return chains
  -->

### Patch Changes

- Updated dependencies [0fa2da2]
- Updated dependencies [ef54b65]
- Updated dependencies [d47adef]
- Updated dependencies [ca8d3e3]
- Updated dependencies [53e20f4]
- Updated dependencies [67a4227]
- Updated dependencies [0621367]
- Updated dependencies [0fd6bb5]
- Updated dependencies [229298b]
- Updated dependencies [32a1ce3]
  - @cosmicdrift/kumiko-framework@0.291.0
  - @cosmicdrift/kumiko-types@0.291.0
  - @cosmicdrift/kumiko-headless@0.291.0

## 0.290.0

### Patch Changes

- 9da6b5f: Layout field readers see groups[].fields

  layoutEditFields flattens section.groups, so required fields inside a groups-only section are presence-validated by buildFormSchema and survive the renderableFields gate for search-param prefills.

  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: Layout field readers see groups[].fields
  -->

- Updated dependencies [878d8b2]
- Updated dependencies [9da6b5f]
- Updated dependencies [fe23245]
- Updated dependencies [878d8b2]
  - @cosmicdrift/kumiko-framework@0.290.0
  - @cosmicdrift/kumiko-types@0.290.0
  - @cosmicdrift/kumiko-headless@0.290.0

## 0.289.0

### Patch Changes

- Updated dependencies [78f9c42]
- Updated dependencies [efac5bb]
- Updated dependencies [20853fa]
- Updated dependencies [1e5a8e0]
- Updated dependencies [f01015e]
- Updated dependencies [a84d3cb]
- Updated dependencies [dea8ea0]
- Updated dependencies [2e868a7]
- Updated dependencies [253ade3]
- Updated dependencies [a200a5c]
- Updated dependencies [f01015e]
  - @cosmicdrift/kumiko-framework@0.289.0
  - @cosmicdrift/kumiko-headless@0.289.0
  - @cosmicdrift/kumiko-types@0.289.0

## 0.288.0

### Patch Changes

- @cosmicdrift/kumiko-framework@0.288.0
- @cosmicdrift/kumiko-types@0.288.0
- @cosmicdrift/kumiko-headless@0.288.0

## 0.287.0

### Patch Changes

- Updated dependencies [3489874]
- Updated dependencies [76f2631]
  - @cosmicdrift/kumiko-framework@0.287.0
  - @cosmicdrift/kumiko-headless@0.287.0
  - @cosmicdrift/kumiko-types@0.287.0

## 0.286.0

### Patch Changes

- Updated dependencies [1f7ab5d]
  - @cosmicdrift/kumiko-framework@0.286.0
  - @cosmicdrift/kumiko-headless@0.286.0
  - @cosmicdrift/kumiko-types@0.286.0

## 0.285.2

### Patch Changes

- Updated dependencies [9c28242]
  - @cosmicdrift/kumiko-framework@0.285.2
  - @cosmicdrift/kumiko-headless@0.285.2
  - @cosmicdrift/kumiko-types@0.285.2

## 0.285.1

### Patch Changes

- @cosmicdrift/kumiko-framework@0.285.1
- @cosmicdrift/kumiko-types@0.285.1
- @cosmicdrift/kumiko-headless@0.285.1

## 0.285.0

### Patch Changes

- Updated dependencies [8ee38b3]
  - @cosmicdrift/kumiko-framework@0.285.0
  - @cosmicdrift/kumiko-headless@0.285.0
  - @cosmicdrift/kumiko-types@0.285.0

## 0.284.0

### Patch Changes

- @cosmicdrift/kumiko-framework@0.284.0
- @cosmicdrift/kumiko-headless@0.284.0
- @cosmicdrift/kumiko-types@0.284.0

## 0.283.0

### Patch Changes

- a628640: Fix `projectionDetail` detail screens silently dropping fields declared through a section's `groups` instead of `fields`.

  `synthesizeProjectionDetailEntity`/`synthesizeProjectionDetailScreen` only ever read `section.fields`, never `section.groups` — a detail screen whose section splits its fields into titled groups lost every one of those fields (the entity never learned their names, and any group field's own `readOnly: false` passed through unforced). Both helpers now read `fields` and `groups` together.

  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: Fix projectionDetail detail screens dropping fields declared through groups
  detail: synthesizeProjectionDetailEntity/synthesizeProjectionDetailScreen only read section.fields, so a section that put its fields in groups instead lost them entirely, and any group field's own readOnly:false passed through unforced. Both helpers now read fields and groups together, and force readOnly:true on both.
  -->

- Updated dependencies [45f7641]
  - @cosmicdrift/kumiko-framework@0.283.0
  - @cosmicdrift/kumiko-types@0.283.0
  - @cosmicdrift/kumiko-headless@0.283.0

## 0.282.0

### Patch Changes

- @cosmicdrift/kumiko-framework@0.282.0
- @cosmicdrift/kumiko-types@0.282.0
- @cosmicdrift/kumiko-headless@0.282.0

## 0.281.0

### Patch Changes

- Updated dependencies [8de23a7]
- Updated dependencies [7ae9256]
- Updated dependencies [7bf2e5e]
- Updated dependencies [f1dc700]
  - @cosmicdrift/kumiko-framework@0.281.0
  - @cosmicdrift/kumiko-headless@0.281.0
  - @cosmicdrift/kumiko-types@0.281.0

## 0.280.0

### Patch Changes

- Updated dependencies [fae19a6]
  - @cosmicdrift/kumiko-framework@0.280.0
  - @cosmicdrift/kumiko-headless@0.280.0
  - @cosmicdrift/kumiko-types@0.280.0

## 0.279.0

### Patch Changes

- Updated dependencies [e55f357]
  - @cosmicdrift/kumiko-framework@0.279.0
  - @cosmicdrift/kumiko-headless@0.279.0
  - @cosmicdrift/kumiko-types@0.279.0

## 0.278.0

### Patch Changes

- Updated dependencies [3e1eb25]
- Updated dependencies [17dcac1]
  - @cosmicdrift/kumiko-framework@0.278.0
  - @cosmicdrift/kumiko-types@0.278.0
  - @cosmicdrift/kumiko-headless@0.278.0

## 0.277.0

### Patch Changes

- 11e6de2: Prevent tabs-mode forms from rendering the screen description as a duplicate subtitle.
- Updated dependencies [411e80b]
  - @cosmicdrift/kumiko-framework@0.277.0
  - @cosmicdrift/kumiko-headless@0.277.0
  - @cosmicdrift/kumiko-types@0.277.0

## 0.276.0

### Minor Changes

- a5347bc: entityEdit and actionForm screens accept `slots.titleAction`: an extension component rendered on the right of the form title, in the same row — for status chips or allowance badges that belong to the screen. `FormProps.titleAction` carries it to the primitives; the web form renders it in `<testId>-title-action`.

### Patch Changes

- Updated dependencies [a5347bc]
- Updated dependencies [e2312ee]
  - @cosmicdrift/kumiko-types@0.276.0
  - @cosmicdrift/kumiko-framework@0.276.0
  - @cosmicdrift/kumiko-headless@0.276.0

## 0.275.0

### Patch Changes

- Updated dependencies [2cb61dd]
- Updated dependencies [9d9a462]
  - @cosmicdrift/kumiko-framework@0.275.0
  - @cosmicdrift/kumiko-headless@0.275.0

## 0.274.0

### Patch Changes

- Updated dependencies [47070b6]
- Updated dependencies [282072a]
  - @cosmicdrift/kumiko-framework@0.274.0
  - @cosmicdrift/kumiko-headless@0.274.0

## 0.273.0

### Patch Changes

- Updated dependencies [e9d3944]
- Updated dependencies [01c9133]
  - @cosmicdrift/kumiko-framework@0.273.0
  - @cosmicdrift/kumiko-headless@0.273.0

## 0.272.0

### Minor Changes

- 019d115: Follow-up screens return to the screen the user came from. List toolbar and row `kind: "navigate"` actions, the default "+ New" and edit actions, and detail/edit header navigate actions now add a `returnTo` search param naming the outermost screen (for a screen embedded in a dashboard panel: the dashboard). secretMint, actionForm and entityEdit use it instead of their declared `redirect`/`cancelTarget`/list fallback on submit, cancel and delete. A redirect to a record screen (entityEdit/projectionDetail) keeps precedence. Direct calls without the param behave as before. The param is only honored when it names a registered, accessible short screen id (optional entityId only for entityEdit/projectionDetail targets); anything else falls back to the declared target.

### Patch Changes

- Updated dependencies [147fb82]
- Updated dependencies [6c55fa2]
- Updated dependencies [94812d3]
- Updated dependencies [7bf4309]
  - @cosmicdrift/kumiko-framework@0.272.0
  - @cosmicdrift/kumiko-headless@0.272.0

## 0.271.0

### Minor Changes

- 94b9d44: Record screens (`projectionDetail` in tabs mode) get a more consistent "Akte" layout. The head card's status badge now sits vertically centered next to the title (`Grid columns="auto"` gains `items-center`), and header actions render inside the head Card's own `headerActions` slot alongside the title/subtitle slots instead of trailing after the metrics band — the head card is built through `DefaultCard`'s existing slot API rather than raw children, with no new primitive. The screen's `description` no longer doubles as a subtitle in tabs mode (the head card already carries title/subtitle/status); it still renders as the form subtitle outside tabs mode, unchanged.

  A `relatedList` section in tabs mode now keeps the same table frame, search box, and facet toolbar a plain list screen has, instead of dropping its card chrome (`chromeless` is no longer set there); only `scrollBody` stays, so a long tab still scrolls inside the panel. `EditRelatedListSection.toolbarActions` is now typed `readonly RelatedListToolbarAction[]` — a relatedList-only extension of `ToolbarAction` (a plain `ToolbarAction` is still a valid entry) that adds `visible?: FieldCondition` on every variant and `params?: RowFieldExtractor` on the `navigate` variant, both evaluated against the enclosing `projectionDetail`'s own record — the "Akte" — instead of a row, the same way header actions (`screen.actions`) already evaluate `visible`/`params` against it. A shared `buildProjectionToolbarActions` in `@cosmicdrift/kumiko-renderer` backs `entityList`/`projectionList`/`relatedList` alike, replacing three near-duplicate implementations; its new optional `record` option carries the parent record through to `visible`/`params` resolution and is only ever passed by `RelatedListSection`. A drawer-kind toolbar action without `onOpenDrawer` wired drops with the same dev warning `rowActions` already give. A navigate-kind toolbar action's declared `params` replaces the section's implicit `{ [parentParam]: parentId }` prefill (e.g. `{ map: { leaseId: "id" } }` to prefill a differently-named form field); without `params` the implicit prefill is unchanged. The boot validator checks `visible.field` and `params`' pick/map source fields against the projectionDetail's query `outputSchema` (`validateActionFieldRefs`, reused from the existing rowAction/toolbarAction check) — additive like the rest of `query-output-columns.ts`: a query with no introspectable `outputSchema` skips the check rather than throwing.

  A list facet can now be `type: "reference"` — its options load at render time from another entity's own list query (label field configurable, value = row id), the same target convention (`entity`/`feature:entity`) as `ListColumnSpec.refEntity`. It works for `entityList` (derived from a `reference` field marked `filterable: true`), `projectionList`, and `relatedList` facets alike, sharing one `ResolvedFacetSpec`/`resolveProjectionFacetSpecs`/`resolveEntityFacetSpecs` pipeline and a new `ReferenceFacetBridges` component (mirrors the existing reference-column lookup bridge). The boot validator checks the referenced entity exists, and — unlike `select`/`boolean` facets — no longer requires a declared column of the same name: a reference facet legitimately filters by an id field (e.g. `propertyId`) while a different column displays the human-readable value (e.g. `propertyLabel`), so the same-name-column check would reject working screens. Its mandatory `entity` (checked above) is this facet type's own field inventory, filling the role the column-name check plays for the other two. `select`/`boolean` facets are unaffected — they still require a matching column.

  `EditRelatedListSection` gains `parentFilter?: { field: string }`, an alternative to `parentParam` that sends the parent record's id as a server-side `filter: { field, op: "eq", value: parentId }` clause instead of a bespoke top-level payload key. This lets a tab section reuse the generic `<entity>:list` query directly — search (including the search index and reference-label search), facets, and their DB-side execution stay identical to a plain list screen, with no bespoke child-rows handler needed. `parentFilter` and `parentParam` are mutually exclusive (the boot validator rejects both); the boot validator also checks `parentFilter.field` against the entity behind `query` when that query is one of the entity-convention factories (`defineEntityListHandler` et al.), and that the query's Zod schema accepts `filter` — same additive, capability-based policy as the existing `filter`/`facets` checks. Toolbar-action prefill (the "+ Add" button's create-form defaults) uses `parentFilter.field` instead of `parentParam`/`id` when `parentFilter` is set, same as the rest of the payload. User-selected facets keep writing only to `filters`, so a parent filter can never be cleared by a facet interaction.

  A `fields`-kind section inside a `projectionDetail`'s tabs layout now renders as its own titled card (2 columns by default) instead of a bare, title-less grid — the tab strip's own short label and the card's title are different strings, so they don't visually duplicate. `EditFieldsSection` gains an optional `groups?: readonly { title, fields, columns? }[]` (mutually exclusive with `fields`, which becomes `[]` when using groups) — each group renders as its own card (2 columns by default); the boot validator checks every field named in a group exists and rejects declaring both `fields` and `groups` non-empty, or neither.

  The bundled `notesHistory` client's `NotesSection` is now two cards — "New note" (the textarea, a subtle "Ctrl+Enter saves" hint, and the submit button) and "History" (entries separated by dividers instead of individual bordered boxes) — built from primitives only. New i18n keys `notesHistory.section.newNoteTitle`, `notesHistory.section.historyTitle`, `notesHistory.section.shortcutHint`.

  **Breaking for apps composing their own feature sets:** the boot validator now requires every screen to be reachable from the app's nav tree — via its own `nav`, a standalone `r.nav()` elsewhere (same convention a consuming app already uses to place a bundled settings-area screen), or a resolvable parent list (`listScreenId`, or a rowAction/toolbarAction/drawer navigate target from an `entityList`/`projectionList`, or — for `entityEdit` — a same-entity `entityList`) — unless the screen declares `dormant: true`. `dormant` (previously `custom`-only) is now available on every screen type; the resolution and the shared `resolveNavParentScreen` helper are the same ones the renderer's breadcrumb/`NavTree` already use, moved into `@cosmicdrift/kumiko-framework/engine/screen-helpers.ts` and re-exported through `ui-types` instead of being duplicated. The check is skipped entirely when a composed feature set registers no nav entries anywhere (a feature/recipe/test fixture booted without an app shell has no nav tree to be orphaned from). Bundled screens already relying on app-side placement are now marked `dormant: true`: `tenant-list`, `user-list`, `sessions-list`/`my-sessions`, `tier-admin`, `api-tokens` (personal-access-tokens list), `tag-list`, `profile` (user-profile), `download-attempt-list`/`privacy-center` (user-data-rights), and `page-list`/`branding-settings` (managed-pages); the three `auth-mfa` self-service screens (`mfa-enable`, `mfa-disable`, `mfa-regenerate-recovery`) are marked `dormant: true` as reachable only via a direct link.

  `ActionFormScreenDefinition` gains `fieldLabels?: Readonly<Record<string, string>>` — same type and semantics as `EntityEditScreenDefinition.fieldLabels`, threaded through the existing `synthesizeActionFormScreen` shim into the same `computeEditViewModel` label resolution entityEdit already uses (no separate resolution path), and honored by `required-surface-keys.ts`'s i18n-completeness check the same way entityEdit's override already is.

### Patch Changes

- Updated dependencies [94b9d44]
- Updated dependencies [c704c75]
- Updated dependencies [60ed7ed]
- Updated dependencies [c704c75]
- Updated dependencies [5f8be0d]
  - @cosmicdrift/kumiko-framework@0.271.0
  - @cosmicdrift/kumiko-headless@0.271.0

## 0.270.0

### Patch Changes

- Updated dependencies [dba0a60]
  - @cosmicdrift/kumiko-framework@0.270.0
  - @cosmicdrift/kumiko-headless@0.270.0

## 0.269.2

### Patch Changes

- Updated dependencies [3d58c23]
  - @cosmicdrift/kumiko-framework@0.269.2
  - @cosmicdrift/kumiko-headless@0.269.2

## 0.269.1

### Patch Changes

- @cosmicdrift/kumiko-framework@0.269.1
- @cosmicdrift/kumiko-headless@0.269.1

## 0.269.0

### Patch Changes

- Updated dependencies [ec9aaca]
- Updated dependencies [8412e09]
  - @cosmicdrift/kumiko-framework@0.269.0
  - @cosmicdrift/kumiko-headless@0.269.0

## 0.268.0

### Patch Changes

- Updated dependencies [b16457a]
  - @cosmicdrift/kumiko-framework@0.268.0
  - @cosmicdrift/kumiko-headless@0.268.0

## 0.267.0

### Patch Changes

- Updated dependencies [e87ab51]
  - @cosmicdrift/kumiko-framework@0.267.0
  - @cosmicdrift/kumiko-headless@0.267.0

## 0.266.0

### Patch Changes

- Updated dependencies [4d36b68]
  - @cosmicdrift/kumiko-framework@0.266.0
  - @cosmicdrift/kumiko-headless@0.266.0

## 0.265.0

### Patch Changes

- Updated dependencies [371a263]
  - @cosmicdrift/kumiko-framework@0.265.0
  - @cosmicdrift/kumiko-headless@0.265.0

## 0.264.1

### Patch Changes

- @cosmicdrift/kumiko-framework@0.264.1
- @cosmicdrift/kumiko-headless@0.264.1

## 0.264.0

### Patch Changes

- Updated dependencies [d0184f7]
  - @cosmicdrift/kumiko-framework@0.264.0
  - @cosmicdrift/kumiko-headless@0.264.0

## 0.263.0

### Minor Changes

- db13c00: Three additive primitive gaps closed, surfaced while wiring an AI-agent panel and the Designer's file links:

  - `ShellHeader` now exposes its rendered height as the `--shell-header-height` CSS variable (`0` when no `ShellHeader` is mounted). `Drawer` gets an optional `belowHeader?: boolean` (`variant="flush"` only) that docks the panel below the app header instead of covering it — default `false` keeps today's edge-to-edge behavior.
  - `Card`, `Link`, `Button` and `Input` (`kind="text"`/`"textarea"`) get an optional `dataAttributes?: Readonly<Record<\`data-${string}\`, string>>`prop, forwarded to the rendered DOM node in the web renderer — an escape hatch for E2E selectors that don't warrant a dedicated typed prop, without dropping to a raw`<a>`/`<div>`.
  - `Input` (`kind="text"`/`"textarea"`) gets an optional `onKeyDown` handler, forwarded in the web renderer, so a caller can build "Enter sends, Shift+Enter inserts a newline" at the field itself instead of the surrounding `Form`. Composes with the existing `onSubmitShortcut` (`kind="textarea"`) — both fire on the same keystroke when both are set.

- f6732fa: Security: URL query parameters only prefill form fields that a declared navigate `params` targets.

  **BREAKING** — previously an actionForm, secretMint or entityEdit-create screen took _any_ query parameter whose name matched a field, so a crafted link could seed e.g. an IBAN or e-mail field. `buildAppSchema` now derives `urlPrefillFields` per form screen from every navigate `params` (entityList/projectionList rowActions, projectionDetail/entityEdit actions, relatedList rowActions, projectionDetail metrics) that targets it, and the renderer ignores every other query parameter. A form no navigate `params` targets takes nothing from the URL. Declared rowAction/action `params` keep working unchanged.

  Custom code that prefilled a form via `nav.navigate` + `nav.setSearchParams` (without a declared `params`) must switch to the new `useNavigateWithInitialValues()` hook from `@cosmicdrift/kumiko-renderer`, which hands initial values to the target form in memory instead of the query string. This includes the ai-agent `openForm` client tool (`agentPrefill=1`), which ships in the matching kumiko-enterprise release.

  `sensitive` is now projected into the client schema, so the existing "never prefill a sensitive field" rule also applies to entityEdit-create (it was silently inactive there). Sensitive and `format: "password"` fields are never prefilled — not from the URL, not from an allowlist entry, not from a handoff.

### Patch Changes

- Updated dependencies [cd255ca]
- Updated dependencies [f6732fa]
  - @cosmicdrift/kumiko-framework@0.263.0
  - @cosmicdrift/kumiko-headless@0.263.0

## 0.262.0

### Patch Changes

- 352d623: An `entityEdit` create screen's object-form `redirect` now falls back to the values submitted to the write handler when resolving `idFrom`, matching the update path's fallback to the loaded record. Previously a create's success payload nests the new record under `data` rather than exposing a parent FK flatly, so redirecting to a parent detail screen after creating a child record navigated there without an id.
- Updated dependencies [6fbede9]
  - @cosmicdrift/kumiko-framework@0.262.0
  - @cosmicdrift/kumiko-headless@0.262.0

## 0.261.0

### Patch Changes

- Updated dependencies [5139a3f]
  - @cosmicdrift/kumiko-framework@0.261.0
  - @cosmicdrift/kumiko-headless@0.261.0

## 0.260.0

### Minor Changes

- 71b9c4b: Four "Akte" bedienkonzept ergonomics improvements for record screens:

  - `projectionDetail`'s header now renders the status badge directly next to the record title instead of on its own line with the subtitle, so the record's state is visible at a glance without a second line.
  - `entityList`, `projectionList` and `relatedList` rows now get a default "Edit" row action for free whenever the row's entity has an accessible `entityEdit` screen somewhere in the app — no more hand-declaring the same navigate rowAction on every list. A screen that already declares its own `id: "edit"` rowAction keeps it unchanged (the declared one always wins, never doubled up).
  - Multi-line text inputs (`Input kind="textarea"`) accept a new `onSubmitShortcut` prop: Ctrl+Enter / Cmd+Enter now submits instead of inserting a newline, wired up in the notes-history `NotesSection` so adding a note no longer requires reaching for the mouse.
  - `entityEdit`'s `redirect` now accepts the same object form as `actionForm`'s (`{ screen, idFrom }`), so a child record's edit screen (a deposit movement, a protocol section) can redirect back into the parent's Akte with the parent's id instead of only a list. The id is read from the write handler's success payload first, falling back to the already-loaded record's own field when the handler reports only its own id — matching how `actionForm`'s object-form redirect already resolves.
  - The ledger's `reverse-transaction` (Storno) handler now copies `subjectType`/`subjectId` from the transaction it reverses onto the reversing entry, matching `confirm-schedule-period`. A Storno of a booking without a subject stays without one. Without this, a Storno booked against a subject (a lease, a contract) dropped out of any `subjectId` filter, so an Akte's booking list showed a stale entry with no visible counter-booking.
  - `MetricNavigate` gains an optional `tab`: a metric click can now jump straight into a tab of the current or a target Akte instead of only entities/screens. Set alone, it activates that section on the current record; combined with `screen`/`entity`, it also sets the `?tab=` search param at the destination. The boot-validator rejects an unknown tab id when the target is the current screen.

- 0e819a0: entityEdit/wizard screens mount `slots.footer` (resolved via `extensionSectionComponents`, like the list `slots.header`) in the form footer next to the submit action; the component receives `entityName`, `entityId`, `values`, `hasUnsavedChanges`, `wizardStep` ({index,isLast}, wizard only). Screens without the slot are unchanged; footer action row now wraps on narrow viewports.

  `slots.header` is now also rendered on entityEdit/wizard/projectionDetail/actionForm screens (previously silently ignored outside lists), above the form card.

### Patch Changes

- Updated dependencies [71b9c4b]
  - @cosmicdrift/kumiko-framework@0.260.0
  - @cosmicdrift/kumiko-headless@0.260.0

## 0.259.0

### Minor Changes

- 20dc41a: fw#2844 (decision fw#2841): declarative screens are composable. A `dashboard` takes a new `DashboardScreenPanel` (`kind: "screen"`) that embeds another registered screen — `screen` is a same-feature short id or a cross-feature QN `<feature>:screen:<id>`, resolved like actionForm `redirect`. Together with `kind: "custom"` for app content this replaces the "framework screen plus own content" custom screens three consumer apps carried with an `app-feature-structure` lint-ignore.

  - The boot-validator rejects an unresolvable target and target types that can't stand in a tile: `dashboard` (no nesting), `entityEdit`/`projectionDetail` (need a route id), `custom` (use a custom panel), `entityList`. Embeddable: `projectionList`, `actionForm`, `secretMint`, `configEdit`, `secretsEdit`.
  - `visibleWhen: { query, field, eq }` shows the panel only while `field` of the query's flat result equals `eq`. The query runs live, so a write that flips the state (e.g. `auth-mfa:query:user-mfa:status`) swaps panels without reload; hidden while loading. The query is checked against registered query handlers at boot.
  - A user without access to the target screen doesn't get the tile at all — no "access denied" banner inside an otherwise working page.
  - `@cosmicdrift/kumiko-renderer` exports `useEmbeddedScreen(hostFeatureName, screen)`; `DashboardBodyProps` gains the required `featureName` (KumikoScreen passes it; only relevant for a custom dashboard body implementation).

  Bundled self-service screens so account security needs no custom code:

  - `auth-mfa`: `auth-mfa-disable` (actionForm on `auth-mfa:write:disable`) and `auth-mfa-regenerate-recovery` (secretMint on `auth-mfa:write:regenerate-recovery`, one-time reveal of the new codes), next to the existing `auth-mfa-enable`. Exported ids `MFA_DISABLE_SCREEN_ID`, `MFA_REGENERATE_RECOVERY_SCREEN_ID`.
  - `sessions`: `my-sessions` (projectionList, open to every signed-in user) on `sessions:query:user-session:mine` — revoke per row (hidden on the current session) and "sign out all other devices". Exported id `SESSION_MINE_SCREEN_ID`.

  **BREAKING**

  `sessions:query:user-session:mine` returns the paged envelope `{ rows, nextCursor: null }` instead of a bare array, so the projectionList can bind to it (same migration `personal-access-tokens:query:mine` went through). Migration: read `data.rows` instead of `data`. The account-security custom screens in money-horse, publicstatus and kumiko-studio that call this query are superseded by the composition above (money-horse#477, publicstatus#435, kumiko-studio#283).

### Patch Changes

- Updated dependencies [20dc41a]
  - @cosmicdrift/kumiko-framework@0.259.0
  - @cosmicdrift/kumiko-headless@0.259.0

## 0.258.1

### Patch Changes

- Updated dependencies [3c6c428]
  - @cosmicdrift/kumiko-framework@0.258.1
  - @cosmicdrift/kumiko-headless@0.258.1

## 0.258.0

### Minor Changes

- f2e57b4: fw#2548: new `secretMint` screen type for "mint → one-time reveal → confirm" flows — an API token, recovery codes, or any other secret that a write-handler hands back only once in its success payload. `actionForm` can't express this: it discards the success payload after extracting the navigation id, and no query can ever redisplay a secret that was never stored in the clear. `secretMint` renders the same field/section form as `actionForm`, then swaps to a one-time reveal card built from `reveal.fields` — a whitelist of success-payload fields, never the payload as a whole — with an explicit confirm before navigating on. The revealed values live only in the form component's own state, never in the URL, a query cache, or nav. `TextFieldDef` grows a `format: "password"` render hint (masked input, no storage semantics) — such a field is also excluded from a wizard's persisted draft blob, so it is never written to the server in the clear or restored on resume — and the renderer ships a new `SecretReveal` primitive for the reveal card (falls back to `Grid`/`GridCell` when a platform hasn't registered one).

  `personal-access-tokens` is migrated onto it end to end: the former dormant `type: "custom"` screen (a hand-written client component) is now two declarative screens — a `projectionList` for "your tokens" (with a `revoke` row action) and the new `secretMint` for minting one, wired through `patGrantOptions`/`patScopeOptionTranslations`. No app needs a client plugin for this feature anymore.

  **BREAKING**

  1. `personal-access-tokens:query:mine` now returns the paged envelope `{ rows, nextCursor }` instead of a blank array. Migration: callers read `response.rows`. The handler also newly accepts `limit`/`sort`/`sortDirection` and each row carries a computed `status` (`"active" | "revoked" | "expired"`).

  2. The subpath export `@cosmicdrift/kumiko-bundled-features/personal-access-tokens/web` is gone (`personalAccessTokensClient()`, `PatTokensScreen`, `defaultTranslations`). The PAT screens are declarative now and need no client plugin. Migration: remove the `personalAccessTokensClient()` entry from `createKumikoApp({ clientFeatures: [...] })`; an app that embedded `<PatTokensScreen embedded />` directly should navigate to the feature's `api-tokens` screen instead.

- 27166cb: fw#2838: `auth-mfa`'s TOTP enrollment is declarative — the last `type: "custom"` screen in the bundled features, and with it the second `app-feature-structure` lint-ignore, is gone. The enable flow is now one `secretMint` screen: mint (no input) → one-time reveal of the QR code, the manual base32 secret and the eight recovery codes → a confirm step that arms MFA with a code from the authenticator app. The recovery codes still exist only in `enable-start`'s success payload, are never persisted in the clear and no query re-serves them; the short-lived `setupToken` is threaded from the mint payload into the confirm payload through component state alone — it is deliberately not part of `reveal.fields`, so it never reaches the screen, the URL, a query cache or a persisted draft.

  Three generic additions to the `secretMint` screen type carry it (none of them auth-mfa-specific, no feature flags):

  1. `SecretMintConfirmStep` (`screen.confirm`) — a proof-of-receipt form rendered on the reveal card in place of the bare acknowledge button, for a mint whose effect is only armed once the user proves they received the secret. `carry` names mint success-payload fields that are merged into the confirm payload at submit time; they live in component state only and are never rendered or written into form values. The boot-validator rejects a confirm step with no fields, a `wizard`/`tabs` layout, `draft: true` (a persisted draft of a reveal-phase form is the exact leak fw#2548 closed) and a `carry` entry that collides with a confirm field name.
  2. `SecretRevealField.display: "qr"` — renders the value as a scannable QR code. `renderer-web`'s `SecretReveal` primitive ships the implementation (new `qrcode` dependency); platforms without a QR-capable primitive fall back to the monospaced text.
  3. A `secretMint` may declare `fields: {}` with `layout: { sections: [] }` when the mint takes no user input at all — the secret is server-generated and the mint step is just its submit button. `actionForm` still requires at least one field.

  A `secretMint` without a `redirect` now shows a done banner (`kumiko.secretMint.done`, or `confirm.doneMessage`) after the reveal is confirmed, instead of falling back to the mint form where a stray click would mint the secret again.

  `auth-mfa:write:enable-start` takes `accountLabel` as optional now and derives it from the caller's own email when omitted (there is no client component left that could pass the session email); its success payload additionally carries `totpSecret`, the base32 secret the otpauth URI already embeds, for the reveal's manual-entry display. Both are backward compatible. `auth-mfa:query:user-mfa:status` backs no declarative list and keeps its plain `{ enabled }` shape — no paged-envelope migration like `personal-access-tokens:query:mine` needed.

  **BREAKING**

  `@cosmicdrift/kumiko-bundled-features/auth-mfa/web` no longer exports `MfaEnableScreen` / `MfaEnableScreenProps`, and `authMfaClient()` no longer maps a component onto the `auth-mfa-enable` screen id. The subpath itself stays — the login-time `MfaVerifyScreen`, `MfaDisableDialog`, `MfaRegenerateRecoveryDialog` and `MfaSetupPreauthScreen` are unchanged, and `authMfaClient()` is still required for their translations. Migration: an app that embedded `<MfaEnableScreen embedded />` navigates to the `auth-mfa-enable` screen instead; the `onEnabled` callback has no successor — the screen ends on its own done banner, and a host screen that gated on it should re-read `auth-mfa:query:user-mfa:status` when the user navigates back. The `auth.mfa.enable.*` translation keys that only the deleted component used are gone from the client bundle's defaults; overrides for them can be dropped.

- 021e706: `Input` gains `placeholder` for `kind="textarea"`, `kind="password"` and `kind="number"`, matching the hint-text behavior already present for `kind="text"` — a multiline field no longer loses its placeholder when it grows from single-line, and password/number fields can now carry one too. `Button`'s `children` prop is now optional: an icon-only button (`size="icon"` with a resolved `icon`) no longer needs a dummy `children` value, since the icon plus `ariaLabel` already carry the button's content and accessible name.

### Patch Changes

- db2f2ed: fw#2764: a `navigate` param now prefills an embedded-list field. `mergeSearchParamsIntoInitial` gained an embedded-list branch that reads the rows as JSON and runs every cell through the sub-schema's own coercion, so an actionForm reached from a row action opens with the existing rows instead of an empty grid — which mattered because a handler owning an embedded list replaces it whole, so a blank grid invited overwriting the rows it was meant to correct. Money cells keep their signed minor-unit-integer contract (the currency lives on the head aggregate, unlike a top-level money field's major-unit `{amount, currency}`), `select` cells are filtered against their declared options, and only sub-fields the author declared in `schema` are copied out of the param, so an undeclared key from the URL never reaches the form. A row list that isn't coercible — bad JSON, a non-array, a row that isn't an object, a cell the sub-schema rejects, or more rows than `maxItems` allows — leaves the field at its default and emits a dev warning instead of half-filling a list that would overwrite the rest on submit. An embedded list with no param now defaults to `[]` rather than `""`.
- Updated dependencies [f2e57b4]
- Updated dependencies [c1b53a3]
- Updated dependencies [27166cb]
  - @cosmicdrift/kumiko-framework@0.258.0
  - @cosmicdrift/kumiko-headless@0.258.0

## 0.257.0

### Patch Changes

- @cosmicdrift/kumiko-framework@0.257.0
- @cosmicdrift/kumiko-headless@0.257.0

## 0.256.0

### Patch Changes

- 57f2a6f: fw#2763: a `navigate` param now correctly prefills a money field — a JSON `{amount, currency}` value is parsed and carried through as the structured shape instead of collapsing to a bare number or a stray "[object Object]", and `stringifyNavParams` now encodes a plain-object row value (such as a money field) as JSON instead of `String()`-ing it. When the currency can't be determined (a bare number with no `defaultCurrency` in scope, e.g. in an actionForm), the prefill now emits a dev warning instead of silently producing a value the handler's zod schema rejects on submit; a currency read from the param is validated against the ISO-4217 three-letter format, so a malformed code falls back to the field default instead of crashing the form render in `Intl.NumberFormat`, and a non-finite amount (`1e999` parses to `Infinity`) falls back to the field default too.
- Updated dependencies [586d707]
  - @cosmicdrift/kumiko-framework@0.256.0
  - @cosmicdrift/kumiko-headless@0.256.0

## 0.255.2

### Patch Changes

- @cosmicdrift/kumiko-framework@0.255.2
- @cosmicdrift/kumiko-headless@0.255.2

## 0.255.1

### Patch Changes

- Updated dependencies [5b04527]
  - @cosmicdrift/kumiko-framework@0.255.1
  - @cosmicdrift/kumiko-headless@0.255.1

## 0.255.0

### Minor Changes

- 0374846: Record-Akte "Bedienkonzept": tabbed detail screens render without a nested card and show a record-field count in the tab label; the metrics band supports click-to-navigate metrics with an overridable label and no longer requires a `fieldLabels` entry when the metric declares its own; the record header subtitle can link out to an absolute URL; header actions never collapse to icon-only, and row actions always keep `[Bearbeiten]` as a visible text button with the rest collapsed to a kebab menu; and `SidebarPanel` gained a `tone="surface"` option for lists that need content colors instead of navigation chrome. Also fixes the confirm dialog so Enter confirms instead of accidentally cancelling.

  Consumer note: a record header with more than two actions now also keeps only one labeled button (`[Bearbeiten]` if declared, else the primary action) and moves the rest into an overflow menu — the same A7 rule already applied to table rows.

### Patch Changes

- Updated dependencies [88530a2]
- Updated dependencies [0374846]
- Updated dependencies [1212eeb]
- Updated dependencies [7003472]
  - @cosmicdrift/kumiko-framework@0.255.0
  - @cosmicdrift/kumiko-headless@0.255.0

## 0.254.0

### Patch Changes

- Updated dependencies [9b74bc9]
  - @cosmicdrift/kumiko-framework@0.254.0
  - @cosmicdrift/kumiko-headless@0.254.0

## 0.253.0

### Patch Changes

- @cosmicdrift/kumiko-framework@0.253.0
- @cosmicdrift/kumiko-headless@0.253.0

## 0.252.1

### Patch Changes

- fa78b6d: Fix several `description` slots declared in `packages/types/src/screen.ts` that were never reaching the rendered DOM:

  - `EditWriteFormSection.description` (projectionDetail write-form sections) never reached `WriteFormSection`'s `Section` primitive as a `subtitle`.
  - `RenderEdit` suppressed the screen-level subtitle (from `EntityEditScreenDefinition`/`ProjectionDetailScreenDefinition.description`) whenever `hideSectionTitles` was set — i.e. on every tabs-mode `projectionDetail` screen — even though hiding section titles has nothing to do with hiding the screen's own explanation.
  - `ConfigEditScreenDefinition.description` was dropped by `config-edit-shim.ts`'s `synthesizeConfigEditScreen`, unlike the equivalent `action-form-shim.ts`/`projection-detail-shim.ts` passthroughs.
  - `SecretsEditScreenDefinition.description` was never read by `SecretsEditBody`.
  - `DashboardScreenDefinition.description` was never read by `WebDashboardBody`.

  `entityList`/`projectionList` `.description` and `CustomScreenDefinition.description` are left as-is: the screen title itself was deliberately moved out of `DataTable`'s toolbar into the shell breadcrumb (a nav label, not a description slot), and `CustomScreenBody` renders the author's component with no framework chrome — closing either would mean inventing a new render region, out of scope for this fix.

  - @cosmicdrift/kumiko-framework@0.252.1
  - @cosmicdrift/kumiko-headless@0.252.1

## 0.252.0

### Patch Changes

- @cosmicdrift/kumiko-framework@0.252.0
- @cosmicdrift/kumiko-headless@0.252.0

## 0.251.0

### Minor Changes

- 38b9d84: fw#2640: list screens now end at the same footer distance as every other screen. Form, custom and dashboard screens take their insets from the shared `screenPaddingClassName` token (`px-6 pt-6 pb-12`) via `FormScreenShell`/`PageSection`, but an `entityList`/`projectionList` screen has neither container around it — its screen chrome is `DataTable`'s own outer wrapper, which carried a symmetric `p-6`. A list therefore stopped 24px above the viewport edge while a form stopped 48px above it. `DataTableProps` gains `screenPadding`, set by `EntityListBody` and `ProjectionListBody` (via `RenderList`), which swaps that wrapper's inset for the same shared token — one screen-padding token for all screen types instead of a list-only inset.

  The default is unchanged, so a `DataTable` embedded in a host that already provides its own boundary keeps the symmetric inset: `relatedList` sections (stacked and tabs mode alike) and app-side `<DataTable>` usages render exactly as before. A host sets `screenPadding` or `scrollBody`, not both — the wider bottom inset competes with the flex-fill height budget a tab-panel list depends on.

- 28ad1f3: fw#2740: `relatedList` sections on `projectionDetail` gain `searchable` and `facets`, over the exact same payload/facet path as `projectionList` — no second SQL path, no read-side hack. Search rides along as `payload.search` and facet selections as `payload.filters` on the section's own query. Both are opt-in and validated at boot against the bound query's Zod schema, same as `projectionList.searchable`/`facets`. Facet resolution is shared with `projectionList` via `resolveProjectionFacetSpecs`/`buildFilterPayload` (moved to their own module to avoid a require cycle with `related-list-section.tsx`) — no duplicate implementation. Search term and filter selections live in local component state rather than URL state, since a section's `id` is optional and has no stable URL key to namespace against.

### Patch Changes

- fb59575: fw#2778: a projectionDetail tab whose only content is a `relatedList` no longer stretches the tab panel to the bottom of the card when the list is short. Since fw#2722/#2737 the whole `fillHeight`/`scrollBody` chain (form card, header/body wrappers, `RelatedListSection`'s `FillContainer`, `DataTable`'s outer wrapper) used `flex-1`, which claims all remaining flex space regardless of content size. Every link in that chain except the two terminal scroll surfaces (`tableInner`/`cardsInner`) now falls back to its initial `flex: 0 1 auto` (sizing to content) while keeping `min-h-0`, so a short list sizes to its rows and a long list still caps at the panel height and scrolls internally, exactly as before. Siblings above/below the card (headerRegion, card title, footer actions, the toolbar row) got `shrink-0` so they stay uncompressed once the card itself is allowed to shrink.
- Updated dependencies [55691fd]
- Updated dependencies [28ad1f3]
  - @cosmicdrift/kumiko-framework@0.251.0
  - @cosmicdrift/kumiko-headless@0.251.0

## 0.250.0

### Minor Changes

- 0be08d9: fw#2606: the default presentation heuristic for `kind: "select"` no longer looks at label length. Until now a select rendered as a segmented radio group only when it had at most four options **and** every label was at most 14 characters long. Labels reach the primitive already translated, so the second condition made the widget type depend on the active UI language: the same field rendered as `segmented-${id}` in German and as `combobox-${id}` in English, which broke language-independent e2e selectors and made a row of fields jump on locale switch. The option count is now the only criterion (still at most four); labels that no longer fit wrap inside the group, which already has `flex-wrap`.

  Consumer note: selects with at most four options and long labels now expose `role="radiogroup"` where they previously rendered a combobox. `display: "dropdown"` on the field (or on the `Input` primitive) keeps the combobox where that is the wanted presentation.

- 3737271: fw#2752: `style: "danger"` is now allowed on the `navigate` and `drawer` variants of `RowAction` and `ToolbarAction` — there it only renders the action red, the forced confirm dialog stays bound to the `writeHandler` variants. `ActionFormScreenDefinition.submitStyle: "danger"` marks the form's submit button as destructive.

### Patch Changes

- Updated dependencies [86e18dd]
- Updated dependencies [a4a25ee]
- Updated dependencies [e349f03]
- Updated dependencies [0be08d9]
- Updated dependencies [d9f9337]
- Updated dependencies [5c1c606]
  - @cosmicdrift/kumiko-framework@0.250.0
  - @cosmicdrift/kumiko-headless@0.250.0

## 0.249.0

### Patch Changes

- Updated dependencies [812795d]
  - @cosmicdrift/kumiko-framework@0.249.0
  - @cosmicdrift/kumiko-headless@0.249.0

## 0.248.0

### Patch Changes

- ce67e09: fw#2749: `resolveActionIcon` now falls back to an action id's first kebab segment (e.g. `add-item` -> `plus`, `open-lease` -> `eye`) when neither the full id nor its last segment has an entry in `ACTION_ICON_BY_ID`. Previously verb-prefixed ids never matched even though the verb itself (`add`, `open`, ...) is registered. The last-segment default keeps priority — `send-copy` still resolves to `copy`, not `send`.
- Updated dependencies [109ff0d]
  - @cosmicdrift/kumiko-framework@0.248.0
  - @cosmicdrift/kumiko-headless@0.248.0

## 0.247.0

### Minor Changes

- 25cbdd2: fw#2722 (remaining scope — Card-Rahmen already shipped separately): a `relatedList` section can now sort and no longer stretches the page.

  **Sorting.** `ListColumnSpec` gains a `sortable?: boolean` flag and `EditRelatedListSection` gains `defaultSort?: ListSortSpec` — declared per-column, the same shape `entityList.defaultSort` uses, and validated the same way at boot (`defaultSort.field` must name a listed, `sortable: true` column, or the app fails to boot). Both are opt-in: a `relatedList` section that declares neither behaves exactly as before.

  Sorting is applied **client-side**, over the rows already loaded for the section. Unlike `entityList`/`projectionList`, a `relatedList` section has no pager at all — one one-shot fetch, no cursor, no `onReachEnd`. When the server-side `limit` truncates that fetch (`PagedRows.nextCursor !== null`), the loaded rows are only the first page in the server's own order, not "the top N by this column" — sorting that subset client-side would otherwise silently misrepresent it as the latter. `RelatedListSection` now renders an info `Banner` above the table whenever `nextCursor !== null`, independent of whether a sort is active, naming how many rows are shown (`kumiko.list.related-list-truncated`, added to `i18n-defaults.ts` and the `locale-de`/`locale-es` packages). Sending the sort to the server instead would need pagination this section doesn't have, so it was not built for this PR.

  **Height.** A `relatedList` section in a tabs-mode Akte (the layout that already hides the section title, `hideSectionTitles: true`) now fills the tab panel's available height and scrolls its table internally, instead of a fixed `60vh` guess or growing the whole page — the concrete complaint (a 40-row Akte tab pushing the page and making the record unusable, on any viewport height) is fixed. `FormProps` gains a `fillHeight` flag; `RenderEdit` sets it only when tabs mode has narrowed the form to a single, active `relatedList` section (`hideSectionTitles === true && filteredSections[0]?.kind === "relatedList"`) — every other form (multi-section, non-`relatedList` tabs, stacked non-tabs forms, `entityList`/`projectionList`) is untouched. The flag threads a `flex-1 min-h-0` chain from `FormRoot` through `FormScreenShell`, the form's card, `RelatedListSection`'s own wrapper, down to `DataTableProps.scrollBody`'s table body (now `flex-1 min-h-0 overflow-y-auto` instead of `h-[60vh] overflow-y-auto`) — the narrow-viewport card list (`scrollBody`'s `cardsInner()` branch) gets the same `flex-1 min-h-0 overflow-y-auto` treatment so it scrolls internally instead of clipping. No change to `app-layout.tsx`/`DefaultAppShell` was needed: `<main>` is already viewport-bounded with a passive `overflow-auto`, so a child that itself never grows past `<main>`'s available height never triggers it — avoiding nested scrollbars without touching shell code shared by every screen. This depends on the shell's `fill` prop staying at its default `true` (an app-level choice, not per-screen); `fill={false}` is an explicit page-scroll escape hatch that leaves `<main>` height-unbound, so the chain degrades gracefully to the pre-fix, unbounded-growth behavior rather than clipping — grepped across every consuming app repo in the workspace, none currently sets `fill={false}`.

  `@cosmicdrift/kumiko-renderer` stays platform-neutral (no DOM/Tailwind), so the terminal link of this chain — the wrapper around `RelatedListSection`'s `hideTitle` content — can't be a raw `<div>`. `CorePrimitives` gains an optional `FillContainer` primitive (same additive-rollout pattern as `JsonView`/`Drawer`/`Progress`: existing partial `CorePrimitives` test doubles keep compiling), implemented in `renderer-web` as the `flex-1 min-h-0 flex-col` div; `RelatedListSection` falls back to rendering its content unwrapped when a host has no `FillContainer` (e.g. a native impl, where the parent is already a bounded viewport and the wrapper is meaningless).

  Not included: search/facets on `relatedList` (`ListFacetSpec`, as `projectionList` has it). Doing this properly would mean replacing `RelatedListSection`'s synthetic minimal entity (a `{ type: "text" }` field per column, with no real query-schema/facet metadata behind it) with genuine reuse of the `projectionList` path — a structural rebuild out of scope for this PR. Left for a follow-up ticket.

  https://claude.ai/code/session_0135cRvFdyV956Aae8PxyyDd

### Patch Changes

- 0d5f918: fw#2733: a `kind: "drawer"` rowAction dropped by `buildProjectionRowActions` because the host did not wire `openDrawer` (e.g. `RelatedListSection` embedded without `onOpenDrawer`) now logs a one-time dev warning naming the action id, instead of silently vanishing. The action still does not render — only the previously missing signal was added.
- f2f67f5: fw#2713: `projectionDetail` screens now render their `actions` (declared and the default "edit" action) inside the head Card, alongside title/status/metrics, instead of in the card footer below the active tab's content. They're actions on the record the head shows, not on whichever tab is open, so they used to visually drift as tab content length changed and could land off-screen below a long tab. Placement is unified between `layout.mode: "tabs"` and `"single"` — both now show actions in the head. No change for a screen without `actions`/a resolvable default edit action (no action strip renders), and action id/label/order/icon-collapse rules are unchanged.
- Updated dependencies [25cbdd2]
- Updated dependencies [f9f5608]
  - @cosmicdrift/kumiko-framework@0.247.0
  - @cosmicdrift/kumiko-headless@0.247.0

## 0.246.0

### Minor Changes

- 0f9687f: fw#2723: `EntityEditScreenDefinition.description` / `ActionFormScreenDefinition.description` (and, by the same `RenderEdit` render path, `ProjectionDetailScreenDefinition.description`) now render as the form's subtitle, in the same visual slot a section's own `description` already fills. The value is run through translate(): an i18n key (the established convention for `description`) resolves to its translation, plain prose passes through unchanged. An i18n `screen:<id>.subtitle` key still wins when present; the field falls back to nothing (no empty subtitle) when neither is set. The existing use of `description` as agent/API metadata is unaffected. Bumped `minor` rather than `patch`: this makes a previously inert, already-shipped field visible in the UI for the first time — an author who set it purely as metadata now sees it rendered.

  fw#2722 (partial — search/sort and list height are still open): a `relatedList` section in a tabs-mode Akte no longer shows a card frame around its table. The tab panel is already the visual boundary — a card nested inside it separated nothing further. `DataTableProps` gained a `chromeless` flag (off by default, so every other `DataTable` consumer — `entityList`, `projectionList` — is unaffected); `RelatedListSection` sets it whenever the enclosing layout already hid the section title (`hideSectionTitles: true`, tabs mode).

  https://claude.ai/code/session_0135cRvFdyV956Aae8PxyyDd

### Patch Changes

- Updated dependencies [b4d5b20]
- Updated dependencies [f2c9178]
  - @cosmicdrift/kumiko-framework@0.246.0
  - @cosmicdrift/kumiko-headless@0.246.0

## 0.245.0

### Minor Changes

- eb6fe2f: fw#2711: a `select` field can now request a radio group instead of hoping for one.

  The web renderer already rendered `kind: "select"` as a WAI-ARIA radio group, but only behind a heuristic — at most 4 options, every label at most 14 characters. An app that wanted the radio group had no way to ask for it; one 15-character label silently turned the whole group into a dropdown. The next consumer then reached for raw `<input type="radio">`, because that was the only way to decide the presentation.

  `SelectFieldDef` and the `Input` primitive's `kind: "select"` both gain an optional `display: "radio" | "dropdown"`. `"radio"` always renders the radio group, whatever the label lengths and option count; `"dropdown"` always renders the combobox. Omitted keeps the existing heuristic, so no existing field changes its rendering.

  `display` is a request, not a contract: custom primitives implementations may ignore it and keep their own presentation. An empty `options` list still renders the dropdown even with `display: "radio"` — an empty radio group has nothing to operate.

### Patch Changes

- Updated dependencies [3359dae]
- Updated dependencies [eb6fe2f]
  - @cosmicdrift/kumiko-framework@0.245.0
  - @cosmicdrift/kumiko-headless@0.245.0

## 0.244.0

### Patch Changes

- Updated dependencies [2cb949e]
- Updated dependencies [dc4e6a2]
  - @cosmicdrift/kumiko-framework@0.244.0
  - @cosmicdrift/kumiko-headless@0.244.0

## 0.243.4

### Patch Changes

- @cosmicdrift/kumiko-framework@0.243.4
- @cosmicdrift/kumiko-headless@0.243.4

## 0.243.3

### Patch Changes

- @cosmicdrift/kumiko-framework@0.243.3
- @cosmicdrift/kumiko-headless@0.243.3

## 0.243.2

### Patch Changes

- @cosmicdrift/kumiko-framework@0.243.2
- @cosmicdrift/kumiko-headless@0.243.2

## 0.243.1

### Patch Changes

- @cosmicdrift/kumiko-framework@0.243.1
- @cosmicdrift/kumiko-headless@0.243.1

## 0.243.0

### Minor Changes

- 349d763: `actionForm` screens can name the success-payload field their post-submit redirect navigates by: `redirect: { screen: "lease-detail", idFrom: "leaseId" }` (`ActionFormRedirect`, `@cosmicdrift/kumiko-types`). Until now the renderer always navigated with `data.id`, so an action that creates a child record (add a lease item, add a protocol section) could only land on the child — a redirect back into the parent's detail screen resolved the parent id to the child's and 404'd.

  The alternative was to make the write-handler report the parent id as its own `id`, breaking the handler's contract for every other caller. The routing decision now sits on the screen, where it belongs, and handlers keep reporting what they actually wrote.

  Backwards compatible: `redirect` still accepts the plain string, which keeps navigating by `data.id`. The boot-validator resolves the object form's `screen` exactly like the string form (short id or cross-feature QN) and rejects an empty `idFrom`. As before, the id is only appended when the target screen carries one (`entityEdit`, `projectionDetail`).

### Patch Changes

- f1e3452: Pins two untested contracts of a `projectionDetail` `relatedList` section's `rowActions` (the capability itself landed in #2675). A `kind: "navigate"` row action must reach its target screen and carry the clicked row's own values as search params through the declarative `params` extractor, and a row action with a `visible` condition must render only on the rows that satisfy it. Both run through the shared `buildProjectionRowActions`/`runProjectionRowNavigate` helpers, which `projectionList` already covers — what was unpinned is that a relatedList row, backed by a synthesized pseudo-entity rather than a real one, reaches them intact. No behavior change.
- c56d418: `multiline: { rows: N }` on a `text`/`longText` field now visibly changes the textarea height. The row count reached the rendered `<textarea rows>` attribute all along, but the vendored shadcn Textarea carries `field-sizing: content`, which derives the box height from the content and makes the attribute inert — a declared `rows: 16` still rendered a ~3-line field. The default textarea primitive now also derives an inline `min-height` from `rows`, so the field starts at the declared number of lines and keeps growing with its content. Textareas without an explicit `rows` are unchanged (`min-h-16` as before).
- Updated dependencies [1feba52]
- Updated dependencies [349d763]
  - @cosmicdrift/kumiko-headless@0.243.0
  - @cosmicdrift/kumiko-framework@0.243.0

## 0.242.0

### Patch Changes

- Updated dependencies [efd5891]
  - @cosmicdrift/kumiko-framework@0.242.0
  - @cosmicdrift/kumiko-headless@0.242.0

## 0.241.0

### Minor Changes

- 8289b69: `projectionDetail` screens gain an optional `singleton: boolean` flag (`ProjectionDetailScreenDefinition`) for a self-service screen bound to a query that determines its row from the caller's session/context instead of a row id in the path (e.g. `user:query:user:me`). Without the flag, `ProjectionDetailBody` always rejected a missing path id with an error banner — the only path a singleton screen has — so `user-profile`'s `profile` screen and `user-data-rights`' `privacy-center` screen, both converted to `projectionDetail` bound to `me`-style queries, rendered nothing but that banner. Both now set `singleton: true` and render.

  Under `singleton`, the query is called without the `idParam` key (there is no id to send) and any path id — even a stray or spoofed one — is ignored rather than forwarded into the query or into extension sections' entity-id resolution: a singleton row is server-picked, so no client-supplied id can reach it. The boot-validator rejects declaring `idParam` or `detailFor` together with `singleton` (both are meaningless/unsound once the server owns row selection — `detailFor`'s auto-generated "Edit" action navigates via the path id, which a singleton screen never has) instead of letting one silently win.

- e6d5315: Adds an optional `JsonView` primitive (`@cosmicdrift/kumiko-renderer`'s `CorePrimitives`/`JsonViewProps`) for structured, syntax-highlighted JSON display, with a web implementation (`@cosmicdrift/kumiko-renderer-web`'s `DefaultJsonView`). Fixes `format: "json"` fields (audit `payload`/`metadata`, job `logs`) and the jsonb/embedded/files/images fallback banner rendering as an unreadable single line — HTML collapses the whitespace/newlines `applyFormatSpec("json")` already produces. `JsonView` receives the raw value (not a pre-stringified string) and stringifies + tokenizes itself; also wired into `EditorPanel`'s unresolved-target args display.

  Optional (not required) on `CorePrimitives` so existing partial `CorePrimitives` mocks/providers keep compiling; every call site falls back to the prior `<Text>`/`<pre>` behavior when no `JsonView` is registered. Never throws on circular references, `BigInt`, or other non-serializable input.

### Patch Changes

- 24d48d5: Fixes `WriteFormSection`'s submit button rendering as a full-width, icon-less block inline with the fields (looked like a banner, not a form footer). The button now goes through `Section`'s existing `actions` slot — the same mechanism `RenderEdit` uses via `Form`'s `actions` — giving it the established right-aligned, compact footer treatment plus a `check` icon, matching every other Kumiko form's submit button. No change to submit behavior, validation, or handler dispatch.
- Updated dependencies [43b41b5]
- Updated dependencies [8289b69]
  - @cosmicdrift/kumiko-headless@0.241.0
  - @cosmicdrift/kumiko-framework@0.241.0

## 0.240.0

### Minor Changes

- db53bbc: `projectionDetail` screens can now declare a `writeForm` section: a `kind: "writeForm"` layout section with its own `fieldDefs`/`fields` and a `handler` write-handler QN, rendered as an editable form that submits through the ambient dispatcher and reloads the screen (record + any relatedList sections) on success. Unlike every other `projectionDetail` section, its fields are never forced `readOnly:true` — a `writeForm` field's own `readOnly`/`required` wins.

  `relatedList` sections gain `rowActions`, the same `RowAction` shape (`navigate` / `writeHandler`, with a declarative `payload` extractor) already used by `entityList`/`projectionList` row actions, dispatched through the identical execution path — no second row-action mechanism. The boot-validator rejects `writeForm` on `entityEdit`/`configEdit`/`actionForm` (mirroring the existing `relatedList` restriction), an unregistered `writeForm`/`rowAction` handler, a `writeForm`/`relatedList` section in a wizard layout, a `writeForm` field missing from its own `fieldDefs`, and more than one row-click source on a `relatedList` section.

### Patch Changes

- Updated dependencies [db53bbc]
  - @cosmicdrift/kumiko-framework@0.240.0
  - @cosmicdrift/kumiko-headless@0.240.0

## 0.239.0

### Patch Changes

- Updated dependencies [2fbab3d]
  - @cosmicdrift/kumiko-framework@0.239.0
  - @cosmicdrift/kumiko-headless@0.239.0

## 0.238.0

### Minor Changes

- 8206493: `ListColumnSpec` gains optional `refEntity`/`refLabelField` fields so `projectionList`/`relatedList` columns can declare a reference lookup — those screens have no `EntityDefinition` to carry a real `reference` field type, so a declared reference column previously rendered the raw id. `computeListViewModel` now checks this metadata before the entity-fields lookup and marks the column as `type: "reference"`; the existing renderer-side bulk lookup (`useReferenceLookup`) picks it up automatically.

  `delivery-log`'s `tenantId` column and `sessions-list`'s `userId` column now declare this metadata and resolve to the tenant/user display name instead of the GUID. `useReferenceLookup` also gained a generic fallback (`SYSTEM_REFERENCE_LABELS`, keyed by `refFeature:refEntity`) for reference ids that have no backing row — currently covering `SYSTEM_TENANT_ID`, which renders as the new `kumiko.reference.system-tenant` ("System") label instead of the all-zero GUID.

  `EditFieldSpec` gains the same `refEntity`/`refLabelField` metadata for `projectionDetail` fields, resolved by `computeEditViewModel` with the same before-the-fieldDef-lookup precedence; `session-detail`'s `userId` field now declares it (matching `sessions-list`) and its read-only display (`ReadOnlyReferenceValue`) also consults `SYSTEM_REFERENCE_LABELS`.

### Patch Changes

- Updated dependencies [8206493]
  - @cosmicdrift/kumiko-framework@0.238.0
  - @cosmicdrift/kumiko-headless@0.238.0

## 0.237.2

### Patch Changes

- 562b11f: Add an app-wide `screenWidth` option to `createKumikoApp` so a consumer can set the default width for every form/detail screen that doesn't set its own `layout.width`, instead of forking every bundled-feature screen it doesn't own to change one Tailwind class. `FormScreenShell` now reads its default from a `ScreenWidthProvider` context (exported from `@cosmicdrift/kumiko-renderer-web`) instead of a hardcoded `max-w-4xl`; per-screen `layout.width` still wins over the app default. Behavior is unchanged for apps that don't pass `screenWidth` (default stays `"4xl"`).

  Also removes the now-redundant hardcoded `maxWidth` on the bundled `profile`, `privacy-center`, `tier-admin`, and admin-shell overview screens so they inherit the app default too.

  Fixes the Cancel button on form/detail screens having no visible hover state: it used the `link` button variant, which strips the button's box (`h-auto px-0 py-0`); it now uses `secondary` (outline + `hover:bg-accent`) like the framework's other secondary actions.

  Fixes the profile screen's email/password row rendering as two unevenly sized cards followed by a stray full-width row: `items-start` opted the row out of the grid's default stretch behavior, so two cards of different content height sat at their own heights instead of matching each other.

  - @cosmicdrift/kumiko-framework@0.237.2
  - @cosmicdrift/kumiko-headless@0.237.2

## 0.237.1

### Patch Changes

- Updated dependencies [da3aed4]
  - @cosmicdrift/kumiko-framework@0.237.1
  - @cosmicdrift/kumiko-headless@0.237.1

## 0.237.0

### Patch Changes

- Updated dependencies [0f399c2]
- Updated dependencies [1dca3bc]
- Updated dependencies [9b2eae0]
  - @cosmicdrift/kumiko-framework@0.237.0
  - @cosmicdrift/kumiko-headless@0.237.0

## 0.236.1

### Patch Changes

- Updated dependencies [825acb8]
  - @cosmicdrift/kumiko-framework@0.236.1
  - @cosmicdrift/kumiko-headless@0.236.1

## 0.236.0

### Patch Changes

- Updated dependencies [ccad32d]
- Updated dependencies [69529cd]
- Updated dependencies [e668a62]
  - @cosmicdrift/kumiko-framework@0.236.0
  - @cosmicdrift/kumiko-headless@0.236.0

## 0.235.4

### Patch Changes

- Updated dependencies [c5a5dd4]
- Updated dependencies [41ef079]
  - @cosmicdrift/kumiko-framework@0.235.4
  - @cosmicdrift/kumiko-headless@0.235.4

## 0.235.3

### Patch Changes

- Updated dependencies [fa9a541]
  - @cosmicdrift/kumiko-framework@0.235.3
  - @cosmicdrift/kumiko-headless@0.235.3

## 0.235.2

### Patch Changes

- Updated dependencies [1ce74b3]
  - @cosmicdrift/kumiko-framework@0.235.2
  - @cosmicdrift/kumiko-headless@0.235.2

## 0.235.1

### Patch Changes

- 05a1622: Server-side renders now honour the locale resolver instead of always rendering English.

  `getServerSnapshot` in `useLocale`, `useTranslation`, `useOptionalLocale` and `useOptionalTranslation` returned a hardcoded `"en"`. Because `useSyncExternalStore` calls `getServerSnapshot` both during actual server rendering and during the client's first hydration render, every `renderToStaticMarkup`-based render produced English markup no matter what the resolver reported. All four now reuse the same synchronous `resolver.locale()` computation as `getSnapshot`, so server and client snapshots agree for a given request and localized SSR markup renders in the resolved locale.

- Updated dependencies [4c83a80]
  - @cosmicdrift/kumiko-framework@0.235.1
  - @cosmicdrift/kumiko-headless@0.235.1

## 0.235.0

### Minor Changes

- 38d7ffc: The self-populating settings hub now also derives a screen from `r.secret(...)` declarations, alongside masked config keys.

  - New `secretsEdit` screen, grouped by declaring feature, shown under the tenant-audience nav with label/hint taken from the declaration.
  - The screen only appears when the `secrets` feature is mounted, and mirrors the access rule of `secrets:write:set`.
  - Inputs always start empty — the redacted preview is shown next to the field but never loaded into it; deleting a secret goes through `secrets:write:delete`.

  Consumer note: new screen type `SecretsEditScreenDefinition` added to the `ScreenDefinition` union — consumers that switch exhaustively on `screen.type` need to handle it.

### Patch Changes

- Updated dependencies [9dc8d1c]
- Updated dependencies [38d7ffc]
- Updated dependencies [5882fb3]
  - @cosmicdrift/kumiko-framework@0.235.0
  - @cosmicdrift/kumiko-headless@0.235.0

## 0.234.0

### Minor Changes

- 40a8143: Edit masks and screen actions now carry visual defaults instead of stacking identical text buttons.

  - `RowAction` accepts an `icon` key, and `entityEdit` screens accept `actions` at all — an edit mask is no longer limited to Cancel and Save. Actions without a declared icon derive one from their id, so existing screens gain icons without a schema change.
  - More than two icon-bearing actions collapse to icon-only buttons; the delete action moves to the far left of the form footer.
  - Boolean fields render as a switch with the label above; select fields with at most four options render as a segmented group at content width instead of a full-width dropdown.
  - Text fields derive a prefix icon from their name (email, phone, url, city, …).
  - The form card gets a tinted, divided header band matching its footer, and metric cells render as dividers rather than nested cards.

  Consumer note: boolean fields now expose `role="switch"` instead of `role="checkbox"`, and selects with at most four options expose `role="radiogroup"` with `role="radio"` children plus a `segmented-kumiko-edit-<field>` test id instead of a combobox. End-to-end tests that drive these controls by their old role — `setChecked` on a checkbox, or opening a combobox popover — need to be updated. `layout: "inline"` still renders a checkbox, and selects with more than four options still render a dropdown.

- 77dd894: List cells now render what the rest of the UI already could: coloured status badges and collapsed row actions.

  - A `select`-typed column whose raw value is a known status word (`active`, `pending`, `failed`, …) renders the toned status pill the projectionDetail header already used, instead of a grey outline badge. Values outside that vocabulary keep the neutral pill, and `text`/`multiSelect` columns are untouched.
  - `entityList` and `projectionList` row actions where every action resolves an icon now render inline and collapse to icon-only buttons, the same rule the edit mask footer follows. Each button keeps its action label as `aria-label` and `title`.

  Consumer note: a list with more than two row actions that all resolve an icon moves from the "More actions" kebab to a row of icon-only buttons. End-to-end tests that open the kebab (`[data-testid$="-actions-menu"]`) to reach such an action need to click the action button directly instead. A group with at least one icon-less action keeps the kebab. `RenderList` accepts a `rowActionMode` prop to pass the mode explicitly, and `statusToneForValue` is exported from `@cosmicdrift/kumiko-renderer` for apps that map their own status values.

### Patch Changes

- Updated dependencies [40a8143]
  - @cosmicdrift/kumiko-framework@0.234.0
  - @cosmicdrift/kumiko-headless@0.234.0

## 0.233.0

### Minor Changes

- b0b9484: `NumberFieldDef` gained a `unit` option: an editable number field can now show a unit-of-measure suffix in its input, either a static string (`unit: "km"`) or a sibling field's live value (`unit: { field: "mileageUnit" }`), so the unit can vary per record (e.g. an odometer reading in "mi" or "km"). Display-only — the stored numeric value is never converted. Added `mi` (miles) to the read-only `unit` format registry's vocabulary alongside it.

### Patch Changes

- 56c3f2d: Form action bars now group into two rows: destructive/record actions (Delete, copy-link, custom actions, Cancel) on their own row, wizard/submit navigation on the other — desktop shows them side by side, narrow viewports stack the primary action on top. Buttons gained `icon`/`iconEnd` props (resolved against the shared `NavIconKey` vocabulary, now covering button icons too) and a new `danger-ghost` variant for destructive actions rendered as red text instead of a red fill.
- Updated dependencies [b0b9484]
  - @cosmicdrift/kumiko-headless@0.233.0
  - @cosmicdrift/kumiko-framework@0.233.0

## 0.232.0

### Patch Changes

- Updated dependencies [aeac06f]
- Updated dependencies [05bdf93]
- Updated dependencies [03a8df0]
  - @cosmicdrift/kumiko-framework@0.232.0
  - @cosmicdrift/kumiko-headless@0.232.0

## 0.231.0

### Patch Changes

- Updated dependencies [404d143]
- Updated dependencies [5d4c21e]
- Updated dependencies [4f4bc49]
  - @cosmicdrift/kumiko-framework@0.231.0
  - @cosmicdrift/kumiko-headless@0.231.0

## 0.230.0

### Patch Changes

- @cosmicdrift/kumiko-framework@0.230.0
- @cosmicdrift/kumiko-headless@0.230.0

## 0.229.1

### Patch Changes

- @cosmicdrift/kumiko-framework@0.229.1
- @cosmicdrift/kumiko-headless@0.229.1

## 0.229.0

### Patch Changes

- Updated dependencies [ebadd51]
  - @cosmicdrift/kumiko-framework@0.229.0
  - @cosmicdrift/kumiko-headless@0.229.0

## 0.228.0

### Patch Changes

- @cosmicdrift/kumiko-framework@0.228.0
- @cosmicdrift/kumiko-headless@0.228.0

## 0.227.0

### Minor Changes

- 5f157b6: `projectionDetail` screens can now declare `EditExtensionSection`s that persist through their own dispatcher writes (e.g. a notes/history block), motivated by solon#264 losing a hand-written `NotesSection` with no declarative equivalent. The boot-validator only rejects an extension section when `contributesToFormSubmit: true` — there is no form submit on a read-only detail screen. Extension sections can also declare `entityName` to override the host-derived value passed to the mounted component; on `projectionDetail` this is required, since the screen has no real entity to derive one from.

### Patch Changes

- d309e7d: Fixes `projectionDetail` record-layout polish (0.226.0 regression): the metrics band now renders through a new `Metric` core-primitive (compact, left-aligned, non-stretched tiles that wrap on narrow viewports) instead of naked `Text`, which had rendered label and value glued together with no visual hierarchy. The header/metrics/tab strip now share the record card's page padding and get visible vertical spacing between them, via a new `Form.headerRegion` slot. `hideSectionTitles` now also suppresses `RenderEdit`'s own top-level form title (previously only section titles were suppressed), fixing a duplicate heading above the active tab's content in `layout.mode: "tabs"`.

  Also fixes fw#2518: navigating from one `projectionDetail` record to the next didn't remount the body, so the screen briefly showed the previous record's fields. `ProjectionDetailBody` is now keyed on the record identifier alone (never the active tab, so switching tabs doesn't refire the detail query).

- Updated dependencies [5f157b6]
  - @cosmicdrift/kumiko-headless@0.227.0
  - @cosmicdrift/kumiko-framework@0.227.0

## 0.226.0

### Patch Changes

- Updated dependencies [211ff70]
- Updated dependencies [db616cb]
- Updated dependencies [bcac6f3]
- Updated dependencies [c4ed490]
  - @cosmicdrift/kumiko-framework@0.226.0
  - @cosmicdrift/kumiko-headless@0.226.0

## 0.225.0

### Minor Changes

- 5185710: Add an optional `tone` to the `Progress` primitive (`default`/`warn`/`danger`, fill color only) and wire `cap-overview`'s usage bar to derive it from the same `computeTone(fraction)` the dashboard cards already use. Previously the bar always rendered the neutral fill regardless of how far over the cap usage was — a tenant at 120% of a limit looked identical to one at 4%.
- d63b2e8: `projectionDetail` screens can now declare an optional record header (`header: { title, subtitle?, status? }`), a metrics band (`metrics: string[]`, labeled via `fieldLabels`), and a tabbed layout (`layout.mode: "tabs"`) alongside the existing single-section layout. All three are additive — a screen that doesn't set them renders unchanged. Tabs are read via a new `Tabs` Core-Primitive (wired to a vendored shadcn/Radix implementation in `kumiko-renderer-web`) and driven by the `?tab=` search param; only the active tab's section mounts, so its query fires on selection instead of upfront.

### Patch Changes

- Updated dependencies [aa1a1a7]
- Updated dependencies [d63b2e8]
  - @cosmicdrift/kumiko-framework@0.225.0
  - @cosmicdrift/kumiko-headless@0.225.0

## 0.224.2

### Patch Changes

- Updated dependencies [415ff22]
  - @cosmicdrift/kumiko-framework@0.224.2
  - @cosmicdrift/kumiko-headless@0.224.2

## 0.224.1

### Patch Changes

- d3e822c: Fix actionForm redirects that cross a feature boundary silently dropping the created record's `entityId`. The redirect target is now resolved across all mounted features (not just the current feature's own schema), so a qualified-name redirect into another feature's `entityEdit`/`projectionDetail` screen carries the id like a same-feature redirect always did.
  - @cosmicdrift/kumiko-framework@0.224.1
  - @cosmicdrift/kumiko-headless@0.224.1

## 0.224.0

### Patch Changes

- @cosmicdrift/kumiko-framework@0.224.0
- @cosmicdrift/kumiko-headless@0.224.0

## 0.223.0

### Minor Changes

- c4d07f5: `createMultiSelectField` can now render as a checkbox grid instead of the combobox dropdown. Set `display: "checkboxes"` on the field to get one checkbox per option plus a select-all/deselect-all toggle; omitting `display` keeps the existing combobox behavior unchanged.

  Two more options come on top, both only meaningful with `display: "checkboxes"`:

  - `columns` (1–4) sets the grid's column count at the widest breakpoint; narrow viewports always collapse to a single column.
  - `maxRows` caps how many grid rows stay visible before the grid becomes vertically scrollable; omitted, the grid grows with its content.

  Setting `columns` or `maxRows` without `display: "checkboxes"`, or an invalid `maxRows` (not a positive integer), fails at boot.

### Patch Changes

- Updated dependencies [c4d07f5]
  - @cosmicdrift/kumiko-framework@0.223.0
  - @cosmicdrift/kumiko-headless@0.223.0

## 0.222.0

### Patch Changes

- 6a13c64: Review-batch DATEI UNKLAR: PII header guard, email header filtering, form-draft blob validation, MFA HMAC codec dedup, job-runner boot timeout cleanup, wizard e2e chip coverage.
- Updated dependencies [6a13c64]
- Updated dependencies [8edfaa0]
- Updated dependencies [b00604c]
- Updated dependencies [d3ec5e0]
- Updated dependencies [afceecd]
  - @cosmicdrift/kumiko-framework@0.222.0
  - @cosmicdrift/kumiko-headless@0.222.0

## 0.221.0

### Patch Changes

- Updated dependencies [1656ff9]
- Updated dependencies [fab31bf]
  - @cosmicdrift/kumiko-framework@0.221.0
  - @cosmicdrift/kumiko-headless@0.221.0

## 0.220.1

### Patch Changes

- 45abad1: member-roles-edit: SystemAdmin falls back to session tenantId (actionForm UI no longer 400s); row action prefills roles into the multiSelect.
  - @cosmicdrift/kumiko-framework@0.220.1
  - @cosmicdrift/kumiko-headless@0.220.1

## 0.220.0

### Minor Changes

- c2ea385: FormScreenShell / EditLayout.width default to full width (same chrome as lists). Override with layout.width or maxWidth when a screen needs a narrow column.

### Patch Changes

- 98304cf: actionForm redirect now carries the created record's id as entityId, matching entityEdit-create.
  - @cosmicdrift/kumiko-framework@0.220.0
  - @cosmicdrift/kumiko-headless@0.220.0

## 0.219.0

### Patch Changes

- @cosmicdrift/kumiko-framework@0.219.0
- @cosmicdrift/kumiko-headless@0.219.0

## 0.218.0

### Patch Changes

- Updated dependencies [bfae2fb]
  - @cosmicdrift/kumiko-framework@0.218.0
  - @cosmicdrift/kumiko-headless@0.218.0

## 0.217.0

### Patch Changes

- Updated dependencies [02aadf9]
  - @cosmicdrift/kumiko-framework@0.217.0
  - @cosmicdrift/kumiko-headless@0.217.0

## 0.216.0

### Patch Changes

- Updated dependencies [89654bc]
  - @cosmicdrift/kumiko-framework@0.216.0
  - @cosmicdrift/kumiko-headless@0.216.0

## 0.215.7

### Patch Changes

- 93220e2: Panel-ready for offlot: translate projectionList facets, Members status-filter es/de, cap-list gauge icon, SystemAdmin cross-tenant delivery log (incl. SYSTEM_TENANT_ID).
  - @cosmicdrift/kumiko-framework@0.215.7
  - @cosmicdrift/kumiko-headless@0.215.7

## 0.215.6

### Patch Changes

- @cosmicdrift/kumiko-framework@0.215.6
- @cosmicdrift/kumiko-headless@0.215.6

## 0.215.5

### Patch Changes

- Updated dependencies [16454c2]
  - @cosmicdrift/kumiko-framework@0.215.5
  - @cosmicdrift/kumiko-headless@0.215.5

## 0.215.4

### Patch Changes

- Updated dependencies [e2a55b2]
  - @cosmicdrift/kumiko-framework@0.215.4
  - @cosmicdrift/kumiko-headless@0.215.4

## 0.215.3

### Patch Changes

- Updated dependencies [469ec58]
  - @cosmicdrift/kumiko-framework@0.215.3
  - @cosmicdrift/kumiko-headless@0.215.3

## 0.215.2

### Patch Changes

- @cosmicdrift/kumiko-framework@0.215.2
- @cosmicdrift/kumiko-headless@0.215.2

## 0.215.1

### Patch Changes

- @cosmicdrift/kumiko-framework@0.215.1
- @cosmicdrift/kumiko-headless@0.215.1

## 0.215.0

### Minor Changes

- 67805ac: `FieldFormatRegistry` gains an `enumOption` format key (`{ format: "enumOption", keyPrefix: "..." }`) that resolves an enum value to its translated label through the standard option-key convention (`<feature>:entity:<entity>:field:<field>:option:<value>`), client-side.

  `applyFormatSpec` takes an optional `translate` parameter; `FieldRendererOutput` (`projectionDetail` fields) and `DataTableCell` (`entityList`/`projectionList`/`relatedList` columns) now pass `useTranslation()` through. An untranslated key falls back to the raw enum value, mirroring `buildOptionLabels`'s convention for `entityList` select columns.

  This closes the last gap that forced server-side enum translation via hand-rolled locale dictionaries (fw#2315, solon#203): a query handler no longer needs to know the request's locale to make an enum value readable.

### Patch Changes

- Updated dependencies [5cf7f9d]
- Updated dependencies [67805ac]
- Updated dependencies [2bcf3c9]
  - @cosmicdrift/kumiko-framework@0.215.0
  - @cosmicdrift/kumiko-headless@0.215.0

## 0.214.0

### Minor Changes

- 4e72848: Added a `unit` field formatter (`{ format: "unit", unit: "m2" | "km" | "m" | "kg" | "percent" }`) to `FieldFormatRegistry`/`applyFormatSpec`, so apps showing a value-with-unit on a detail page (e.g. `58 m²`) can declare `field.renderer` instead of hand-rolling an i18next `{{value}} m²` template. CLDR-sanctioned units (`km`/`m`/`kg`/`percent`) render locale-correctly via `Intl.NumberFormat({ style: "unit" })`; `m2` has no sanctioned ECMA-402 unit (`square-meter` throws `RangeError`), so it renders as a locale-formatted number with a literal `m²` suffix instead.

  `RenderField`'s readOnly + declared-`renderer` path (`FieldRendererOutput`) now also defaults `locale` to the app's `LocaleProvider` locale when the `FormatSpec` doesn't set its own — previously it silently fell back to the JS runtime's default locale for every locale-sensitive format (`timestamp`/`date`/`number`/`decimal`/`bigInt`/`unit`), not just the new one. An explicit `renderer.locale` still wins, same precedence as `dateLocale` vs. app-locale elsewhere in the same component.

### Patch Changes

- Updated dependencies [4e72848]
  - @cosmicdrift/kumiko-headless@0.214.0
  - @cosmicdrift/kumiko-framework@0.214.0

## 0.213.0

### Patch Changes

- Updated dependencies [7ffd0f6]
- Updated dependencies [774ca7d]
  - @cosmicdrift/kumiko-framework@0.213.0
  - @cosmicdrift/kumiko-headless@0.213.0

## 0.212.0

### Minor Changes

- 35b0005: `RowActionNavigate` (rowActions on entityList/projectionList, and header actions on projectionDetail) can now target an entity instead of a screen id: set `entity: "<entityName>"` instead of `screen`. The boot validator resolves it against the screen that declares `detailFor: "<entityName>"` (in any feature), the same way hand-written `nav.navigate({ entity, id })` calls already resolve via `resolveTarget`. `screen` and `entity` are mutually exclusive; `projectionList`/`projectionDetail` entity-targets require an explicit `entityId` field name since those rows have no guaranteed `id` field.

### Patch Changes

- Updated dependencies [35b0005]
- Updated dependencies [d006e42]
- Updated dependencies [28fc80a]
  - @cosmicdrift/kumiko-framework@0.212.0
  - @cosmicdrift/kumiko-headless@0.212.0

## 0.211.0

### Patch Changes

- Updated dependencies [f38784b]
  - @cosmicdrift/kumiko-framework@0.211.0
  - @cosmicdrift/kumiko-headless@0.211.0

## 0.210.0

### Minor Changes

- 8b4467d: `projectionDetail`'s `hideActions: true` (0.209.0) hid RenderEdit's entire footer, including the screen's own declared `actions` — a screen that set `hideActions` to lose its Cancel button silently lost its header actions along with it (e.g. `RowActionNavigate` buttons opening related records).

  `projectionDetail` has no write path, so there's nothing for a Cancel button to discard: RenderEdit's `onCancel` is no longer wired up for this screen type at all, regardless of `listScreenId`. Back-navigation continues to work via the breadcrumb, which already resolved `listScreenId` independently. Declared `actions` now always render.

  **If you're on 0.209.0 and this affects you:**

  - Every existing `projectionDetail` screen with `listScreenId` set now renders without a Cancel button by default — that button used to show unless you opted out.
  - `hideActions` is removed from `ProjectionDetailScreenDefinition` entirely (it only ever shipped in 0.209.0, with the bundled sessions feature as its only consumer). Delete it from any screen definition that still sets it — it no longer exists on the type. `RenderEdit`'s own `hideActions` prop (for hosts driving their own action bar directly) is unrelated and unchanged.

### Patch Changes

- Updated dependencies [f2e6862]
- Updated dependencies [8b4467d]
- Updated dependencies [1ba89fb]
- Updated dependencies [d85987c]
- Updated dependencies [db14e69]
  - @cosmicdrift/kumiko-framework@0.210.0
  - @cosmicdrift/kumiko-headless@0.210.0

## 0.209.1

### Patch Changes

- Updated dependencies [f387a20]
- Updated dependencies [2c05054]
  - @cosmicdrift/kumiko-framework@0.209.1
  - @cosmicdrift/kumiko-headless@0.209.1

## 0.209.0

### Patch Changes

- Updated dependencies [f707d1b]
- Updated dependencies [49662ef]
- Updated dependencies [12df48b]
- Updated dependencies [f86cf43]
- Updated dependencies [b9fdc41]
- Updated dependencies [92a5361]
  - @cosmicdrift/kumiko-framework@0.209.0
  - @cosmicdrift/kumiko-headless@0.209.0

## 0.208.3

### Patch Changes

- Updated dependencies [e595330]
- Updated dependencies [8087d17]
  - @cosmicdrift/kumiko-framework@0.208.3
  - @cosmicdrift/kumiko-headless@0.208.3

## 0.208.2

### Patch Changes

- 257e425: fw#2216: `ProjectionListBody` read `rowsQuery.data?.rows ?? []` and silently rendered an empty table for any query handler response that wasn't a `{ rows, nextCursor }` envelope — a bare array, HTTP 200, empty table, no error. This is exactly what hid the `/session-list` bug in #2216. The renderer now checks the resolved response's `rows` field and, when it isn't an array, renders an error banner naming the screen and query instead of falling through to an empty list.
  - @cosmicdrift/kumiko-framework@0.208.2
  - @cosmicdrift/kumiko-headless@0.208.2

## 0.208.1

### Patch Changes

- Updated dependencies [f538bc0]
  - @cosmicdrift/kumiko-framework@0.208.1
  - @cosmicdrift/kumiko-headless@0.208.1

## 0.208.0

### Minor Changes

- 025c5b9: Framework UI copy is English-only. German and Spanish live in `@cosmicdrift/kumiko-locale-de` / `-es`. Apps that want those languages mount `localeDe()` + `localeDeClient()` (or the es equivalents). Without a locale package, framework screens and auth/GDPR mails render in English.

### Patch Changes

- eff2d71: `LanguageSwitcher` now resolves its `aria-label` and `title` from the `kumiko.nav.language` translation key instead of hardcoding the German string "Sprache", so the trigger's accessible name follows the active locale; this only works because `createKumikoApp` mounts `kumikoDefaultTranslations` as the last fallback into `LocaleProvider`, which the switcher relies on to resolve the key.
- Updated dependencies [025c5b9]
  - @cosmicdrift/kumiko-framework@0.208.0
  - @cosmicdrift/kumiko-headless@0.208.0

## 0.207.0

### Minor Changes

- dec6fd7: Spanish (`es`) is now a first-class locale across the framework's own UI. Every translation table ships a third locale: the renderer defaults (save/cancel/delete, empty states, pagination, validation messages), the complete email-password login and MFA flows, and every bundled feature's screens, nav entries and field labels. Previously a Spanish-speaking user resolved to `es` through `navigator.language` and then fell through to the hardcoded `en` fallback, so the entire product read English no matter what the language switcher offered.

  The per-file `LocalizedString` type now requires `es` alongside `de` and `en`, so a table cannot ship half-translated: the compiler rejects a missing locale rather than letting the bundle builder emit `undefined`. `LanguageSwitcher` no longer hardcodes the German string "Sprache" as its `aria-label` and `title`; it resolves `kumiko.nav.language` instead, so screen readers announce the control in the active language. The `kumiko new app` scaffold emits all three locales, so newly generated apps start out multilingual.

  Apps are not forced to follow. The boot validator's completeness gate still requires only `de` and `en`, so an app that translates its own features into those two keeps booting unchanged, and any locale an app registers through `r.translations` continues to merge in without needing an entry in a framework list.

### Patch Changes

- @cosmicdrift/kumiko-framework@0.207.0
- @cosmicdrift/kumiko-headless@0.207.0

## 0.206.0

### Minor Changes

- d60cb15: A row click on an `entityList` now defaults to the entity's declared detail screen (`detailFor`, fw#2163) when one exists — no `rowClick: true` rowAction needed. Precedence: an explicit `rowClick: true` navigate action still wins first, then the `detailFor` screen, then the app-wide `onRowClick` option (`createKumikoApp`), then the previous entityEdit-search fallback. Apps that never declare `detailFor` see no change. `projectionList` is unaffected (it has no resolvable entity).

  Also fixes `resolveTarget`'s `{ entity, id }` navigation target (used by this default and by `relatedList` row clicks): it produced a fully-qualified `screenId` instead of the short form the router expects, so a resolved detail-screen navigation silently landed on the app's fallback screen instead. Screen short ids are boot-validated unique app-wide, so the short form alone is unambiguous.

  `projectionList`'s "at most one `rowClick: true` rowAction" boot check (previously `entityList`-only) now also runs for `projectionList` screens.

### Patch Changes

- Updated dependencies [d60cb15]
  - @cosmicdrift/kumiko-framework@0.206.0
  - @cosmicdrift/kumiko-headless@0.206.0

## 0.205.0

### Patch Changes

- Updated dependencies [0aeb168]
- Updated dependencies [6e7f20b]
  - @cosmicdrift/kumiko-headless@0.205.0
  - @cosmicdrift/kumiko-framework@0.205.0

## 0.204.1

### Patch Changes

- @cosmicdrift/kumiko-framework@0.204.1
- @cosmicdrift/kumiko-headless@0.204.1

## 0.204.0

### Minor Changes

- 0d53fbd: `projectionDetail` screens can now declare a `relatedList` section (`layout.sections[]`, `kind: "relatedList"`) — a read-only list of related records that runs its own query, independent of the screen's own detail query. Fields: `title`, `query` (fully qualified QN, same paged envelope as `projectionList.query`: `{ rows, nextCursor, total? }`), `columns` (`ListColumnSpec[]`), optional `parentParam` (query-payload key the shown record's id is passed under, default `"id"`), optional `pageSize`, and optional `rowClick: { entity, idColumn? }`. A row click resolves its navigation target via `detailFor` (same lookup `resolveTarget` already uses for `ObjectTarget` navigation) — no `screenId` is named on the section itself.

  The boot-validator rejects: an empty/non-string `query`; a `rowClick.entity` with no screen anywhere declaring `detailFor` for that entity (error names the missing `detailFor` the same way `nav.ts`'s `resolveTarget` does); and a `relatedList` section inside a `mode: "wizard"` layout (a read-only list has no place in a stepped form). Extension sections remain rejected on `projectionDetail`, unchanged; `entityEdit`/`configEdit`/`actionForm` do not gain `relatedList` support.

  The renderer's `RelatedListSection` component (`@cosmicdrift/kumiko-renderer`, also usable standalone) fetches via the section's own query and renders through `RenderList` with no toolbar, search, sort, or pagination controls — deliberately out of scope for this section type. `@cosmicdrift/kumiko-headless`'s `EditSectionViewModel` gains the matching `EditRelatedListSectionViewModel` variant so `computeEditViewModel` can pass the section through to the renderer unresolved (the section runs its own query at render time, not at view-model-build time).

### Patch Changes

- Updated dependencies [0d53fbd]
  - @cosmicdrift/kumiko-framework@0.204.0
  - @cosmicdrift/kumiko-headless@0.204.0

## 0.203.0

### Minor Changes

- 29e46a9: Screens can now declare `detailFor: "<entity>"` on `ScreenDefinition` to mark themselves as the detail view for that entity. A new boot-validator rule (`validateDetailForScreens`) rejects two screens declaring the same `detailFor` entity, and rejects a `detailFor` naming an entity no feature registers — apps that end up with either of those (e.g. after a rename) now fail at boot instead of silently misbehaving. Navigation targets can now be an `ObjectTarget` (`{ entity, id, workspaceId? }`) in addition to the existing `ScreenTarget` (`{ screenId, entityId?, workspaceId? }`) — `NavTarget` (exported from `@cosmicdrift/kumiko-renderer`) is now the union of both. The new `resolveTarget(features, target)` turns an `ObjectTarget` into a `ScreenTarget` by finding the screen whose `detailFor` matches, and throws if none exists. `useBrowserNavApi` resolves `ObjectTarget`s before building any path; callers that want `navigate`/`replace`/`hrefFor` to accept `ObjectTarget`s must pass the new `features` option (the app's `FeatureSchema[]`). Existing `ScreenTarget`-only call sites are unaffected. `formatPath` is now typed to accept `ScreenTarget` only — it never handled an `ObjectTarget`, so this is a type-only tightening.

  `projectionList` screens now wire search/sort/pagination state into their bound query the same way `entityList` screens do. `screen.searchable`, `screen.sortable` and `screen.paginated` are derived by `buildAppSchema` from the query handler's Zod schema (presence of `search`, `sort`, and `cursor`/`offset` params respectively) instead of being author-set — a hand-authored `sortable` or `paginated` on a `projectionList` screen now **fails boot** (`"sortable is derived from the query's Zod schema, don't set it"`), and `defaultSort` is now required as soon as search or sort is active. `searchable: true`/`false` set explicitly on the screen still wins over the derived default, and is still boot-validated against the schema as before. On the renderer side, `ProjectionListBody` now drives the URL-backed search box, sort headers and (pages-mode) pager into the query payload through the extracted `buildListQueryPayload` helper (also exported, and now shared with `EntityListBody` instead of each having its own inline payload construction) — previously a `projectionList` screen's query always received `{}` and ignored `searchable`/`defaultSort` at render time. Apps whose query handler accepts `sort`/`cursor`/`offset` params will start receiving those params on every request; handlers that don't inspect extra payload keys are unaffected.

- 437d3fb: `projectionDetail` screens can now declare header action buttons via a new optional `actions: readonly RowAction[]` field, reusing `RowAction` from `entityList`/`projectionList` — the screen's single displayed record stands in for the "row", so `pick`/`map` payload extraction, `visible`, `confirm`/`confirmLabel` and `style` keep their existing meaning. `rowClick` has no target on a detail screen (there is no row to click) and is rejected at boot with the screen QN and action id in the error. The existing rowActions/toolbarActions boot checks (navigate-target exists in some feature, writeHandler QN is registered, `params` only on targets that read it) now also cover `projectionDetail.actions`.

  When `screen.detailFor` names an entity, and some mounted feature (searched cross-feature via the app's full feature list, not just the projectionDetail's own feature) declares an `entityEdit` screen for that entity that the current user's roles can access, a default "Edit" action (`id: "edit"`) is prepended to the header actions automatically, navigating to that screen with the displayed record's id. A screen that declares its own action with `id: "edit"` in `actions` suppresses the default — the declared one wins, with no separate opt-out flag.

  `RenderEdit` (renderer) gains a new optional `actions?: readonly RenderEditAction[]` prop, rendered in the same header action-bar region as the existing copy-link/delete/cancel/save controls (before them, in array order) — no new action-bar region was added. Each action's `confirm`/`confirmLabel`/`style: "danger"` drive the same confirm-dialog behavior as `RowActionWriteHandler`. A declared navigate action without an explicit `entityId`, targeting an `entityEdit` screen for the `detailFor` entity, auto-fills the shown record's id so the target opens that record instead of a blank create-form — the same convention entityList/projectionList row actions already follow. When a header action's `onPress` throws, the error surfaces in the form's existing error banner region, not inside the action button row.

### Patch Changes

- Updated dependencies [29e46a9]
- Updated dependencies [437d3fb]
- Updated dependencies [75a8fd7]
  - @cosmicdrift/kumiko-framework@0.203.0
  - @cosmicdrift/kumiko-headless@0.203.0

## 0.202.0

### Patch Changes

- Updated dependencies [b1e2e56]
- Updated dependencies [e984211]
- Updated dependencies [9d350a6]
- Updated dependencies [d41d75c]
- Updated dependencies [40f9cfd]
  - @cosmicdrift/kumiko-framework@0.202.0
  - @cosmicdrift/kumiko-headless@0.202.0

## 0.201.0

### Minor Changes

- eb660d4: `RenderEdit`'s `onChange` now reports a `submitting` flag alongside `values`/`changes`/`dirty`/`valid`, so a host driving its own action bar via `hideActions` can mirror the in-flight submit state.

### Patch Changes

- Updated dependencies [4783532]
- Updated dependencies [0904138]
- Updated dependencies [aa3f669]
- Updated dependencies [7d75f1b]
  - @cosmicdrift/kumiko-headless@0.201.0
  - @cosmicdrift/kumiko-framework@0.201.0

## 0.200.1

### Patch Changes

- @cosmicdrift/kumiko-framework@0.200.1
- @cosmicdrift/kumiko-headless@0.200.1

## 0.200.0

### Patch Changes

- @cosmicdrift/kumiko-framework@0.200.0
- @cosmicdrift/kumiko-headless@0.200.0

## 0.199.2

### Patch Changes

- @cosmicdrift/kumiko-framework@0.199.2
- @cosmicdrift/kumiko-headless@0.199.2

## 0.199.1

### Patch Changes

- Updated dependencies [8e7b495]
  - @cosmicdrift/kumiko-framework@0.199.1
  - @cosmicdrift/kumiko-headless@0.199.1

## 0.199.0

### Minor Changes

- 3252009: `synthesizeActionFormEntity` and `synthesizeActionFormScreen` are now public API, so apps can render an `actionForm` screen through `RenderEdit` in their own layout (e.g. embedded in a drawer) instead of duplicating the shim.

### Patch Changes

- df2db70: The client `AppSchema` now carries `FeatureSchema.searchAdapterMissing`, set from the same `context.searchAdapter` presence check that already powers #2051's boot warning. `kumiko-screen.tsx`'s `entityList` search box is gated on it: when the server has no `SearchAdapter` wired, the box no longer renders at all, instead of rendering and then 422'ing on the first query (`search_adapter_not_wired`, #2032). Scoped to `entityList` screens only, matching #2051's own boot-check scope — `projectionList` screens are unaffected. Non-breaking: the flag defaults to "not missing" wherever a schema doesn't flow through `buildAppSchema()` (hand-authored fixtures, legacy `toAppSchema()`), preserving today's render behavior.
- Updated dependencies [7dd7d05]
- Updated dependencies [df2db70]
- Updated dependencies [8485e63]
  - @cosmicdrift/kumiko-framework@0.199.0
  - @cosmicdrift/kumiko-headless@0.199.0

## 0.198.0

### Patch Changes

- b925dea: Fixes four bugs surfaced in code review. `RenderEdit`'s `scopeFieldNames` now falls back to unscoped (`undefined`) validation instead of an empty array when a `fields` filter matches no known schema field, closing a path where validation was silently bypassed. The single-draft-candidate resume banner now uses its own `kumiko.form.draft.resume-single` copy (and the "start new" action its own `kumiko.form.draft.start-new` key) instead of falling back to raw i18n keys. `embedded-list-field`'s money-cell paste parser is now locale-aware (treats the last `,`/`.` as the decimal separator, strips thousands separators) and leaves a cell unchanged instead of silently clearing it when pasted text isn't parseable. Singleton `entityEdit` screens (`EntityEditSingletonBody`) now refetch/refresh their underlying query after a successful create, update, or delete, instead of leaving the form stuck because `navigateToList()` is a no-op without a wrapping `entityList` screen.
- Updated dependencies [f2ebb71]
- Updated dependencies [b925dea]
- Updated dependencies [89ebe92]
- Updated dependencies [e3504b5]
- Updated dependencies [72eae1d]
  - @cosmicdrift/kumiko-headless@0.198.0
  - @cosmicdrift/kumiko-framework@0.198.0

## 0.197.1

### Patch Changes

- e8f87fe: Two form-rendering rhythm fixes, both measured in a live DOM:

  - `RenderEdit`'s field grid claimed a full grid row for every field, including fields hidden via `visible: false` (whose `RenderField` renders `null`). A form with several hidden fields in a row left visible empty gaps in the grid. `GridCellForField` now bails out before rendering the `GridCell` when the field isn't visible.
  - `DefaultForm`'s bare branch (`BareFormProvider`, used by `AuthCard` and any consumer embedding a form without its own card) stacked `<section>`s with no divider between them, so a section boundary looked like a layout gap rather than structure. It now carries the same `[&>section:not(:first-child)]:border-t` rule as the carded branch. Flat-field forms (e.g. the auth screens, which render `Field`/`Banner`/`Button` directly with no `<section>`) are unaffected — verified across all `AuthCard` consumers in this repo.

- d35b183: `Pager` (used by every `DataTable` with `pagination="pages"`) rendered its status line ("X – Y of Z") and its Previous/Next/Page aria-labels as hardcoded English literals instead of going through `t(...)`. Non-English apps now saw untranslated pagination text and screen readers announced it in English regardless of locale. All four now resolve through the renderer's translation layer (`kumiko.pager.status`, `kumiko.pager.previousPage`, `kumiko.pager.nextPage`, `kumiko.pager.page`), with the existing English text kept as the framework default so consumers without overrides are unaffected.
- Updated dependencies [a8e33c8]
- Updated dependencies [66c1283]
  - @cosmicdrift/kumiko-framework@0.197.1
  - @cosmicdrift/kumiko-headless@0.197.1

## 0.197.0

### Patch Changes

- 28adff7: Fixes a crash: `useForm()` (used by `RenderEdit` and every other form consumer) called `useDispatcher()` unconditionally on every mount, throwing if no `<DispatcherProvider>` was mounted above it — even for forms that never write, or that pass an explicit `submit.dispatcher`. It now uses the optional variant; `SubmitConfig.dispatcher` is optional and `submit()` throws only when it's actually about to dispatch a write with no dispatcher available.
- Updated dependencies [5eb959a]
- Updated dependencies [28adff7]
  - @cosmicdrift/kumiko-headless@0.197.0
  - @cosmicdrift/kumiko-framework@0.197.0

## 0.196.1

### Patch Changes

- @cosmicdrift/kumiko-framework@0.196.1
- @cosmicdrift/kumiko-headless@0.196.1

## 0.196.0

### Minor Changes

- 12ba677: `SectionProps.hidden` was documented as a released field (0.193.0 changelog), but no longer exists on the type: it was replaced by a dedicated `WizardStepGroup` primitive that owns the mount-but-hidden semantics for wizard steps (a hidden step stays mounted so its form state and any extension section's submit registration survive navigating away, instead of being lost on remount). This changeset only documents that migration; `WizardStepGroup` already shipped.

  A consumer that set `hidden` directly on `Section` should move that usage to `WizardStepGroup`'s own `hidden` prop instead.

### Patch Changes

- c4161d8: `entityList` and projection-list row-actions and toolbar-actions with `kind: "writeHandler"` (default) now refetch the rows query after a successful `dispatcher.write()`. Previously, a row/toolbar action that writes successfully but stays on the page (no `navigate` target) left the list showing stale data — the write went through, the projection updated, but nothing re-ran the rows query. Actions with a `navigate` target hid the bug because the screen remount reloaded everything. A failed write still does not refetch.
  - @cosmicdrift/kumiko-framework@0.196.0
  - @cosmicdrift/kumiko-headless@0.196.0

## 0.195.0

### Minor Changes

- 49538eb: **Breaking:** `ContentEditorProps` gains a required `id: string` — every registered content editor (`TextareaContentEditor`, `PlainContentEditor`, `RichContentEditor`/`TiptapEditor`) now renders it onto its own focusable root element instead of the fallback textarea's fixed `CONTENT_EDITOR_ELEMENT_ID`. A custom-registered content editor component now needs to accept and use this `id` prop; consumers that don't touch the DOM id directly are unaffected. Previously, a `Field` wrapping a registered "rich"/"plain" editor pointed its `htmlFor` at that fixed id, which only the never-mounted textarea fallback actually used — the label was disconnected from the real input as soon as a collection declared `contentFormat: "rich"` or `"plain"`.

  `template-resolver`'s `TextBlockEditor` now generates a per-instance id via `useId()` and passes it to both the `Field` and the `ContentEditor`, so the label stays correctly associated and two editors mounted on the same page no longer collide on a shared DOM id. `CONTENT_EDITOR_ELEMENT_ID` stays exported as a default value for callers that don't need their own generated id.

### Patch Changes

- 49538eb: `entityEdit` create screens with `redirect` set now carry the newly created record's id along as the target screen's `entityId`, instead of dropping it. Previously, a redirect to an entity-scoped screen (e.g. a detail/update view) landed there with no `entityId`, silently rendering an empty create form instead of the just-created record. `extractCreatedId` (already used by `ReferenceCreateDialog`) is now exported and reused here to read the id off the write handler's success payload.
- 49538eb: Two `RenderEdit` fixes:

  - `RenderEdit`'s wizard draft-save/restore feature (`layout.draft: true`) no longer assumes a dispatcher is present — it now reads the dispatcher via `useOptionalDispatcher()` instead of the throwing `useDispatcher()`, and simply stays off when no dispatcher is available instead of crashing. `RenderEdit` still requires a `DispatcherProvider` for submission itself (via the shared `useForm` hook), so mounting it in a fully provider-less tree — Storybook, consumer tests without a wrapper — is not yet supported; tracked separately in framework#1999.
  - The wizard draft flow no longer calls bare `crypto.randomUUID()` to mint a draft id — that API is missing in non-secure contexts (`http://` on a LAN IP) and in React Native/Hermes without a polyfill, both of which `packages/renderer` must stay compatible with. A new local `mintDraftId()` helper guards for `crypto.randomUUID`'s availability and falls back to a `Math.random()`-based id, mirroring the existing `generateRequestId` guard in `packages/dispatcher-live`.

- Updated dependencies [49538eb]
  - @cosmicdrift/kumiko-framework@0.195.0
  - @cosmicdrift/kumiko-headless@0.195.0

## 0.194.0

### Minor Changes

- 04f7a96: `ImageFieldDef` accepts `capture?: "environment" | "user"`, forwarded to the file input's `capture` attribute so a phone opens the camera instead of the file picker. Omitted by default, so existing image fields are unchanged.

  Not added to `ImagesFieldDef`: multi-image fields still have no widget (they render an "unsupported" banner), and a flag no renderer reads is the dead-flag state `thumbnails` was just removed for.

### Patch Changes

- 52b0ba6: Renamed the i18n key `kumiko.widget.stepBar.done` to `kumiko.widget.step-bar.done` (all other widget keys are kebab-case) and moved it from the wizard section to the widgets section in both the `de` and `en` blocks, next to the other `kumiko.widget.*` keys. `StepBar`'s screen-reader "Done" label now reads from the renamed key.

  If an app overrides this specific key via `clientFeatures.translations`, update the key name — the old key is no longer read and its override would silently stop applying.

- 52b0ba6: `RenderEdit`'s `onControlsReady` effect is now declared before its `onChange` effect, so an `onChange` fired on mount always sees `controls !== undefined` — an initial value that derives dependent fields on mount (e.g. VIN-decode) previously needed a second keystroke before `controls.patch` was available.

  Also: a draft-save key longer than the server's 256-char limit (`draftKeySchema.max`) is now caught client-side with a console warning and the save is skipped, instead of firing the write and losing it silently — the user would previously only notice on resume, with nothing to resume.

- Updated dependencies [52b0ba6]
- Updated dependencies [04f7a96]
  - @cosmicdrift/kumiko-framework@0.194.0
  - @cosmicdrift/kumiko-headless@0.194.0

## 0.193.1

### Patch Changes

- @cosmicdrift/kumiko-framework@0.193.1
- @cosmicdrift/kumiko-headless@0.193.1

## 0.193.0

### Minor Changes

- 181003b: Image fields declare named derived versions: `createImageField({ variants: { profile: { fit: "cover", size: { width: 512, height: 512 }, format: "webp" } } })`. The specs are boot-validated, and `GET /api/files/:id/variant/:name` serves them behind the same tenant + access guard as the download — a request carries only a NAME, never a spec, so no caller can drive an arbitrary render. The edit-form preview loads the first declared variant instead of the original.

  BREAKING: `ImageFieldDef.thumbnails` / `ImagesFieldDef.thumbnails` are removed. The flag was never read by anything; `variants` is what it pointed at.

- 17d437d: `RenderEdit` gained an optional `hideActions?: boolean` prop that renders the fields without its own action bar (save, cancel, delete, copy-link), for hosts that put those controls into their own chrome — a drawer footer, a wizard shell.

  `RenderEditControls` (handed to `onControlsReady`) gained a `submit: () => Promise<void>` method that runs the same pipeline the built-in save button runs — validation, `customSubmit`/`writeCommand`, extension-section persistence, draft discard, state rebase — but without the button's unchanged-form guard, so a host can drive the write on a pre-filled, untouched form.

### Patch Changes

- eb4da66: `InputProps` (kind: "number") gained an optional `step?: number | "any"` field, forwarded to the native `<input step>` — set it to `"any"` to disable the browser's stepMismatch constraint on decimal fields (integer fields can leave it unset).

  `SectionProps` gained an optional `hidden?: boolean` field. A hidden section stays mounted instead of being unmounted, so wizard steps that navigate away keep their form state (and any extension section's submit registration) intact instead of losing it on remount.

- Updated dependencies [eb4da66]
- Updated dependencies [181003b]
- Updated dependencies [9100e19]
  - @cosmicdrift/kumiko-headless@0.193.0
  - @cosmicdrift/kumiko-framework@0.193.0

## 0.192.0

### Patch Changes

- @cosmicdrift/kumiko-framework@0.192.0
- @cosmicdrift/kumiko-headless@0.192.0

## 0.191.0

### Minor Changes

- b156334: The wizard chrome (`RenderEdit` with `layout.mode: "wizard"`) now renders a step overview above the form instead of just "Step X of Y": numbered chips for every section, the current one highlighted, done ones showing a checkmark. Added the `StepBar` primitive (`CorePrimitives.StepBar`, optional like `Progress`) and its default web implementation (`@cosmicdrift/kumiko-renderer-web`'s `StepBar` widget). On narrow viewports the chip row hides in favor of the previous compact "Step X of Y · &lt;title&gt;" label — both the chrome and the widget stay backward compatible when a custom `PrimitivesRegistry` doesn't supply `StepBar`.

  **Breaking for E2E tests against `render-edit-wizard-step-label`:** that testid is reused for the narrow-viewport compact label, but its text changed from `"Step X of Y"` to `"Step X of Y · <title>"` and it's now hidden above the `sm` breakpoint (the chip row takes over there). A consumer's own E2E suite asserting `toHaveText("Step 1 of 3")` or `toBeVisible()` on desktop against this testid needs to update — either match the new `· <title>` suffix and assert on a narrow viewport, or switch desktop assertions to `render-edit-wizard-steps-step-N`.

### Patch Changes

- @cosmicdrift/kumiko-framework@0.191.0
- @cosmicdrift/kumiko-headless@0.191.0

## 0.190.0

### Patch Changes

- @cosmicdrift/kumiko-framework@0.190.0
- @cosmicdrift/kumiko-headless@0.190.0

## 0.189.0

### Minor Changes

- 833c4f7: `redirect` (actionForm, entityEdit) and `cancelTarget` (actionForm) now also accept a fully-qualified cross-feature screen QN (`<feature>:screen:<id>`), in addition to the existing same-feature short screen-ID. Boot-validator resolves the QN directly against all registered screens; the renderer strips it to the short id before navigating, since the runtime router already resolves bare short ids app-wide. Short IDs keep their unchanged same-feature behavior (kumiko-framework#1946).
- 8226c65: Fix: `controls.patch()` (the `onControlsReady`-exposed API, and extension sections such as VIN-decode) now triggers a debounced draft save, matching `handleWizardNext`/`handleWizardBack`. Previously a `patch()` on the last wizard step, or on a step abandoned without Next/Back, was silently lost on resume — forcing e.g. a repeat of a paid VIN-decode round-trip (#1908). Bursts of `patch()` calls (e.g. an `onChange` fan-out) collapse into a single save via a 500ms trailing-edge debounce, cleared on unmount and on `discardDraft()` to avoid resurrecting a just-discarded draft.

### Patch Changes

- 321b375: `entityEdit` screens now support `redirect?: string`, mirroring `actionForm`'s field: navigate to this same-feature screen ID after a successful save (create or update) instead of the default "back to the entity's list" target. Boot-validator checks the ID resolves to a registered screen, same as `actionForm.redirect`. Delete is unaffected — it still always navigates to the list.
- d0f03f9: `entityEdit` screens now support `singleton: true` for entities with exactly one record per tenant (organization, settings, tenant profile). A call without an `entityId` resolves the existing record via `<entity>:list` (limit 1) and renders the update branch with prefill on a hit, instead of always rendering an empty create form — so a declarative nav entry can point straight at a singleton edit screen without a wrapping entityList-with-one-row workaround. The create branch (and `allowCreate: false`) still applies when the table is empty.
- 5137ce5: The auto-wired `entityEdit` path now has operable widgets for `multiSelect` (combobox), `decimal`/`bigInt` (number input), `tz` (IANA zone picker), and `longText` (always a textarea). `jsonb`, `embedded` (non-list), `files`, and `images` still render read-only — they stay unsupported on this path — but a statically `required: true` field of one of those types now throws a descriptive boot-time error instead of silently rendering an unfillable form.
- cac0d04: `Form`'s new `stickyActions` prop pins the actions footer to the viewport bottom on narrow screens (`<640px`) instead of normal document flow, so a virtual keyboard shrinking the viewport can no longer push it out of reach. `RenderEdit` sets it automatically for wizard-mode screens. The default HTML shell's viewport meta also gains `interactive-widget=resizes-content`, so a real mobile keyboard shrinks the layout viewport (which the fixed footer anchors to) instead of only the visual viewport.
- Updated dependencies [64c5f92]
- Updated dependencies [321b375]
- Updated dependencies [5137ce5]
- Updated dependencies [833c4f7]
  - @cosmicdrift/kumiko-framework@0.189.0
  - @cosmicdrift/kumiko-headless@0.189.0

## 0.188.0

### Minor Changes

- 0920a90: Fix: two parallel create sessions on the same wizard screen no longer collapse onto the same `draftKey` and silently overwrite each other (#1908). `RenderEdit` now mints a client-side `draftId` (UUID) on the first step change in create-mode and persists it via the new `DraftStorage` context (`@cosmicdrift/kumiko-renderer-web` supplies a `sessionStorage`-backed default, `createBrowserDraftStorage`). If no `draftId` survived (new tab, cleared storage), `RenderEdit` falls back to `form-draft:query:list` and either auto-adopts a single open draft or shows a picker for multiple. Edit-mode `draftKey` (`${screenId}:${entityId}`) is unchanged.
- a2d768f: Fix #1888: `ExtensionSectionProps` gains `values`, `patch`, and `validate`,
  mirroring the controlled-mode primitives from #1887. `RenderEdit` passes
  through its own form snapshot and controller functions, so an extension
  section mounted inside an `entityEdit` screen can read the host form's
  current values (e.g. for a review step) and write to it (e.g. a VIN-decode
  roundtrip that fills other fields) without a remount. All three are
  `undefined` outside entityEdit sections (list-header and dashboard mounts).
- fbe3723: Fix #1887: `RenderEdit` gains a controlled mode for callers that embed it
  directly (e.g. Solon), without going through an Extension section:

  - `onChange?: (state: { values, changes, dirty, valid }) => void` fires on
    every values-snapshot change. `changes` is the delta against the initial
    values (same semantics as `payloadMode: "changes"`), so a caller never
    overwrites unseen fields. `valid` is a dry-run `schema.safeParse`, so it
    never paints field errors into the UI.
  - `onControlsReady?: (controls: { patch, validate, getValues }) => void`
    fires once after mount and hands the caller `patch(partial)` to set
    values from outside without a remount, `validate()` to check without a
    write (reports field errors on the field itself, not a summary banner),
    and `getValues()`.

  Both props are optional and additive — without them, existing `RenderEdit`
  behavior is unchanged.

- 04d2f7b: Fix #1896: `RenderEdit` gains an optional `disabled?: boolean` prop that locks
  the whole form — every rendered field and the submit/wizard-next button go
  visibly inactive, and `handleSubmit` short-circuits so a native form submit
  (e.g. Enter key) can't sneak a write past the disabled button. For cases
  where input becomes moot, e.g. an editor pointing at an existing record
  instead of creating a new one.

  Extension sections are out of scope: RenderEdit has no way to force-disable
  an arbitrary registered component. Omitting the prop keeps existing
  behavior unchanged.

- aa39a95: Fix #1895: `RenderEdit` gains an optional `fields?: readonly string[]` prop to
  render only a subset of the layout's fields. Section order, title, and
  visibility still come from the layout — the caller only supplies a field-name
  list, not a duplicated layout shape. A section whose filtered field list ends
  up empty is dropped entirely rather than rendered empty.

  Submit validation is scoped to the same set: `SubmitConfig.validateScope` (new
  optional field on `@cosmicdrift/kumiko-headless`) restricts `submit()`'s
  internal `validate()` call to the given field names, so a schema-required
  field outside the `fields` filter can no longer block a submit the user has
  no way to fix.

  Both are additive and optional — without `fields`, existing `RenderEdit`
  behavior is unchanged.

- d1db0ae: `RenderEdit` renders wizard-mode screens (`layout.mode: "wizard"`) one section per step, with a progress indicator, Back/Next/Finish buttons, and per-step field validation instead of rendering all sections at once.

### Patch Changes

- b79e547: Fix #1923: money fields now round-trip correctly on the auto-wired
  entityEdit path. Create previously sent a bare number against the server's
  `{amount, currency}` schema, update rendered the rehydrated read value as
  `NaN`, and a naive fix would have been 100x off for zero-decimal currencies
  like JPY (minor vs. major units). `RenderField`'s money case now converts
  between `MoneyInput`'s minor-unit widget contract and the major-unit
  `{amount, currency}` payload/read shape via a shared `currencyDecimals`
  (moved to `kumiko-headless`), and `EditFieldViewModel` carries the field's
  resolved currency so the conversion has one source of truth.

  Money fields declared on a `configEdit`/`actionForm` screen (not entityEdit)
  still submit correctly: `ConfigEditBody`'s `customSubmit` unwraps the
  `{amount, currency}` payload back to a bare number before dispatching
  `config:write:set`, matching `ConfigKeyType`'s scalar-only contract.

- a9b8343: Wizard-mode `entityEdit`/`actionForm` screens with `layout.draft: true` now persist and resume in-progress state through the bundled `form-draft` feature: `RenderEdit` saves the current values + step on every Next/Back, restores them on mount (unless the user already started typing), and discards the draft after a successful submit. actionForm screens pick this up automatically since they render through the same wizard shim as entityEdit. The boot-validator now fails loud when a screen sets `draft: true` without `mode: "wizard"`, or when `form-draft` isn't mounted.
- Updated dependencies [2de7583]
- Updated dependencies [b79e547]
- Updated dependencies [aa39a95]
- Updated dependencies [e55c957]
- Updated dependencies [a9b8343]
- Updated dependencies [5ca5131]
  - @cosmicdrift/kumiko-headless@0.188.0
  - @cosmicdrift/kumiko-framework@0.188.0

## 0.187.0

### Minor Changes

- 3e36735: Fix #1861: `usePrimitives().DataTable` gains three composition hooks for
  apps that build the table directly (not via `RenderList`):

  - `ColumnRendererProps` gains an optional `onChange`, wired from a new
    `DataTableProps.onCellChange(rowId, field, value)` — a component
    column-renderer can now mutate a cell instead of only displaying it.
  - `ListColumnViewModel.highlighted` marks one column at runtime (e.g. the
    selected base-year column in a multi-year grid); `DataTable` renders its
    header and cells with a distinct background and `data-highlighted="true"`.
  - `DataTableProps.getRowTestId` / `getCellTestId` override the previously
    hardcoded `row-${id}` / `cell-${id}-${field}` test-id pattern.

### Patch Changes

- 1445686: DateField's placeholder now shows the locale's date format pattern (e.g. "TT.MM.JJJJ" in de, "MM/DD/YYYY" in en-US, "DD/MM/YYYY" in en-GB) instead of a hardcoded example date ("31.12.2026"), which read as an already-filled-in value and caused editors to skip the field. Fixes #1865.
- Updated dependencies [3e36735]
- Updated dependencies [1246ec0]
  - @cosmicdrift/kumiko-headless@0.187.0
  - @cosmicdrift/kumiko-framework@0.187.0

## 0.186.3

### Patch Changes

- 587f09d: Fix #1870: `FieldProps` and all `*Field` widgets (`SelectField`, `TextField`, `DateField`,
  `BooleanField`, `TextareaField`, `RangeField`, `FileField`, `NumberField`) gain a `hideLabel`
  prop that visually collapses the label to `sr-only` while keeping it associated via `htmlFor`.
  For table/grid columns where the header already carries the label.
  - @cosmicdrift/kumiko-framework@0.186.3
  - @cosmicdrift/kumiko-headless@0.186.3

## 0.186.2

### Patch Changes

- @cosmicdrift/kumiko-framework@0.186.2
- @cosmicdrift/kumiko-headless@0.186.2

## 0.186.1

### Patch Changes

- eb94d51: Fix #1834: `embedded` (non-list), `jsonb` and `multiSelect` fields without a dedicated
  widget no longer fall back to an editable text input — that fallback ran the value
  through `stringValue()` and saving the form overwrote the real data with the mangled
  string (`"[object Object]"`, `"a,b"`). They now render a read-only `Banner` instead.

  `BannerProps` gained an optional `id` so `<Field>`'s `<label htmlFor>` has a real target
  when it wraps a Banner instead of an input.

  `required: true` on one of these fields is currently a dead end (no widget to satisfy
  it) — the actual list/object editor is tracked separately in #1835.

- Updated dependencies [3790863]
  - @cosmicdrift/kumiko-headless@0.186.1
  - @cosmicdrift/kumiko-framework@0.186.1

## 0.186.0

### Patch Changes

- Updated dependencies [9aeb008]
  - @cosmicdrift/kumiko-framework@0.186.0
  - @cosmicdrift/kumiko-headless@0.186.0

## 0.185.0

### Minor Changes

- 0a059a0: `createEmbeddedListField()` now has an editable widget, so line-item forms (invoices, bookings, orders) can be declared instead of hand-built as a custom screen. The field type gains `select`/`reference` cell types, `minItems`/`maxItems` bounds, derived cells (`multiply`/`sum`/`subtract`), and column totals; the new `EmbeddedListInput` renders it as a controlled table/card with add/remove/duplicate/reorder, keyboard navigation, and paste-from-spreadsheet support (fw#1838).
- 6380447: `InfinityList` now subscribes to SSE events for the entity parsed from its `query` prop (same `<feature>:query:<entity>:<verb>` convention as `useQuery`'s `live` option) and refetches only the first page on any create/update/delete/restore event, merging the fresh rows in by `rowId` instead of collapsing the already-accumulated pages — a full reload would jump the scroll position. New `live` prop, default `true`. `entityFromQueryType` is now exported from `@cosmicdrift/kumiko-renderer` so `InfinityList` can reuse it instead of duplicating the parsing logic.

### Patch Changes

- 43e0291: Embedded-list widget follow-ups from #1838 review (fw#1839):

  - Keyboard focus after Tab/Enter-to-add-row now lands on the actual focusable control (date/timestamp/money/select/reference cells), not the non-focusable wrapper `div`; Enter on the last cell now also appends+focuses a new row, mirroring Tab.
  - Embedded-list money cells and the totals row use the entity's `defaultCurrency` instead of a hardcoded `"EUR"`.
  - Reference sub-fields inside an embedded field get the same boot-time target-entity/labelField/list-query-handler checks as top-level reference fields.
  - New declarative `totalsMatch` on `EmbeddedFieldDef` validates (client and server, via the same Zod schema) that the sum of a list subfield equals a sibling top-level money field, with boot-time checks that both fields exist and are money-typed.
  - New `"timestamp"` embedded-list cell type, end to end (types, schema validation, view-model, renderer primitives, `TimestampInput` in the web renderer).
  - Derived embedded-list cells (`field.derived`) are now re-validated server-side against a local mirror of the client's `computeDerivedCellValue`; an absent derived cell is never flagged as a mismatch against 0.

- Updated dependencies [0a059a0]
- Updated dependencies [43e0291]
- Updated dependencies [3d1a0dd]
- Updated dependencies [c57e2be]
- Updated dependencies [18c7fc1]
  - @cosmicdrift/kumiko-framework@0.185.0
  - @cosmicdrift/kumiko-headless@0.185.0

## 0.184.0

### Patch Changes

- @cosmicdrift/kumiko-framework@0.184.0
- @cosmicdrift/kumiko-headless@0.184.0

## 0.183.2

### Patch Changes

- Updated dependencies [92c7948]
  - @cosmicdrift/kumiko-framework@0.183.2
  - @cosmicdrift/kumiko-headless@0.183.2

## 0.183.1

### Patch Changes

- @cosmicdrift/kumiko-framework@0.183.1
- @cosmicdrift/kumiko-headless@0.183.1

## 0.183.0

### Minor Changes

- 08c5c8c: `ContentCollectionDefinition.variableSchema` now maps each variable name to an example value (e.g. `{ customerName: "Max Mustermann" }`) instead of an unused placeholder. The renderer gets `ContentPreview` + `substituteVariables`: a read-only render of the collection's registered editor with `{{name}}` replaced by its example value, same mechanic for every `contentFormat` since it reuses the very component the collection edits with. `template-resolver`'s content-collection editor gets a Preview toggle next to the content field.

### Patch Changes

- Updated dependencies [b54a9e0]
  - @cosmicdrift/kumiko-framework@0.183.0
  - @cosmicdrift/kumiko-headless@0.183.0

## 0.182.1

### Patch Changes

- Updated dependencies [958df88]
  - @cosmicdrift/kumiko-framework@0.182.1
  - @cosmicdrift/kumiko-headless@0.182.1

## 0.182.0

### Minor Changes

- 8a3b0a9: `r.contentCollection()` accepts a new `contentFormat: "plain" | "rich"` field. `ClientFeatureDefinition` gets a sixth registry, `contentEditors` — a `contentFormat → EditorComponent` map merged with the same last-wins semantics as `columnRenderers`. `createKumikoApp` mounts a `ContentEditorsProvider`; `useContentEditor(contentFormat)` resolves the registered component or falls back to a plain textarea, so a missing editor is never an empty panel. `template-resolver`'s content-collection editor now renders through this registry instead of a hardcoded textarea.
- 9c62bc8: `ContentCollectionDefinition` accepts a new `variableSchema` field — fixed variable names the app declares for a collection (e.g. an `ai-prompt` collection's `{customerName}`, `{orderId}`). The renderer gets `VariableChips`, an editor-agnostic chip bar that inserts `{{name}}` at the caret on click, and `renderer-web` gets `PlainContentEditor`, which pairs it with the existing textarea fallback. `template-resolver`'s client now registers `PlainContentEditor` under `contentEditors.plain` and passes the collection's variable names through, so AI-prompt and mail-html collections with `contentFormat: "plain"` get the chip bar without any app-side wiring.

### Patch Changes

- Updated dependencies [8a3b0a9]
- Updated dependencies [9344050]
- Updated dependencies [0a50d9c]
  - @cosmicdrift/kumiko-framework@0.182.0
  - @cosmicdrift/kumiko-headless@0.182.0

## 0.181.0

### Patch Changes

- Updated dependencies [fda4dc6]
- Updated dependencies [758cc7c]
  - @cosmicdrift/kumiko-framework@0.181.0
  - @cosmicdrift/kumiko-headless@0.181.0

## 0.180.0

### Patch Changes

- Updated dependencies [85102ca]
  - @cosmicdrift/kumiko-framework@0.180.0
  - @cosmicdrift/kumiko-headless@0.180.0

## 0.179.0

### Patch Changes

- @cosmicdrift/kumiko-framework@0.179.0
- @cosmicdrift/kumiko-headless@0.179.0

## 0.178.1

### Patch Changes

- Updated dependencies [9400ec1]
  - @cosmicdrift/kumiko-framework@0.178.1
  - @cosmicdrift/kumiko-headless@0.178.1

## 0.178.0

### Patch Changes

- Updated dependencies [52753b6]
  - @cosmicdrift/kumiko-framework@0.178.0
  - @cosmicdrift/kumiko-headless@0.178.0

## 0.177.0

### Patch Changes

- Updated dependencies [f49afdc]
  - @cosmicdrift/kumiko-framework@0.177.0
  - @cosmicdrift/kumiko-headless@0.177.0

## 0.176.2

### Patch Changes

- 63b6acf: PR-review fix batch (low-severity findings):

  - `FIELD_ICONS`/`NAV_ICONS` lookups now check `Object.hasOwn` — a `icon: "constructor"`/`"toString"` key no longer resolves through the prototype chain into a render crash.
  - `subjectRef` narrowed to `?: true` (no observed `false` usage) — matches the sibling `lookupable?: true` idiom.
  - `sse-broker`'s access-invalidation listener Set now documents its callback-reference dedup contract.
  - `date-parse.ts`'s `toIso` passes `calendarName: "never"` so a future non-ISO `PlainDate` can't leak a `[u-ca=...]` suffix onto the wire.
  - `runRunner` (gen-feature-screenshots) wipes each scenario's output dir before a fresh Playwright run — a renamed/removed scenario no longer leaves a stale preview behind.
  - `screenshots.ts`'s `axis()` throws instead of silently registering zero tests when an env filter matches nothing.
  - `run-prod-app`'s `extraRoutes` now mount before seeds/seed-migrations (previously after `entrypoint.start()`), matching the dev-server's ordering — a seed that dispatches through the Hono matcher no longer blocks a later `extraRoutes` route registration.
  - `job-runs-screen`'s job selector now resets payload/error/success state on job change, instead of validating stale payload text against the newly selected job's schema.
  - `render-field`'s create-then-refetch clears the stale search term first and logs (instead of swallowing) a refetch failure.
  - `purge-subject.ts`'s per-entity SELECT is now paged (batch 500, like `reindexEntity`) instead of pulling a whole tenant table into memory.
  - `login.write.ts`'s `gateResolveAuthUser`/`gateVerifyPassword` now share a narrowed `AuthenticatableUserRow` type — removes a redundant, differently-timed second `passwordHash` miss path.
  - `dispatch-shared.ts`'s `tenant:config:timezone` literal is now a named constant, with a new integration test booting the real `createTenantFeature()` to catch drift (previously only a standalone probe feature exercised it).
  - `NotifyOptions.recipientId`'s JSDoc now states it's ignored on the `to` path.
  - Test fixes: `access-roles`/`boot-validator` tests silence `console.warn` instead of letting it print during the run; `tz-resolution.integration.test.ts`'s third case sets its own tenant-config precondition instead of relying on test order; `jobs-catalog.integration.test.ts` now uses `setupTestStack` + real HTTP like its sibling suite instead of hand-rolled fetch helpers; a `styleguide`/`renderer` test-only `as unknown as` cast replaced with a typed optional + `delete`.

- Updated dependencies [63b6acf]
  - @cosmicdrift/kumiko-framework@0.176.2
  - @cosmicdrift/kumiko-headless@0.176.2

## 0.176.1

### Patch Changes

- @cosmicdrift/kumiko-framework@0.176.1
- @cosmicdrift/kumiko-headless@0.176.1

## 0.176.0

### Patch Changes

- Updated dependencies [90ceb78]
  - @cosmicdrift/kumiko-framework@0.176.0
  - @cosmicdrift/kumiko-headless@0.176.0

## 0.175.0

### Patch Changes

- @cosmicdrift/kumiko-framework@0.175.0
- @cosmicdrift/kumiko-headless@0.175.0

## 0.174.1

### Patch Changes

- de0da71: PR-review fix batch (careful-tier findings, batch 4):

  - `enrichWithReferences` (eagerload) computes each ref entity's PII/encrypted-field sets and KMS handle once per reference field instead of once per referenced row.
  - `event-store-executor-write`'s `runPreSave` now strips `id`/`version` from a preSave hook's return value before it's persisted — a hook that echoes them back could otherwise override the framework-minted `aggregateId`.
  - `subscription-tier-sync`'s webhook route no longer turns an already-committed write into `isSuccess: false` when the follow-up tier sync fails — Stripe/PayPal would otherwise retry an event whose primary effect already landed. The sync failure is now logged instead.
  - `revoke-all-for-user` hard-fails (instead of silently defaulting to `eventVersion: 1`) when `SESSION_REVOKED_EVENT_QN` isn't registered; the surrounding write transaction rolls the session-revoke back too.
  - `schema-builder`'s defaulted-select preprocessing now also maps `null` to the field default, matching the no-default branch's own "" → null normalization.
  - `watch-supervisor` no longer routes a projection-write failure (marking an account "watching") through the sync-error/backoff path — the watch itself is healthy.
  - `styleguide`'s inbox-messages query handler validates `cursor`/`limit` instead of accepting unbounded/negative values.
  - `backfill-changelogs --days` now rejects a non-numeric value instead of producing `Invalid time value`.
  - `seed-items` (showcase) probes via `{ limit: 1, totalCount: true }` instead of comparing `rows.length` against a page size that a future max-limit clamp could invalidate.
  - `gen-feature-screenshots`: sample screenshots keep their own preview label separate from the URL path segment, the SAMPLES_OUT default no longer escapes an explicit `SCREENSHOT_DIR`, and the summary log line now counts sample PNGs too.
  - `PII_USER_REFERENCE_NAME_HINTS` gained `createdby`/`updatedby`/`assigneeuserid`/`memberid` — the boot-validator's GDPR-hook-coverage guard previously missed those common FK-naming shapes.
  - `engine`'s public barrel now re-exports `userCanCreateFieldRow`/`normalizeAccessEntry` (already public in `ownership.ts`, just missing from the index).
  - Small dedup/doc fixes: `screenAccessAllows` (renderer/render-field), `fillClasses` (renderer-web layout shells), `fieldIconFor` (renderer-web primitives), `entity-table-meta`'s deprecated-alias error message, `schema-cli`'s `storeTable()` hint, the `guard-types-class-free` mutable-state regex (no longer flags readonly object/array literals), and an `InfiniteSentinel` LocaleProvider-requirement doc note.

- 50b7d0c: PR-review fix batch (deferred careful-tier findings):

  - `document-ingest-foundation`'s `fileRef.created` MSP now appends a `documentIngest.skipped` event (with a `reason`) instead of silently dropping oversized/unsupported-mime uploads — the previous behavior gave neither the user nor ops any way to tell "not supported" from "ingest broken".
  - `pii-retention` boot-validator: the `blockDelete`-without-`anonymize` warning now also fires for entities whose only subject binding is a `{ subjectRef: true }` FK (no annotated content) — it previously missed those entirely.
  - `warnOnUniqueAccessRoles` now scans config-key and entity/field access rules too (not just handlers), and is opt-in via `validateBoot(features, { warnOnUniqueAccessRoles: true })` / `createApp({ validateBootOptions })` instead of always-on — a role scoped to exactly one endpoint on purpose is the normal shape of fine-grained access, not always a typo.
  - `seedUser`/`seedUserWithPassword`/`seedAdmin` now reconcile `emailVerified: true` onto an already-seeded row (via a real `.updated` event) instead of only applying it on first insert — a persistent dev DB re-seeded with the flag previously stayed stuck unverified.
  - Dev-server scaffold (`bin/dev.ts`) now seeds the admin with `emailVerified: true` so a fresh `bun dev` doesn't immediately hit the `422 email_not_verified` login gate; the prod scaffold (`bin/main.ts`) is unchanged on purpose.
  - `EntityEditCreateBody`/`ActionFormBody` (renderer): a URL search-param no longer sets a value for a field the screen's layout doesn't render — it previously could inject an invisible, unvalidated value into a create-form submission.
  - `ReferenceCreateDialog`: a create-handler success with no `id` in the payload (custom create variant) now still closes the dialog and refetches the reference list, with a visible banner explaining the record couldn't be auto-selected — it previously returned silently, leaving the dialog open with no feedback.
  - Two `config`/`auth-mfa` KEK-rotation jobs' duplicated envelope-classification logic is now one shared `classifyStoredEnvelope` (`bundled-features/shared`).
  - `jobs` feature's "is this job manually triggerable" check is now one shared predicate instead of two independently-maintained copies (`catalog.query.ts`, `trigger.write.ts`).
  - `login-gates`/`document-ingest-foundation`/dev-server integration tests hardened against several fake-test / flaky-timing gaps found in review (exact payload assertions instead of `ok === false`, deterministic abort-timing instead of a race against a heartbeat timer, a single read-loop instead of a per-iteration `Promise.race` that could drop an SSE chunk).

- Updated dependencies [de0da71]
- Updated dependencies [f5da76a]
- Updated dependencies [50b7d0c]
  - @cosmicdrift/kumiko-framework@0.174.1
  - @cosmicdrift/kumiko-headless@0.174.1

## 0.174.0

### Patch Changes

- Updated dependencies [f4dc0d9]
- Updated dependencies [f4dc0d9]
- Updated dependencies [f4dc0d9]
- Updated dependencies [f4dc0d9]
- Updated dependencies [f4dc0d9]
- Updated dependencies [f4dc0d9]
- Updated dependencies [f4dc0d9]
  - @cosmicdrift/kumiko-framework@0.174.0
  - @cosmicdrift/kumiko-headless@0.174.0

## 0.173.1

### Patch Changes

- Updated dependencies [f23aa36]
- Updated dependencies [f23aa36]
  - @cosmicdrift/kumiko-framework@0.173.1
  - @cosmicdrift/kumiko-headless@0.173.1

## 0.173.0

### Minor Changes

- 20dfb78: Dedup and dead-code cleanup with two breaking removals:

  - `schedulerIdForJobName` is no longer exported from `@cosmicdrift/kumiko-framework/jobs` — it was only ever called internally by the job runner.
  - `ManifestFeature.changelog` is removed — the field was never populated by the manifest builder.
  - `ReferenceCreateDialogProps.translate` is removed from `@cosmicdrift/kumiko-renderer` — the dialog already resolves translations via `useTranslation()` internally, the prop was dead.

  `compareVersions`/`ChangelogEntry`/changelog parsing in `bin/commands/upgrade.ts` and `scripts/gen-migration-guide.ts` now import the shared implementation from `@cosmicdrift/kumiko-framework/engine` instead of duplicating it.

### Patch Changes

- Updated dependencies [20dfb78]
- Updated dependencies [ffce47c]
  - @cosmicdrift/kumiko-framework@0.173.0
  - @cosmicdrift/kumiko-headless@0.173.0

## 0.172.0

### Patch Changes

- Updated dependencies [1fcdfc5]
  - @cosmicdrift/kumiko-framework@0.172.0
  - @cosmicdrift/kumiko-headless@0.172.0

## 0.171.2

### Patch Changes

- @cosmicdrift/kumiko-framework@0.171.2
- @cosmicdrift/kumiko-headless@0.171.2

## 0.171.1

### Patch Changes

- ed45fb2: `InfiniteSentinel` only shows its "— End of list —" marker once a list has at least one full page of rows (default 20). A short list (a single page) now ends with no marker — the list visibly ends itself, the marker was just noise there (#1699).
- Updated dependencies [07b9c04]
- Updated dependencies [f8261c1]
- Updated dependencies [74a0fb3]
  - @cosmicdrift/kumiko-framework@0.171.1
  - @cosmicdrift/kumiko-headless@0.171.1

## 0.171.0

### Minor Changes

- 32123ff: `entityEdit`/`configEdit`/`actionForm`/`projectionDetail` screens can now set `layout.width` ("sm" | "3xl" | "4xl" | "full") to opt out of the hardcoded 3xl-centered form shell — useful for dense multi-column masks that previously left dead space on both sides (#1676). Unset stays "3xl" (unchanged default).
- 9cc21ed: `entityEdit` screens now support two declarative form-affordances that previously required custom JSX:

  - `EditFieldsSection.description` — an optional help text (i18n key or raw string) under a block heading, rendered through the same `subtitle` slot as `FormProps.subtitle`.
  - `EditFieldSpec.icon` — an optional prefix icon on `text`/`number` fields, resolved against a small `FIELD_ICONS` registry in `kumiko-renderer-web` (mail, lock, hash, search, user, phone, calendar, link, tag, building, globe, key, map-pin). Unknown keys fall back to no icon.

  Closes #1677.

- 3f926d4: Reference-field comboboxes now offer a "+ Create" footer that opens the referenced entity's create screen in a modal, selects the newly created record, and refreshes the option list — no more leaving the current form to create a missing referenced record first (#1681).

  Adds a new `Modal` core primitive (bare content shell for hosting self-contained forms in an overlay) and `AppFeaturesProvider`/`useAppFeatures` for cross-feature schema access.

### Patch Changes

- 7ed113b: `hasEditableSection` now also respects field-level `visible`, so a visible section whose only editable field is hidden by a field-level `FieldCondition` no longer shows a Save button over zero visible editable fields.
- d125a49: Fix `navigate` rowAction `params` being silently ignored on `entityEdit`-create targets (#1680). `RowActionNavigate.params` was documented as pre-filling both `actionForm` and `entityEdit` create screens, but the renderer's `EntityEditCreateBody` never read `nav.searchParams` — only `ActionFormBody` did. A rowAction like "create contract" navigating from a unit row with `params: { map: { unitId: "id" } }` opened the create form empty instead of pre-filled.

  `EntityEditCreateBody` now reads `nav.searchParams` the same way `ActionFormBody` already did (shared `mergeSearchParamsIntoInitial` helper). Fields marked `sensitive` are skipped even when a matching search param exists.

  The boot-validator now catches the general case: a `navigate` rowAction with `params` targeting anything other than an `actionForm` or a cross-entity `entityEdit`-create screen throws at boot, since those targets never read URL search params. This includes same-entity `entityEdit` targets and explicit-`entityId` targets — both resolve to update mode, which ignores `params`. `custom` screen targets are exempt: the framework has no visibility into an app-registered component, which may read `nav.searchParams` itself.

  This new boot check is stricter than before — a feature whose `entityList` had a `navigate` rowAction with `params` on a same-entity `entityEdit` target (previously silently broken at runtime) will now fail to boot until the `params` extractor is removed or the target is retargeted. `boot-validator-fixture.ts`'s synthetic same-entity edit rowAction (used across dozens of boot-validator tests to stub row-navigation without hand-writing `rowActions`) carried exactly this pattern and needed the same fix; apps with the same pattern in real feature code will need it too on upgrade.

- f2d69c7: `InfiniteSentinel`'s "— End of list —" marker now goes through `t("kumiko.list.end-of-list")` instead of a hardcoded English string, so it translates correctly in non-English apps (#1675).
- Updated dependencies [d125a49]
- Updated dependencies [32123ff]
- Updated dependencies [716acd6]
- Updated dependencies [9cc21ed]
- Updated dependencies [c284d61]
  - @cosmicdrift/kumiko-framework@0.171.0
  - @cosmicdrift/kumiko-headless@0.171.0

## 0.170.0

### Minor Changes

- d87e9b0: An `entityEdit` section whose fields are all hidden by a field-level `visible` condition no longer renders its empty box (title + divider with nothing inside). `EditFieldsSectionViewModel` gained a `visible` field computed from its fields' visibility; the section stays in the view-model array (so titleless sibling sections keep stable React keys), the renderer just skips drawing it. `hasEditableSection` now also respects section-level `visible`, so a form whose only editable section is fully hidden no longer shows a Save button over zero visible fields.

### Patch Changes

- Updated dependencies [d87e9b0]
  - @cosmicdrift/kumiko-headless@0.170.0
  - @cosmicdrift/kumiko-framework@0.170.0

## 0.169.0

### Patch Changes

- Updated dependencies [644274a]
  - @cosmicdrift/kumiko-framework@0.169.0
  - @cosmicdrift/kumiko-headless@0.169.0

## 0.168.0

### Patch Changes

- Updated dependencies [4c7d3c9]
- Updated dependencies [d149bab]
  - @cosmicdrift/kumiko-framework@0.168.0
  - @cosmicdrift/kumiko-headless@0.168.0

## 0.167.1

### Patch Changes

- Updated dependencies [cf5302a]
  - @cosmicdrift/kumiko-framework@0.167.1
  - @cosmicdrift/kumiko-headless@0.167.1

## 0.167.0

### Patch Changes

- Updated dependencies [57c1da2]
- Updated dependencies [ce30a2c]
- Updated dependencies [6ed2e5d]
  - @cosmicdrift/kumiko-framework@0.167.0
  - @cosmicdrift/kumiko-headless@0.167.0

## 0.166.0

### Patch Changes

- Updated dependencies [8b20a77]
- Updated dependencies [760b2eb]
- Updated dependencies [6679e45]
  - @cosmicdrift/kumiko-framework@0.166.0
  - @cosmicdrift/kumiko-headless@0.166.0

## 0.165.4

### Patch Changes

- @cosmicdrift/kumiko-framework@0.165.4
- @cosmicdrift/kumiko-headless@0.165.4

## 0.165.3

### Patch Changes

- Updated dependencies [e4a0b9b]
  - @cosmicdrift/kumiko-framework@0.165.3
  - @cosmicdrift/kumiko-headless@0.165.3

## 0.165.2

### Patch Changes

- Updated dependencies [ed36555]
  - @cosmicdrift/kumiko-framework@0.165.2
  - @cosmicdrift/kumiko-headless@0.165.2

## 0.165.1

### Patch Changes

- Updated dependencies [4193ec6]
- Updated dependencies [e92295d]
  - @cosmicdrift/kumiko-framework@0.165.1
  - @cosmicdrift/kumiko-headless@0.165.1

## 2.0.0

### Patch Changes

- Updated dependencies [c58f20f]
- Updated dependencies [eb856c6]
  - @cosmicdrift/kumiko-framework@2.0.0
  - @cosmicdrift/kumiko-headless@2.0.0

## 1.0.0

### Patch Changes

- Updated dependencies [53f83f5]
  - @cosmicdrift/kumiko-framework@1.0.0
  - @cosmicdrift/kumiko-headless@1.0.0

## 0.165.0

### Patch Changes

- Updated dependencies [cf56745]
  - @cosmicdrift/kumiko-framework@0.165.0
  - @cosmicdrift/kumiko-headless@0.165.0

## 0.164.0

### Patch Changes

- Updated dependencies [90b4221]
  - @cosmicdrift/kumiko-framework@0.164.0
  - @cosmicdrift/kumiko-headless@0.164.0

## 0.163.3

### Patch Changes

- Updated dependencies [5c43259]
  - @cosmicdrift/kumiko-framework@0.163.3
  - @cosmicdrift/kumiko-headless@0.163.3

## 0.163.2

### Patch Changes

- Updated dependencies [5dc5290]
  - @cosmicdrift/kumiko-framework@0.163.2
  - @cosmicdrift/kumiko-headless@0.163.2

## 0.163.1

### Patch Changes

- @cosmicdrift/kumiko-framework@0.163.1
- @cosmicdrift/kumiko-headless@0.163.1

## 0.163.0

### Patch Changes

- Updated dependencies [dc76328]
  - @cosmicdrift/kumiko-framework@0.163.0
  - @cosmicdrift/kumiko-headless@0.163.0

## 0.162.0

### Patch Changes

- Updated dependencies [08abac2]
  - @cosmicdrift/kumiko-framework@0.162.0
  - @cosmicdrift/kumiko-headless@0.162.0

## 0.161.0

### Patch Changes

- Updated dependencies [c7ac572]
  - @cosmicdrift/kumiko-framework@0.161.0
  - @cosmicdrift/kumiko-headless@0.161.0

## 0.160.0

### Minor Changes

- d3e815c: Add client `Dispatcher.stream` + `useStreamHandler` for POST /api/stream SSE (#1382).

### Patch Changes

- Updated dependencies [d3e815c]
  - @cosmicdrift/kumiko-framework@0.160.0
  - @cosmicdrift/kumiko-headless@0.160.0

## 0.159.1

### Patch Changes

- Updated dependencies [6d37eb5]
  - @cosmicdrift/kumiko-framework@0.159.1
  - @cosmicdrift/kumiko-headless@0.159.1

## 1.0.0

### Patch Changes

- Updated dependencies [9db805c]
- Updated dependencies [d0280c8]
- Updated dependencies [a997cc8]
- Updated dependencies [d97fcda]
- Updated dependencies [2fc542b]
- Updated dependencies [6254cc8]
  - @cosmicdrift/kumiko-framework@1.0.0
  - @cosmicdrift/kumiko-headless@1.0.0

## 0.158.2

### Patch Changes

- @cosmicdrift/kumiko-framework@0.158.2
- @cosmicdrift/kumiko-headless@0.158.2

## 0.158.1

### Patch Changes

- Updated dependencies [da816ee]
  - @cosmicdrift/kumiko-framework@0.158.1
  - @cosmicdrift/kumiko-headless@0.158.1

## 0.158.0

### Patch Changes

- @cosmicdrift/kumiko-framework@0.158.0
- @cosmicdrift/kumiko-headless@0.158.0

## 0.157.3

### Patch Changes

- @cosmicdrift/kumiko-framework@0.157.3
- @cosmicdrift/kumiko-headless@0.157.3

## 0.157.2

### Patch Changes

- @cosmicdrift/kumiko-framework@0.157.2
- @cosmicdrift/kumiko-headless@0.157.2

## 0.157.1

### Patch Changes

- c4b9a88: Fix `KumikoScreen` rendering role-gated screens for users without a matching role (#1203). `access.roles` was only enforced for nav/workspace visibility (`filterByAccess` in `workspace-shell.tsx`) — the actual screen-render path had no independent check, so any authenticated user reaching a role-gated screen via a direct URL, bookmark, or the app's `screenQn` fallback saw the screen's chrome regardless of role. Data stayed safe (query/write handlers are still server-side role-checked), this was a chrome leak, not a data leak.

  `KumikoScreen` now gates on `screen.access` using the same roles the shells already pass for nav filtering, threaded down via a new `UserRolesProvider`/`useUserRoles` (exported from `@cosmicdrift/kumiko-renderer`). `WorkspaceShell` and `DefaultAppShell` wrap their children with it using `user?.roles`. Consistent with `filterByAccess`'s existing default-deny: no provider mounted, or `roles` not passed, denies role-gated screens — apps with role-gated screens must wire `user` into their shell (the same prop they already pass for nav) or those screens render an "access denied" placeholder instead of their content.

  - @cosmicdrift/kumiko-framework@0.157.1
  - @cosmicdrift/kumiko-headless@0.157.1

## 0.157.0

### Patch Changes

- Updated dependencies [1371d8b]
  - @cosmicdrift/kumiko-framework@0.157.0
  - @cosmicdrift/kumiko-headless@0.157.0

## 0.156.3

### Patch Changes

- Updated dependencies [f768c8a]
  - @cosmicdrift/kumiko-framework@0.156.3
  - @cosmicdrift/kumiko-headless@0.156.3

## 0.156.2

### Patch Changes

- Updated dependencies [838cd4e]
  - @cosmicdrift/kumiko-framework@0.156.2
  - @cosmicdrift/kumiko-headless@0.156.2

## 0.156.1

### Patch Changes

- @cosmicdrift/kumiko-framework@0.156.1
- @cosmicdrift/kumiko-headless@0.156.1

## 0.156.0

### Patch Changes

- Updated dependencies [c7ca222]
- Updated dependencies [77ea09f]
  - @cosmicdrift/kumiko-framework@0.156.0
  - @cosmicdrift/kumiko-headless@0.156.0

## 0.155.1

### Patch Changes

- 69ac999: Migrate three display/build-tooling timestamp call-sites from native `Date` to `Temporal` (identical output format): `formatWhen` (operator-screen timestamps), `formatDateCell` (table-cell date/timestamp formatting, preserves the existing `dateStyle`/`timeStyle` priority order), and `build-prod-bundle`'s `builtAt` field. Surfaced by infra#286's `no-date-api` guard, which now actually scans these packages instead of silently skipping them.
- Updated dependencies [69ac999]
  - @cosmicdrift/kumiko-headless@0.155.1
  - @cosmicdrift/kumiko-framework@0.155.1

## 0.155.0

### Patch Changes

- Updated dependencies [137f31a]
  - @cosmicdrift/kumiko-framework@0.155.0
  - @cosmicdrift/kumiko-headless@0.155.0

## 0.154.2

### Patch Changes

- Updated dependencies [05c3e11]
  - @cosmicdrift/kumiko-framework@0.154.2
  - @cosmicdrift/kumiko-headless@0.154.2

## 0.154.1

### Patch Changes

- @cosmicdrift/kumiko-framework@0.154.1
- @cosmicdrift/kumiko-headless@0.154.1

## 0.154.0

### Patch Changes

- Updated dependencies [0d30bf7]
- Updated dependencies [e40a980]
  - @cosmicdrift/kumiko-framework@0.154.0
  - @cosmicdrift/kumiko-headless@0.154.0

## 0.153.0

### Patch Changes

- @cosmicdrift/kumiko-framework@0.153.0
- @cosmicdrift/kumiko-headless@0.153.0

## 0.152.0

### Patch Changes

- Updated dependencies [e32807e]
- Updated dependencies [3dd1f99]
  - @cosmicdrift/kumiko-framework@0.152.0
  - @cosmicdrift/kumiko-headless@0.152.0

## 0.151.1

### Patch Changes

- Updated dependencies [5c1dc93]
  - @cosmicdrift/kumiko-framework@0.151.1
  - @cosmicdrift/kumiko-headless@0.151.1

## 0.151.0

### Patch Changes

- Updated dependencies [ca4edbf]
  - @cosmicdrift/kumiko-framework@0.151.0
  - @cosmicdrift/kumiko-headless@0.151.0

## 0.150.0

### Patch Changes

- Updated dependencies [0e4cec9]
- Updated dependencies [aeb79fa]
  - @cosmicdrift/kumiko-framework@0.150.0
  - @cosmicdrift/kumiko-headless@0.150.0

## 0.149.2

### Patch Changes

- @cosmicdrift/kumiko-framework@0.149.2
- @cosmicdrift/kumiko-headless@0.149.2

## 0.149.1

### Patch Changes

- Updated dependencies [637b599]
  - @cosmicdrift/kumiko-framework@0.149.1
  - @cosmicdrift/kumiko-headless@0.149.1

## 0.149.0

### Patch Changes

- @cosmicdrift/kumiko-framework@0.149.0
- @cosmicdrift/kumiko-headless@0.149.0

## 0.148.0

### Patch Changes

- Updated dependencies [cb5612d]
  - @cosmicdrift/kumiko-framework@0.148.0
  - @cosmicdrift/kumiko-headless@0.148.0

## 0.147.3

### Patch Changes

- @cosmicdrift/kumiko-framework@0.147.3
- @cosmicdrift/kumiko-headless@0.147.3

## 0.147.2

### Patch Changes

- Updated dependencies [3f121df]
- Updated dependencies [dfb3c26]
- Updated dependencies [c007b76]
  - @cosmicdrift/kumiko-framework@0.147.2
  - @cosmicdrift/kumiko-headless@0.147.2

## 0.147.1

### Patch Changes

- 63cfcc9: entityList / entityEdit / reference lookups now kebabize feature + entity when building query/write QNs (matches server `qualifyEntityName`). Client-safe `toKebab` in `app/qn.ts` — do not import from `/engine` (browser bundle). Fixes camelCase entities (e.g. `driverModel`) returning `errors.notFound` in the UI.
  - @cosmicdrift/kumiko-framework@0.147.1
  - @cosmicdrift/kumiko-headless@0.147.1

## 0.147.0

### Minor Changes

- a46b306: AI-Text primitive: `AiTextField`/`AiTextArea` (renderer-web) — drop-in replacements for `TextField`/`TextareaField` with ghost-text completion (Tab to accept, Esc to discard), and correct/translate/rewrite toolbar actions with a before/after diff preview. Built on `useAiTextAction`/`useCompletion` (renderer) — request/response hooks with debounce, abort, and cap-exceeded/unavailable state. Both degrade gracefully to a plain text field when the server's `ai-text` feature (kumiko-enterprise) isn't mounted — no enterprise import in this public package.
- c93de1a: `Section` primitive: new optional `variant="destructive"` marks a section as a warning/danger area (border-only, e.g. account deletion, restrict processing) — closes the styling gap left after `privacy-center-screen.tsx` migrated off its hand-rolled `border-destructive/40` class onto the shared `Section` primitive.

### Patch Changes

- Updated dependencies [bdc5e27]
- Updated dependencies [c93de1a]
  - @cosmicdrift/kumiko-framework@0.147.0
  - @cosmicdrift/kumiko-headless@0.147.0

## 0.146.4

### Patch Changes

- Updated dependencies [d85f5ae]
  - @cosmicdrift/kumiko-headless@0.146.4
  - @cosmicdrift/kumiko-framework@0.146.4

## 0.146.3

### Patch Changes

- Updated dependencies [58a6145]
  - @cosmicdrift/kumiko-headless@0.146.3
  - @cosmicdrift/kumiko-framework@0.146.3

## 0.146.2

### Patch Changes

- @cosmicdrift/kumiko-framework@0.146.2
- @cosmicdrift/kumiko-headless@0.146.2

## 0.146.1

### Patch Changes

- Updated dependencies [706cea7]
  - @cosmicdrift/kumiko-framework@0.146.1
  - @cosmicdrift/kumiko-headless@0.146.1

## 0.146.0

### Patch Changes

- Updated dependencies [b00c3ed]
  - @cosmicdrift/kumiko-framework@0.146.0
  - @cosmicdrift/kumiko-headless@0.146.0

## 0.145.1

### Patch Changes

- @cosmicdrift/kumiko-framework@0.145.1
- @cosmicdrift/kumiko-headless@0.145.1

## 0.145.0

### Patch Changes

- @cosmicdrift/kumiko-framework@0.145.0
- @cosmicdrift/kumiko-headless@0.145.0

## 0.144.0

### Patch Changes

- Updated dependencies [c7d0ef8]
  - @cosmicdrift/kumiko-framework@0.144.0
  - @cosmicdrift/kumiko-headless@0.144.0

## 0.143.1

### Patch Changes

- @cosmicdrift/kumiko-framework@0.143.1
- @cosmicdrift/kumiko-headless@0.143.1

## 0.143.0

### Patch Changes

- @cosmicdrift/kumiko-framework@0.143.0
- @cosmicdrift/kumiko-headless@0.143.0

## 0.142.0

### Patch Changes

- @cosmicdrift/kumiko-framework@0.142.0
- @cosmicdrift/kumiko-headless@0.142.0

## 0.141.0

### Minor Changes

- 8de61e7: `Button`: `fullWidth?: boolean` → `width?: "full" | "auto"` (default `"auto"`). Bounded Value-Prop statt Boolean-Flag — `width="full"` streckt CTA-Buttons auf Container-Breite, andere Breiten bleiben Layout-Sache des Containers. Ersetzt das erst in 0.140 eingeführte `fullWidth` (noch kein externer Consumer).

### Patch Changes

- @cosmicdrift/kumiko-framework@0.141.0
- @cosmicdrift/kumiko-headless@0.141.0

## 0.140.0

### Minor Changes

- 742f15c: `Button` bekommt `ariaLabel?` (zugänglicher Name für icon-only-Buttons) und `fullWidth?` (streckt CTA-Buttons in Karten/Panels auf volle Breite). Schließt die letzten Button-Lücken aus kumiko-framework#935 — damit werden icon-only-Remove-Buttons und full-width Pricing-/CTA-Buttons ohne rohes `<button>` migrierbar.

### Patch Changes

- @cosmicdrift/kumiko-framework@0.140.0
- @cosmicdrift/kumiko-headless@0.140.0

## 0.139.0

### Minor Changes

- 56ff9cb: Form-Kit / Primitives: `Button` bekommt eine `size`-Achse (`"sm" | "md" | "icon"`, default `"md"`) für kompakte Inline-/Icon-Buttons; neuer `Input`-`kind:"range"` (Slider, min/max/step) plus `RangeField`-Widget; `FileField`-Widget über den bestehenden `kind:"file"|"image"` (FileRef-basiert). Schließt die drei Core-Primitive-Lücken aus kumiko-framework#935.

### Patch Changes

- @cosmicdrift/kumiko-framework@0.139.0
- @cosmicdrift/kumiko-headless@0.139.0

## 0.138.0

### Patch Changes

- @cosmicdrift/kumiko-framework@0.138.0
- @cosmicdrift/kumiko-headless@0.138.0

## 0.137.0

### Patch Changes

- Updated dependencies [fdd7c40]
  - @cosmicdrift/kumiko-framework@0.137.0
  - @cosmicdrift/kumiko-headless@0.137.0

## 0.136.1

### Patch Changes

- @cosmicdrift/kumiko-framework@0.136.1
- @cosmicdrift/kumiko-headless@0.136.1

## 0.136.0

### Patch Changes

- Updated dependencies [f5a7f51]
  - @cosmicdrift/kumiko-framework@0.136.0
  - @cosmicdrift/kumiko-headless@0.136.0

## 0.135.0

### Patch Changes

- @cosmicdrift/kumiko-framework@0.135.0
- @cosmicdrift/kumiko-headless@0.135.0

## 0.134.0

### Minor Changes

- 9eab762: Dashboard-Screen-Typ: vier neue Panel-Kinds — `stat-group` (betitelte Sektion aus mehreren Stat-Panels), `feed` (nicht-tabellarische Kurzliste), `progress-list` (Label/Wert + Fortschrittsbalken) und `custom` (eingehängte App-Komponente über dieselbe extensionSectionComponents-Registry wie entityEdit-Sections und List-Header-Slots, bleibt an ihrer Array-Position). Plus ein screen-weiter `filter` (Combobox-Picker), dessen Wert in jede Panel-Query gemerged wird — nutzt den bestehenden `useQuery`-payloadKey-Refetch, kein neuer Mechanismus. `ExtensionSectionProps` bekommt ein neues optionales `filterParams`-Feld für den `custom`-Mount-Ort.

### Patch Changes

- Updated dependencies [9eab762]
  - @cosmicdrift/kumiko-framework@0.134.0
  - @cosmicdrift/kumiko-headless@0.134.0

## 0.133.0

### Patch Changes

- Updated dependencies [9521906]
  - @cosmicdrift/kumiko-framework@0.133.0
  - @cosmicdrift/kumiko-headless@0.133.0

## 0.132.0

### Patch Changes

- @cosmicdrift/kumiko-framework@0.132.0
- @cosmicdrift/kumiko-headless@0.132.0

## 0.131.0

### Minor Changes

- 99008c9: App-Mounting 2.0 Säule B: neuer deklarativer Screen-Typ `dashboard` (stat/chart/list-Panels mit eigenen Queries; Boot-Validator + required-surface-keys; WebDashboardBody via DashboardBodyProvider). projectionList-Row-/Toolbar-Actions unterstützen jetzt `kind: "writeHandler"` (entityList-Dispatch-Pfad inkl. WriteFailedError).
- d814026: App-Mounting 2.0 Säule A: Mid-Level-Widget-Kit in renderer-web (StatCard, MiniStat, SectionCard, StatusBadge, ProgressBar, CollapsibleSection, DetailList, ModeSwitch, StatusBarChart, TimeseriesChart, EmptyState/LoadingState/ErrorState, QueryTable) + Status-Farb-Tokens (--color-status-\*). Neue Hooks useMutation + useDisclosure. Neues Core-Primitive Link (default/button/muted), Button-Variant "link", Text-Variant "muted"; auth-email-password nutzt sie (authButtonClass/authMutedLinkClass entfernt).

### Patch Changes

- Updated dependencies [99008c9]
  - @cosmicdrift/kumiko-framework@0.131.0
  - @cosmicdrift/kumiko-headless@0.131.0

## 0.130.2

### Patch Changes

- 98ed535: Content-Tree + Config-Nav Sysadmin-Shell polish:

  - text-content: Leaf-Knoten tragen jetzt ein `file`-Icon statt eines Dots; der Editor läuft auf der Page-Shell (`Form`-Primitive mit Card statt des entfernten `FormPanelShell`).
  - Sidebar-Nav bekommt ein Suchfeld, das den Baum live filtert (Treffer + ihre Ancestors bleiben, zugeklappte Ordner öffnen für die Suche).
  - Ordner-Knoten zeigen `folder-open` wenn ausgeklappt.
  - NAV_ICONS um `server`, `mail`, `lock`, `hash`, `download`, `folder-open` ergänzt — SMTP-/Config-Nav-Kinder (z.B. „Email-Versand") rendern damit ein Icon statt blank.
  - Verschachtelte Provider-Ordner (Content-Tree) rendern ihre Kinder in einem `<ul>` (valides HTML + Einrück-Stufe pro Tiefe) statt `<li>`-in-`<li>`.
  - Platform-Overview: `user:query:user:list` in der Allowlist (behebt den Overview-Crash).
  - @cosmicdrift/kumiko-framework@0.130.2
  - @cosmicdrift/kumiko-headless@0.130.2

## 0.130.1

### Patch Changes

- Export `translationsByLocaleFromKeys` and `TranslationsByKey` for key-first i18n bundle pivot.
  - @cosmicdrift/kumiko-framework@0.130.1
  - @cosmicdrift/kumiko-headless@0.130.1

## 0.130.0

### Patch Changes

- @cosmicdrift/kumiko-framework@0.130.0
- @cosmicdrift/kumiko-headless@0.130.0

## 0.129.0

### Patch Changes

- Updated dependencies [3247676]
  - @cosmicdrift/kumiko-framework@0.129.0
  - @cosmicdrift/kumiko-headless@0.129.0

## 0.128.0

### Patch Changes

- Updated dependencies [d340977]
  - @cosmicdrift/kumiko-headless@0.128.0
  - @cosmicdrift/kumiko-framework@0.128.0

## 0.127.0

### Patch Changes

- Updated dependencies [f5d37a1]
  - @cosmicdrift/kumiko-framework@0.127.0
  - @cosmicdrift/kumiko-headless@0.127.0

## 0.126.0

### Patch Changes

- Updated dependencies [0c482c3]
  - @cosmicdrift/kumiko-framework@0.126.0
  - @cosmicdrift/kumiko-headless@0.126.0

## 0.125.2

### Patch Changes

- a6f3f48: Fix `useTranslation()` returning a new `t` function reference on every render. `LocaleProvider`'s context value and the returned `t` are now memoized, keyed on resolver/fallbackBundles/fallbackLocale/locale identity.

  This caused a production incident: `admin-shell` overview screens use `t` in a `useEffect` dependency array, and the referentially-unstable `t` triggered an infinite render/effect loop (~600 query requests/second against the server).

  - @cosmicdrift/kumiko-framework@0.125.2
  - @cosmicdrift/kumiko-headless@0.125.2

## 0.125.1

### Patch Changes

- @cosmicdrift/kumiko-framework@0.125.1
- @cosmicdrift/kumiko-headless@0.125.1

## 0.125.0

### Patch Changes

- @cosmicdrift/kumiko-framework@0.125.0
- @cosmicdrift/kumiko-headless@0.125.0

## 0.124.0

### Minor Changes

- 50d7423: renderer: `ModalShell` shared overlay primitive, `LightboxProps` + `DefaultLightbox` for full-size image dialogs, and Apex landing click-to-enlarge via vanilla JS/CSS (no React dependency in static pages).

### Patch Changes

- @cosmicdrift/kumiko-framework@0.124.0
- @cosmicdrift/kumiko-headless@0.124.0

## 0.123.3

### Patch Changes

- @cosmicdrift/kumiko-framework@0.123.3
- @cosmicdrift/kumiko-headless@0.123.3

## 0.123.2

### Patch Changes

- @cosmicdrift/kumiko-framework@0.123.2
- @cosmicdrift/kumiko-headless@0.123.2

## 0.123.1

### Patch Changes

- @cosmicdrift/kumiko-framework@0.123.1
- @cosmicdrift/kumiko-headless@0.123.1

## 0.123.0

### Patch Changes

- Updated dependencies [b0e70a7]
  - @cosmicdrift/kumiko-headless@0.123.0
  - @cosmicdrift/kumiko-framework@0.123.0

## 0.122.5

### Patch Changes

- @cosmicdrift/kumiko-framework@0.122.5
- @cosmicdrift/kumiko-headless@0.122.5

## 0.122.4

### Patch Changes

- Updated dependencies [2dd0d9e]
  - @cosmicdrift/kumiko-framework@0.122.4
  - @cosmicdrift/kumiko-headless@0.122.4

## 0.122.3

### Patch Changes

- Updated dependencies [1693324]
  - @cosmicdrift/kumiko-framework@0.122.3
  - @cosmicdrift/kumiko-headless@0.122.3

## 0.122.2

### Patch Changes

- Updated dependencies [a9a6d80]
  - @cosmicdrift/kumiko-framework@0.122.2
  - @cosmicdrift/kumiko-headless@0.122.2

## 0.122.1

### Patch Changes

- Updated dependencies [8665f63]
  - @cosmicdrift/kumiko-framework@0.122.1
  - @cosmicdrift/kumiko-headless@0.122.1

## 0.122.0

### Patch Changes

- Updated dependencies [446f933]
- Updated dependencies [e069b64]
  - @cosmicdrift/kumiko-framework@0.122.0
  - @cosmicdrift/kumiko-headless@0.122.0

## 0.121.1

### Patch Changes

- Updated dependencies [0af1fe1]
  - @cosmicdrift/kumiko-framework@0.121.1
  - @cosmicdrift/kumiko-headless@0.121.1

## 0.121.0

### Patch Changes

- Updated dependencies [b679dc1]
  - @cosmicdrift/kumiko-framework@0.121.0
  - @cosmicdrift/kumiko-headless@0.121.0

## 0.120.0

### Patch Changes

- Updated dependencies [29fbdc5]
- Updated dependencies [c22b711]
  - @cosmicdrift/kumiko-framework@0.120.0
  - @cosmicdrift/kumiko-headless@0.120.0

## 0.119.0

### Patch Changes

- Updated dependencies [b01a4d2]
- Updated dependencies [53da660]
- Updated dependencies [6ffb71e]
- Updated dependencies [02670c9]
  - @cosmicdrift/kumiko-framework@0.119.0
  - @cosmicdrift/kumiko-headless@0.119.0

## 0.118.0

### Patch Changes

- Updated dependencies [c5ed4f0]
  - @cosmicdrift/kumiko-framework@0.118.0
  - @cosmicdrift/kumiko-headless@0.118.0

## 0.117.0

### Patch Changes

- Updated dependencies [e5bae38]
  - @cosmicdrift/kumiko-framework@0.117.0
  - @cosmicdrift/kumiko-headless@0.117.0

## 0.116.1

### Patch Changes

- @cosmicdrift/kumiko-framework@0.116.1
- @cosmicdrift/kumiko-headless@0.116.1

## 0.116.0

### Patch Changes

- @cosmicdrift/kumiko-framework@0.116.0
- @cosmicdrift/kumiko-headless@0.116.0

## 0.115.1

### Patch Changes

- Updated dependencies [7054c74]
  - @cosmicdrift/kumiko-framework@0.115.1
  - @cosmicdrift/kumiko-headless@0.115.1

## 0.115.0

### Patch Changes

- @cosmicdrift/kumiko-framework@0.115.0
- @cosmicdrift/kumiko-headless@0.115.0

## 0.114.0

### Patch Changes

- @cosmicdrift/kumiko-framework@0.114.0
- @cosmicdrift/kumiko-headless@0.114.0

## 0.113.1

### Patch Changes

- 25b7e6e: Fix: `projectionList` screens now render their `toolbarActions`.

  The `projectionList` screen-type declared `toolbarActions` in its schema, but `ProjectionListBody` never resolved or passed them to `RenderList` — so a declared toolbar button (e.g. a "New …" navigate action) silently didn't render. Now resolved analogous to `rowActions` (navigate-kind in v1) and passed through, matching `entityList` behaviour.

  - @cosmicdrift/kumiko-framework@0.113.1
  - @cosmicdrift/kumiko-headless@0.113.1

## 0.113.0

### Minor Changes

- ba5053b: New `projectionList` screen-type — like `entityList`, but bound to an explicit query instead of an entity.

  `entityList` derives its list-query from the screen's own feature (`<feature>:query:<entity>:list`), so a screen can't list a projection owned by another feature. `projectionList` takes a fully qualified `query` verbatim (e.g. `ledger:query:schedule:list`) — cross-feature by design, and works over any read-model/aggregation, not just entities. Columns carry explicit labels (no entity to derive from), there's no auto create-navigation, and row interaction is explicit via `rowActions`. Reuses the entityList table machinery (RenderList/computeListViewModel) via a synthetic-entity shim; `entityList` is untouched. v1 renders the query rows with navigate row-actions/row-click (no server sort/pagination — a projection query has no guaranteed paged contract).

### Patch Changes

- Updated dependencies [ba5053b]
  - @cosmicdrift/kumiko-framework@0.113.0
  - @cosmicdrift/kumiko-headless@0.113.0

## 0.112.1

### Patch Changes

- Updated dependencies [0b9eb9a]
  - @cosmicdrift/kumiko-framework@0.112.1
  - @cosmicdrift/kumiko-headless@0.112.1

## 0.112.0

### Patch Changes

- Updated dependencies [3714822]
  - @cosmicdrift/kumiko-framework@0.112.0
  - @cosmicdrift/kumiko-headless@0.112.0

## 0.111.0

### Patch Changes

- Updated dependencies [340acef]
  - @cosmicdrift/kumiko-framework@0.111.0
  - @cosmicdrift/kumiko-headless@0.111.0

## 0.110.0

### Patch Changes

- Updated dependencies [3fa4673]
  - @cosmicdrift/kumiko-framework@0.110.0
  - @cosmicdrift/kumiko-headless@0.110.0

## 0.109.0

### Patch Changes

- @cosmicdrift/kumiko-framework@0.109.0
- @cosmicdrift/kumiko-headless@0.109.0

## 0.108.0

### Patch Changes

- @cosmicdrift/kumiko-framework@0.108.0
- @cosmicdrift/kumiko-headless@0.108.0

## 0.107.0

### Patch Changes

- Updated dependencies [64ff082]
- Updated dependencies [3ff6025]
  - @cosmicdrift/kumiko-framework@0.107.0
  - @cosmicdrift/kumiko-headless@0.107.0

## 0.106.0

### Patch Changes

- Updated dependencies [7944923]
- Updated dependencies [d6fbd00]
  - @cosmicdrift/kumiko-framework@0.106.0
  - @cosmicdrift/kumiko-headless@0.106.0

## 0.105.2

### Patch Changes

- Updated dependencies [a305251]
  - @cosmicdrift/kumiko-framework@0.105.2
  - @cosmicdrift/kumiko-headless@0.105.2

## 0.105.1

### Patch Changes

- @cosmicdrift/kumiko-framework@0.105.1
- @cosmicdrift/kumiko-headless@0.105.1

## 0.105.0

### Patch Changes

- Updated dependencies [1918250]
  - @cosmicdrift/kumiko-framework@0.105.0
  - @cosmicdrift/kumiko-headless@0.105.0

## 0.104.0

### Patch Changes

- Updated dependencies [a3c973e]
  - @cosmicdrift/kumiko-framework@0.104.0
  - @cosmicdrift/kumiko-headless@0.104.0

## 0.103.0

### Patch Changes

- Updated dependencies [961d0bb]
  - @cosmicdrift/kumiko-framework@0.103.0
  - @cosmicdrift/kumiko-headless@0.103.0

## 0.102.2

### Patch Changes

- Updated dependencies [cfc5895]
  - @cosmicdrift/kumiko-headless@0.102.2
  - @cosmicdrift/kumiko-framework@0.102.2

## 0.102.1

### Patch Changes

- Updated dependencies [e0b88c7]
  - @cosmicdrift/kumiko-headless@0.102.1
  - @cosmicdrift/kumiko-framework@0.102.1

## 0.102.0

### Patch Changes

- Updated dependencies [4659e52]
- Updated dependencies [020d5e8]
  - @cosmicdrift/kumiko-headless@0.102.0
  - @cosmicdrift/kumiko-framework@0.102.0

## 0.101.0

### Patch Changes

- @cosmicdrift/kumiko-framework@0.101.0
- @cosmicdrift/kumiko-headless@0.101.0

## 0.100.0

### Patch Changes

- Updated dependencies [aaf890e]
- Updated dependencies [17b44b3]
  - @cosmicdrift/kumiko-framework@0.100.0
  - @cosmicdrift/kumiko-headless@0.100.0

## 0.99.0

### Patch Changes

- Updated dependencies [8146e5b]
  - @cosmicdrift/kumiko-framework@0.99.0
  - @cosmicdrift/kumiko-headless@0.99.0

## 0.98.0

### Minor Changes

- 4c39e11: tags: production-ready, GitLab-style labels

  - **Colored tags**: a tag's `color` now renders as a contrast-aware chip (`TagChip`, YIQ black/white text), plus a read-only `EntityTags` chip row for cards and detail views.
  - **Shared management UI**: new `TagManager` (catalog CRUD with per-tag usage counts) is mounted both as a standalone `tag-list` management screen and inside a `TagPicker` modal that returns the picked tags to the caller.
  - **Edit + delete**: new `tags:write:update-tag` (optimistic-locked rename / recolor / re-scope) and `tags:write:delete-tag` (cascades over the tag's assignments) handlers.
  - **Optional scope**: a tag carries an optional `scope` (empty = global, or an entity type) — GitLab group-vs-project label parity; the picker only offers global + scope-matching tags.
  - **Drop-in filtering**: `TagSection` (assign/manage on any entity edit) and a `TagFilter` header-slot control that narrows any `entityList` to the rows carrying the picked tags — no host-schema change.
  - **BREAKING**: `tags:write:rename-tag` is removed; use `tags:write:update-tag` (a superset that also updates color and scope).

  renderer: `entityList` faceted filters now accept the base `id` column (operator `in`), and list header-slot components receive the list's `screenId`. Together these let a header control drive the list's url-filter state — the enabling change for the tags `TagFilter` drop-in.

### Patch Changes

- @cosmicdrift/kumiko-framework@0.98.0
- @cosmicdrift/kumiko-headless@0.98.0

## 0.97.1

### Patch Changes

- Updated dependencies [c5410a3]
  - @cosmicdrift/kumiko-framework@0.97.1
  - @cosmicdrift/kumiko-headless@0.97.1

## 0.97.0

### Patch Changes

- Updated dependencies [4e2bd72]
  - @cosmicdrift/kumiko-framework@0.97.0
  - @cosmicdrift/kumiko-headless@0.97.0

## 0.96.0

### Patch Changes

- @cosmicdrift/kumiko-framework@0.96.0
- @cosmicdrift/kumiko-headless@0.96.0

## 0.95.0

### Patch Changes

- Updated dependencies [387f259]
- Updated dependencies [da32b71]
  - @cosmicdrift/kumiko-framework@0.95.0
  - @cosmicdrift/kumiko-headless@0.95.0

## 0.94.0

### Patch Changes

- Updated dependencies [31a2abf]
  - @cosmicdrift/kumiko-framework@0.94.0
  - @cosmicdrift/kumiko-headless@0.94.0

## 0.93.0

### Patch Changes

- Updated dependencies [37d0ea4]
  - @cosmicdrift/kumiko-framework@0.93.0
  - @cosmicdrift/kumiko-headless@0.93.0

## 0.92.0

### Patch Changes

- @cosmicdrift/kumiko-framework@0.92.0
- @cosmicdrift/kumiko-headless@0.92.0

## 0.91.0

### Patch Changes

- @cosmicdrift/kumiko-framework@0.91.0
- @cosmicdrift/kumiko-headless@0.91.0

## 0.90.3

### Patch Changes

- @cosmicdrift/kumiko-framework@0.90.3
- @cosmicdrift/kumiko-headless@0.90.3

## 0.90.2

### Patch Changes

- @cosmicdrift/kumiko-framework@0.90.2
- @cosmicdrift/kumiko-headless@0.90.2

## 0.90.1

### Patch Changes

- @cosmicdrift/kumiko-framework@0.90.1
- @cosmicdrift/kumiko-headless@0.90.1

## 0.90.0

### Patch Changes

- @cosmicdrift/kumiko-framework@0.90.0
- @cosmicdrift/kumiko-headless@0.90.0

## 0.89.0

### Patch Changes

- 4722d4e: entityEdit: omit the Save button when there is nothing to submit. A read-only inspector detail (every field `readOnly`, no create/delete) previously rendered a permanently-disabled Save button, which reads as a broken control. The renderer now drops the Save button entirely when no field is editable and there is no extension section (which carries its own save).
- Updated dependencies [ca33c52]
- Updated dependencies [dbc2c2d]
  - @cosmicdrift/kumiko-framework@0.89.0
  - @cosmicdrift/kumiko-headless@0.89.0

## 0.88.0

### Patch Changes

- @cosmicdrift/kumiko-framework@0.88.0
- @cosmicdrift/kumiko-headless@0.88.0

## 0.87.3

### Patch Changes

- Updated dependencies [070c032]
  - @cosmicdrift/kumiko-framework@0.87.3
  - @cosmicdrift/kumiko-headless@0.87.3

## 0.87.2

### Patch Changes

- b04ca86: Fix tenant privilege escalation via membership roles. `hasAccess` checks session roles flat with no notion of origin, so a platform-global role (`SystemAdmin`/`system`) landing in a tenant membership merged into the session and unlocked the SystemAdmin-gated, cross-tenant handler surface — a Tenant-Admin could invite `SystemAdmin` and the invitee gained platform-wide, cross-tenant access.

  Reject reserved/global roles (`system`, `SystemAdmin`, `all`, `anonymous`) at every tenant-membership write chokepoint: `seedTenantMembership` (covers the three invite-accept branches plus seeding), `add-member`, `update-member-roles`, and early in `invite-create`. The bootstrap path was already correct (SystemAdmin lives in global `users.roles`, never in a membership); this makes the invite path consistent.

  Also centralize the `tenantIdOverride` SystemAdmin gate into a new `crossTenantOverrideDenied` helper (exported from `@cosmicdrift/kumiko-framework/engine`), replacing the inline check duplicated across managed-pages, compliance-profiles, text-content and template-resolver so a future override handler can't skip it.

- Updated dependencies [b04ca86]
  - @cosmicdrift/kumiko-framework@0.87.2
  - @cosmicdrift/kumiko-headless@0.87.2

## 0.87.1

### Patch Changes

- cb2abcd: Session bootstrap only mounts behind SessionAuthGate so public SPA gates (e.g. `/rechner`) no longer call `/api/auth/tenants`. Skip refresh when no `kumiko_csrf` cookie is present.
- Updated dependencies [cb2abcd]
  - @cosmicdrift/kumiko-framework@0.87.1
  - @cosmicdrift/kumiko-headless@0.87.1

## 0.87.0

### Patch Changes

- Updated dependencies [c0cbfb5]
  - @cosmicdrift/kumiko-framework@0.87.0
  - @cosmicdrift/kumiko-headless@0.87.0

## 0.86.0

### Patch Changes

- Updated dependencies [0a80617]
  - @cosmicdrift/kumiko-framework@0.86.0
  - @cosmicdrift/kumiko-headless@0.86.0

## 0.85.0

### Patch Changes

- Updated dependencies [2cdfe9d]
  - @cosmicdrift/kumiko-headless@0.85.0
  - @cosmicdrift/kumiko-framework@0.85.0

## 0.84.0

### Patch Changes

- Updated dependencies [189f0cb]
  - @cosmicdrift/kumiko-framework@0.84.0
  - @cosmicdrift/kumiko-headless@0.84.0

## 0.83.0

### Patch Changes

- c2b7154: Diagnosability + i18n completeness for error paths.

  - The HTTP layer now logs unexpected server faults (5xx) at the boundary with the failing handler `type` and the original `cause` stack. Previously a wrapped throw (`InternalError{cause}`) returned a 500 with **zero log lines** — undiagnosable in prod. Expected 4xx outcomes stay unlogged (no noise).
  - Added the generic `errors.*` default translations (`errors.internal`, `errors.notFound`, `errors.access.denied`, `errors.conflict`, `errors.versionConflict`, `errors.uniqueViolation`, `errors.unprocessable`, `errors.unconfigured`, `errors.feature.disabled`, `errors.rate_limited`) plus `errors.download.urlMissing` to the framework default bundle, so no consumer ever renders a raw i18n key as the user-facing message.

- Updated dependencies [c2b7154]
- Updated dependencies [e36a2b0]
  - @cosmicdrift/kumiko-framework@0.83.0
  - @cosmicdrift/kumiko-headless@0.83.0

## 0.82.0

### Patch Changes

- @cosmicdrift/kumiko-framework@0.82.0
- @cosmicdrift/kumiko-headless@0.82.0

## 0.81.1

### Patch Changes

- @cosmicdrift/kumiko-framework@0.81.1
- @cosmicdrift/kumiko-headless@0.81.1

## 0.81.0

### Patch Changes

- @cosmicdrift/kumiko-framework@0.81.0
- @cosmicdrift/kumiko-headless@0.81.0

## 0.80.0

### Minor Changes

- 407ed37: Add a single `Card` primitive (slot- + options-based) and route all card chrome through it.

  `usePrimitives().Card` takes `slots` (`header`/`title`/`subtitle`/`headerActions`/`footer`) and `options` (`padded`/`radius`/`footerBordered`). `DefaultForm` and `DefaultSection` now render through `DefaultCard`, so every consumer gets one consistent chrome (border, radius, shadow, footer row) without re-migrating. `AuthCard` and the `user-data-rights` / `user-profile` self-service screens use it; action buttons live in the card footer. testIds are preserved.

### Patch Changes

- @cosmicdrift/kumiko-framework@0.80.0
- @cosmicdrift/kumiko-headless@0.80.0

## 0.79.3

### Patch Changes

- Updated dependencies [cd34ef3]
  - @cosmicdrift/kumiko-framework@0.79.3
  - @cosmicdrift/kumiko-headless@0.79.3

## 0.79.2

### Patch Changes

- Updated dependencies [335ffef]
  - @cosmicdrift/kumiko-framework@0.79.2
  - @cosmicdrift/kumiko-headless@0.79.2

## 0.79.1

### Patch Changes

- @cosmicdrift/kumiko-framework@0.79.1
- @cosmicdrift/kumiko-headless@0.79.1

## 0.79.0

### Patch Changes

- @cosmicdrift/kumiko-framework@0.79.0
- @cosmicdrift/kumiko-headless@0.79.0

## 0.78.0

### Patch Changes

- @cosmicdrift/kumiko-framework@0.78.0
- @cosmicdrift/kumiko-headless@0.78.0

## 0.77.1

### Patch Changes

- Updated dependencies [b91862b]
  - @cosmicdrift/kumiko-framework@0.77.1
  - @cosmicdrift/kumiko-headless@0.77.1

## 0.77.0

### Patch Changes

- @cosmicdrift/kumiko-framework@0.77.0
- @cosmicdrift/kumiko-headless@0.77.0

## 0.76.1

### Patch Changes

- Updated dependencies [491f034]
  - @cosmicdrift/kumiko-framework@0.76.1
  - @cosmicdrift/kumiko-headless@0.76.1

## 0.76.0

### Patch Changes

- Updated dependencies [5828e0c]
  - @cosmicdrift/kumiko-framework@0.76.0
  - @cosmicdrift/kumiko-headless@0.76.0

## 0.75.0

### Patch Changes

- @cosmicdrift/kumiko-framework@0.75.0
- @cosmicdrift/kumiko-headless@0.75.0

## 0.74.0

### Patch Changes

- @cosmicdrift/kumiko-framework@0.74.0
- @cosmicdrift/kumiko-headless@0.74.0

## 0.73.0

### Minor Changes

- 8aae416: Cross-tenant SystemAdmin admin screens for users + tenants, plus two admin-UI polish fixes

  The bundled `user` and `tenant` features now ship SystemAdmin-gated `entityList` + `entityEdit` screens (`user-list`/`user-edit`, `tenant-list`/`tenant-edit`). Because both features run with `systemScope()`, the lists return every user/tenant across all tenants — the platform-operator roster — with no custom queries. The screens are inert until an app navs them, so existing apps are unaffected; an app gets a full list/detail/edit surface (plus create for users) by adding a single nav entry pointing at the screen. This is the cross-feature gap the boot-validator forbids apps from filling themselves: the screens have to live in the feature that owns the entity.

  The `tenant` feature gained entity-convention handlers (`tenant:query:tenant:{list,detail}`, `tenant:write:tenant:update`) alongside its legacy `tenant:query:list` / `tenant:write:update` ones, so the screens resolve a live data path without renaming anything existing. There is no hard delete (tenants are disabled via `isEnabled`, users go through the GDPR status/forget flow), and the user `roles` field is intentionally not editable from the form (it is a raw-JSON privilege column). A generic `kumiko.actions.edit` default translation backs the list row-action.

  Admin-UI polish: the `DataTable` action column no longer draws a permanent left divider (the sticky background already separates it during horizontal scroll), and `SidebarBrand` only renders its `ChevronsUpDown` affordance when the new optional `collapsible` prop is set — without a wrapping dropdown the chevron suggested a menu that never opened.

### Patch Changes

- @cosmicdrift/kumiko-framework@0.73.0
- @cosmicdrift/kumiko-headless@0.73.0

## 0.72.0

### Patch Changes

- Updated dependencies [a6d3b3b]
  - @cosmicdrift/kumiko-framework@0.72.0
  - @cosmicdrift/kumiko-headless@0.72.0

## 0.71.0

### Patch Changes

- Updated dependencies [0be304e]
- Updated dependencies [7b8d405]
  - @cosmicdrift/kumiko-framework@0.71.0
  - @cosmicdrift/kumiko-headless@0.71.0

## 0.70.0

### Patch Changes

- Updated dependencies [487734f]
  - @cosmicdrift/kumiko-framework@0.70.0
  - @cosmicdrift/kumiko-headless@0.70.0

## 0.69.0

### Minor Changes

- 18b5cc5: UI new-york alignment (framework batch):

  - `<Section>` / `<Form>` carry `subtitle` + an elevated `actions` footer-row; the
    hard header-divider is gone (title flows into the body, shadcn pattern).
  - `DefaultAppShell` gains a `headerActions` slot (right of the breadcrumb) for the
    theme toggle / global actions.
  - `NavTree` + `DefaultAppShell` gain `navBadges` — a per-leaf runtime badge slot
    keyed by bare nav-id; the app supplies value + color (e.g. a tier badge) without
    baking it into the static nav schema.
  - Bundled `ProfileScreen` adopts the one-card-per-section standard (no more card-in-
    card) with a two-column layout for the short account forms; bundled `TagSection`
    moves its create-tag input + button onto one inline row.

### Patch Changes

- @cosmicdrift/kumiko-framework@0.69.0
- @cosmicdrift/kumiko-headless@0.69.0

## 0.68.0

### Patch Changes

- @cosmicdrift/kumiko-framework@0.68.0
- @cosmicdrift/kumiko-headless@0.68.0

## 0.67.1

### Patch Changes

- @cosmicdrift/kumiko-framework@0.67.1
- @cosmicdrift/kumiko-headless@0.67.1

## 0.67.0

### Patch Changes

- Updated dependencies [d732bde]
  - @cosmicdrift/kumiko-framework@0.67.0
  - @cosmicdrift/kumiko-headless@0.67.0

## 0.66.0

### Minor Changes

- 77ed9c1: Let the config-generated entity-edit form express the common shadcn form
  shapes (title + subtitle, flat single-section layout, domain-specific submit
  CTA). Driven by rebuilding real shadcn reference designs purely from the schema
  to find what the auto-UI couldn't yet do:

  - **Optional section title**: `EditFieldsSection.title` is now optional. A
    title-less section renders just its fields (no `h3`), so a form can be a flat
    "card title + fields directly" layout instead of being forced into a labelled
    sub-section. The whole-form card title/subtitle carries the context.
  - **entityEdit submit label**: `EntityEditScreenDefinition.submitLabel` (i18n key
    or raw string) overrides the generic "Save" — e.g. "Save Address", "Create
    item". Wired through `KumikoScreen` (create + update branches) into the
    existing `RenderEdit` `submitLabel` prop.
  - **Form subtitle**: `FormProps.subtitle` renders a muted line under the form
    title. `RenderEdit` resolves title + subtitle create/edit-aware via
    `screen:<id>.<create|edit>.title` / `.subtitle` (falling back to
    `screen:<id>.title`/`.subtitle`, then the screen id), so a create screen reads
    "Create item / Add a new item to your catalog" and the edit screen differs.

  No breaking changes — existing titled sections and the default save label are
  unaffected. A new `styleguide` "Examples" feature rebuilds the shadcn Shipping
  Address design from a schema as the first config stress-test.

- 7eacfcb: The config-generated edit form now renders `file` / `image` fields as a real
  upload widget — image fields show a round avatar preview + Upload/Change/Remove
  buttons, file fields show an attach control. The file storage backend (POST/GET
  `/api/files`, `FileStorageProvider`, `fileRef` entity) already existed; this
  wires it through to the auto-UI, discovered by rebuilding the shadcn Profile
  design purely from a schema.

  - **Renderer**: `InputProps` gains a `file | image` kind; `RenderField` maps
    `createImageField()`/`createFileField()` to it and threads `accept`, `maxSize`,
    `entityType`, `fieldName`.
  - **Headless**: `EditFieldViewModel` carries those file-field metadata and
    `computeEditViewModel` copies them from the field def.
  - **renderer-web**: a `FileUploadInput` widget POSTs the picked file (multipart,
    with the `X-CSRF-Token` double-submit header) to `/api/files`, stores the
    returned FileRef id as the field value, and previews images via
    `GET /api/files/:id`.
  - **dev-server**: `runDevApp` / `createKumikoServer` gain a `files` option
    (`{ storageProvider }`) threaded to `setupTestStack` (which mounts the upload
    routes + `ctx.files`); an explicitly-wired provider now satisfies the
    `FILE_STORAGE_PROVIDER` boot gate so demos don't need the env bridge.

  The `styleguide` "Examples" feature adds a Profile screen with
  `avatar: createImageField()`; an e2e test proves the upload round-trip
  (pick → POST → preview).

- 15b06c1: Add interactive faceted filters to the auto-generated entity list — the shadcn
  data-table pattern (outline dropdown buttons with multi-select checkboxes, like
  the "Columns" toggle). Each `filterable: true` **select** or **boolean** field
  becomes a facet dropdown in the list toolbar; selecting values filters the list
  server-side and a "Reset" clears all active facets.

  Wiring across the layers:

  - **Query schema** (`defineEntityListHandler`): a new `filters?: Filter[]`
    field next to the existing static `filter?` — additive, no contract break.
    `executor.list` applies the static filter and every dynamic filter with AND
    (the `op:"in"` array path already produced correct `IN (...)` SQL).
  - **Client schema** (`buildAppSchema`): the field-level `filterable` flag is now
    serialized so the renderer knows which fields can be faceted.
  - **URL state** (`useListUrlState`): facet selections live under
    `?<screenId>.f.<field>=v1,v2` keys, page-resetting on change, with
    `setFilter` / `clearFilters`.
  - **Renderer**: `KumikoScreen` derives the facets from the entity's filterable
    select/boolean fields (labels via the existing `field` / `:option:` i18n
    convention) and builds `payload.filters` (booleans coerced from the URL
    strings). New `DataTableFacet` type + `filterFacets` / `filterValues` /
    `onFilterChange` / `onFilterReset` props on `DataTableProps`.
  - **renderer-web**: `DefaultDataTable` renders each facet as a vendored shadcn
    `DropdownMenu` of `DropdownMenuCheckboxItem`s with an active-count badge — no
    new registry primitive.

  Range filters (number/date `lt`/`gt`) are intentionally out of scope; only
  equality facets (select/boolean) are rendered.

### Patch Changes

- Updated dependencies [77ed9c1]
- Updated dependencies [7eacfcb]
- Updated dependencies [15b06c1]
  - @cosmicdrift/kumiko-framework@0.66.0
  - @cosmicdrift/kumiko-headless@0.66.0

## 0.65.0

### Patch Changes

- Updated dependencies [6ac4ff6]
- Updated dependencies [773b368]
- Updated dependencies [1586c8c]
  - @cosmicdrift/kumiko-framework@0.65.0
  - @cosmicdrift/kumiko-headless@0.65.0

## 0.64.0

### Patch Changes

- Updated dependencies [dbd1606]
  - @cosmicdrift/kumiko-framework@0.64.0
  - @cosmicdrift/kumiko-headless@0.64.0

## 0.63.0

### Patch Changes

- @cosmicdrift/kumiko-framework@0.63.0
- @cosmicdrift/kumiko-headless@0.63.0

## 0.62.0

### Patch Changes

- Updated dependencies [ee56d33]
  - @cosmicdrift/kumiko-headless@0.62.0
  - @cosmicdrift/kumiko-framework@0.62.0

## 0.61.0

### Patch Changes

- @cosmicdrift/kumiko-framework@0.61.0
- @cosmicdrift/kumiko-headless@0.61.0

## 0.60.4

### Patch Changes

- Updated dependencies [7f55219]
  - @cosmicdrift/kumiko-framework@0.60.4
  - @cosmicdrift/kumiko-headless@0.60.4

## 0.60.3

### Patch Changes

- Updated dependencies [af1b957]
  - @cosmicdrift/kumiko-framework@0.60.3
  - @cosmicdrift/kumiko-headless@0.60.3

## 0.60.2

### Patch Changes

- Updated dependencies [68c5fee]
  - @cosmicdrift/kumiko-framework@0.60.2
  - @cosmicdrift/kumiko-headless@0.60.2

## 0.60.1

### Patch Changes

- Updated dependencies [bde2443]
  - @cosmicdrift/kumiko-framework@0.60.1
  - @cosmicdrift/kumiko-headless@0.60.1

## 0.60.0

### Patch Changes

- Updated dependencies [95a4a6c]
- Updated dependencies [16e1457]
- Updated dependencies [22c1ba2]
- Updated dependencies [34cb6e7]
- Updated dependencies [141d29b]
  - @cosmicdrift/kumiko-framework@0.60.0
  - @cosmicdrift/kumiko-headless@0.60.0

## 0.59.2

### Patch Changes

- Updated dependencies [c6018f4]
- Updated dependencies [d57b42f]
- Updated dependencies [fe4dd50]
- Updated dependencies [29aae4d]
- Updated dependencies [6c7262f]
- Updated dependencies [a6c5bf5]
- Updated dependencies [f7e9666]
  - @cosmicdrift/kumiko-framework@0.59.2
  - @cosmicdrift/kumiko-headless@0.59.2

## 0.59.1

### Patch Changes

- 731d87f: Fix silent custom-field data loss in `RenderEdit`. Two related extension-section
  bugs:

  - After a successful entity write, the boolean result of `persistExtensions()`
    was discarded and `onSubmit` fired unconditionally with the success result.
    Callers navigate away on success, unmounting the extension-error banner before
    the user could see that a custom-field section failed to persist. `onSubmit` is
    now suppressed only in the entity-success-but-extension-failure case (via the
    new `shouldNotifyCaller`); entity failures and validation blocks still notify.
  - The section mount resolved its entity-id as `entityId ?? vm.id` while
    `persistExtensions` used `entityId ?? null`. The divergent `vm.id` fallback
    could mount a section editable against an id the persist step then skipped.
    Both now go through `resolveExtensionEntityId` (`entityId ?? null`), so a
    section mounted for editing is always the one that gets written.

  Also adds a dev-warning when a list `header` slot names an extension-section
  component that is not registered, matching the diagnostic banner edit screens
  already show.

- Updated dependencies [99b8220]
- Updated dependencies [31d2d99]
- Updated dependencies [103c5f5]
- Updated dependencies [8a55f62]
  - @cosmicdrift/kumiko-framework@0.59.1
  - @cosmicdrift/kumiko-headless@0.59.1

## 0.59.0

### Patch Changes

- @cosmicdrift/kumiko-framework@0.59.0
- @cosmicdrift/kumiko-headless@0.59.0

## 0.58.0

### Patch Changes

- Updated dependencies [9733ddc]
- Updated dependencies [b02c52e]
- Updated dependencies [0202d38]
- Updated dependencies [a3dcb2c]
- Updated dependencies [f9897cd]
  - @cosmicdrift/kumiko-framework@0.58.0
  - @cosmicdrift/kumiko-headless@0.58.0

## 0.57.2

### Patch Changes

- Updated dependencies [99d4489]
  - @cosmicdrift/kumiko-framework@0.57.2
  - @cosmicdrift/kumiko-headless@0.57.2

## 0.57.1

### Patch Changes

- Updated dependencies [d07ef3f]
  - @cosmicdrift/kumiko-framework@0.57.1
  - @cosmicdrift/kumiko-headless@0.57.1

## 0.57.0

### Patch Changes

- 4c32f16: fix(config-mask): cascade-disclosure usability (#429, #430)

  #430: a config save now refetches values+cascade, so the Cascade-Disclosure
  reflects the saved value immediately instead of staying stale until reload
  (customSubmit previously only rebased the form state — onReset already refetched).

  #429: the disclosure trigger moves into the field label row (right-aligned via
  DefaultField's `flex justify-between`); the expanded detail renders between label
  and input (directly under its trigger). A field that only shows its inherited
  default is no longer expandable — no redundant single-row panel.

- Updated dependencies [2e78232]
  - @cosmicdrift/kumiko-framework@0.57.0
  - @cosmicdrift/kumiko-headless@0.57.0

## 0.56.1

### Patch Changes

- @cosmicdrift/kumiko-framework@0.56.1
- @cosmicdrift/kumiko-headless@0.56.1

## 0.56.0

### Patch Changes

- Updated dependencies [c9a0ef8]
  - @cosmicdrift/kumiko-framework@0.56.0
  - @cosmicdrift/kumiko-headless@0.56.0

## 0.55.1

### Patch Changes

- @cosmicdrift/kumiko-framework@0.55.1
- @cosmicdrift/kumiko-headless@0.55.1

## 0.55.0

### Patch Changes

- Updated dependencies [17fa9ee]
  - @cosmicdrift/kumiko-framework@0.55.0
  - @cosmicdrift/kumiko-headless@0.55.0

## 0.54.0

### Minor Changes

- 1135437: Date/Calendar-Inputs vereinheitlicht (#369): `date` und `timestamp` teilen jetzt
  eine gemeinsame, tippbare Eingabe mit Jahres-/Dekaden-Dropdown im Kalender. Datümer
  sind überall direkt tippbar (locale-aware Parse), nicht mehr nur per Klick. Neu pro
  Feld konfigurierbar: `min`/`max` (Picker-Range + Zod-Durchsetzung beim Write) und
  `locale` (Anzeige-/Eingabe-Format) auf `date`/`timestamp`/`locatedTimestamp`-Feldern.

### Patch Changes

- Updated dependencies [a565b61]
- Updated dependencies [e7a7809]
- Updated dependencies [b2e3a56]
- Updated dependencies [1135437]
  - @cosmicdrift/kumiko-framework@0.54.0
  - @cosmicdrift/kumiko-headless@0.54.0

## 0.53.0

### Patch Changes

- @cosmicdrift/kumiko-framework@0.53.0
- @cosmicdrift/kumiko-headless@0.53.0

## 0.52.0

### Patch Changes

- @cosmicdrift/kumiko-framework@0.52.0
- @cosmicdrift/kumiko-headless@0.52.0

## 0.51.0

### Patch Changes

- Updated dependencies [ac282fb]
- Updated dependencies [b40187f]
  - @cosmicdrift/kumiko-framework@0.51.0
  - @cosmicdrift/kumiko-headless@0.51.0

## 0.50.0

### Patch Changes

- Updated dependencies [f06e33a]
- Updated dependencies [d8330bc]
- Updated dependencies [8ca4a27]
- Updated dependencies [d8083ae]
- Updated dependencies [eabad73]
- Updated dependencies [6b16dd9]
  - @cosmicdrift/kumiko-framework@0.50.0
  - @cosmicdrift/kumiko-headless@0.50.0

## 0.49.0

### Patch Changes

- Updated dependencies [5d8b8ca]
  - @cosmicdrift/kumiko-framework@0.49.0
  - @cosmicdrift/kumiko-headless@0.49.0

## 0.48.1

### Patch Changes

- Updated dependencies [ec22610]
  - @cosmicdrift/kumiko-framework@0.48.1
  - @cosmicdrift/kumiko-headless@0.48.1

## 0.48.0

### Patch Changes

- Updated dependencies [2852197]
  - @cosmicdrift/kumiko-framework@0.48.0
  - @cosmicdrift/kumiko-headless@0.48.0

## 0.47.0

### Patch Changes

- @cosmicdrift/kumiko-framework@0.47.0
- @cosmicdrift/kumiko-headless@0.47.0

## 0.46.0

### Patch Changes

- Updated dependencies [7751b71]
  - @cosmicdrift/kumiko-framework@0.46.0
  - @cosmicdrift/kumiko-headless@0.46.0

## 0.45.1

### Patch Changes

- Updated dependencies [3053ef8]
  - @cosmicdrift/kumiko-framework@0.45.1
  - @cosmicdrift/kumiko-headless@0.45.1

## 0.45.0

### Minor Changes

- 2764993: Bug-Bash 3 Wave L — Renderer- + Bundled-Features-Verbesserungen:

  - **DataTable `rowActionMode="inline"`** (#8/#9): neues Prop, das Row-Actions
    immer als linksbündige Inline-Buttons rendert (auch bei >2 Actions, kein
    Kebab) — einheitliche, ausgerichtete Optik über alle Listen. Default bleibt
    `"adaptive"` (bisheriges Verhalten).
  - **Config-Default-Wording** (#11): Cascade-Disclosure nutzt denselben Begriff
    „Standard"/„Default" wie das Feld-Label-Badge (statt „Vorgabe"/„Preset") —
    ein durchgängiger Begriff. Der Key `kumiko.config.cascade.preset` entfällt.
  - **`slots.header`-Placement** (#12): der List-Header-Slot (z.B. Cap-Counter)
    rendert jetzt in der Listen-Toolbar statt als loser Text über dem Screen-Titel.
  - **Composed Extension-Save** (#1): neuer `useExtensionFormSubmit`-Mechanismus —
    Extension-Sections (z.B. Custom-Fields) schreiben beim Haupt-Form-Submit mit,
    statt einen eigenen Save-Button zu führen. Der Haupt-Save aktiviert sich auch
    bei reiner Section-Änderung.
  - **Profil-Seite** (#3): Sektionen als abgegrenzte Karten, Danger-Zone hervorgehoben.

### Patch Changes

- @cosmicdrift/kumiko-framework@0.45.0
- @cosmicdrift/kumiko-headless@0.45.0

## 0.44.0

### Patch Changes

- Updated dependencies [b082294]
  - @cosmicdrift/kumiko-framework@0.44.0
  - @cosmicdrift/kumiko-headless@0.44.0

## 0.43.0

### Minor Changes

- 5b04c40: entityList rendert jetzt `screen.slots.header`: eine PlatformComponent
  (`{ react: { __component: "X" } }`) wird über der Tabelle gemountet,
  aufgelöst über dieselbe `ExtensionSectionsProvider`-Registry wie
  entityEdit-Extension-Sections. Im Listen-Kontext bekommt die Component
  `entityName` + `entityId: null`; nicht registriert → kein Header (kein
  Crash). Ermöglicht App-seitige Listen-Header wie einen Cap-Counter, der
  seine Daten selbst lädt.

### Patch Changes

- @cosmicdrift/kumiko-framework@0.43.0
- @cosmicdrift/kumiko-headless@0.43.0

## 0.42.0

### Patch Changes

- @cosmicdrift/kumiko-framework@0.42.0
- @cosmicdrift/kumiko-headless@0.42.0

## 0.41.1

### Patch Changes

- Updated dependencies [1e7a66e]
  - @cosmicdrift/kumiko-framework@0.41.1
  - @cosmicdrift/kumiko-headless@0.41.1

## 0.41.0

### Minor Changes

- 3f2d6ee: Event-Store-Doppelkodierungs-Fix, lokaler Event-Dispatcher in runProdApp, update-only entityEdit, actionForm-Extension-Kontext, konfigurierbare custom-fields-Rollen

  - **fix(event-store):** `insertSubsequentEventRow` (und die es-ops-Raw-Inserts
    - `upsertSnapshot`) banden vor-stringifiziertes JSON an `::jsonb` — Bun.SQL
      kodiert einen JS-String erneut, gespeichert wurde ein jsonb-**String-Skalar**
      statt einem Objekt. Betroffen waren alle Events mit version>1 seit dem
      bun-db-Cutover. payload/metadata/state binden jetzt als Objekte; SQL-seitige
      Konsumenten (`payload->>'x'`, GDPR-Pipeline, Ops-Tools) sehen wieder echte
      Objekte. Bestandsdaten brauchen einen einmaligen Repair
      (`SET payload = (payload #>> '{}')::jsonb WHERE jsonb_typeof(payload)='string'`).
  - **feat(runProdApp):** Lokaler Event-Dispatcher per Default an —
    Single-Container-Deployments hatten KEINEN Prozess, der
    `r.multiStreamProjection`-Projektionen anwendet (Read-Seiten blieben still
    leer). `createApiEntrypoint` bekommt `eventDispatcher: { runLocal: true }`
    (processLane "both"), runProdApp aktiviert das automatisch; Opt-out via
    `eventDispatcher: { disabled: true }` für Setups mit dezidiertem Worker.
  - **feat(entityEdit):** `allowCreate?: boolean` / `allowDelete?: boolean`
    (Default true) für Lifecycle-Entities ohne CRUD-create/-delete: unterdrückt
    den automatischen „+ Neu"-Button auf entityList-Screens bzw. den
    Löschen-Button im Update-Form; Aufruf ohne entityId rendert bei
    `allowCreate: false` einen Fehler statt eines Create-Forms.
  - **feat(actionForm):** Extension-Sections erhalten die initialen Form-Values
    (inkl. `?param=`-Prefill) als `initialValues` — Kontext-Sections wie eine
    Update-Timeline können den Row-Bezug daraus lesen.
  - **feat(custom-fields):** `createCustomFieldsFeature({ valueWriteRoles,
fieldDefinitionListRoles })` — Apps mit eigenem Rollen-Vokabular (z.B.
    "Admin"/"Editor") überschreiben damit die RBAC der von der
    CustomFieldsFormSection hart dispatchten Bundle-QNs (set/clear-custom-field,
    field-definition:list). Default unverändert TenantAdmin/TenantMember.

### Patch Changes

- Updated dependencies [3f2d6ee]
  - @cosmicdrift/kumiko-framework@0.41.0
  - @cosmicdrift/kumiko-headless@0.41.0

## 0.40.1

### Patch Changes

- Updated dependencies [667c79b]
  - @cosmicdrift/kumiko-framework@0.40.1
  - @cosmicdrift/kumiko-headless@0.40.1

## 0.40.0

### Minor Changes

- 64a51ac: Review-Findings Rest-Welle (PR #323, 35 Findings). Verhaltens-relevant:

  - **Boot strenger** (kann bisher durchlaufende Boots brechen): required
    Config-Keys mit computed bzw. non-empty default sind jetzt Boot-Fehler;
    Action-Field-Refs (pick/map/visible.field/entityId) werden gegen die
    Entity-Felder validiert; zwei Entities mit gleichem tableName werfen.
  - **readiness:** SystemAdmin-gated required-Keys zählen jetzt im Verdict
    jedes Callers (skipAccessFilter im Rollup) — `ready` kann von true auf
    false kippen, wo vorher Lücken unsichtbar waren; mail-foundation
    Provider-Key ist required.
  - **access.admin-Preset** enthält zusätzlich `TenantAdmin`.
  - **user-data-rights:** runForgetCleanup wählt savepoint-FIRST — nested
    BEGIN in Transaktionen (Prod-Incident-Klasse) behoben.
  - **dev-server:** `extraRoutes`-deps zwischen runProdApp und
    createKumikoServer geteilt (`ExtraRoutesSystemDeps`); createKumikoServer
    reicht jetzt den nackten ioredis-Client statt des TestRedis-Wrappers.
  - **renderer-web:** Theme-Restore concurrent-render-sicher (useState-Lazy);
    ConfigSourceBadge kollabiert Operator-Quellen auf Tenant-Screens.
  - **renderer/headless:** evalFieldCondition als Single-Source re-exportiert.

### Patch Changes

- Updated dependencies [d10ef7e]
- Updated dependencies [64a51ac]
  - @cosmicdrift/kumiko-framework@0.40.0
  - @cosmicdrift/kumiko-headless@0.40.0

## 0.39.0

### Minor Changes

- 34cb1f7: Bug-Bash-2 Wave F2: Renderer-Fixes + Auth-Vorarbeit

  - Settings-Screens: "Vorgabe"-Block (Source-Badge + Cascade-Disclosure)
    erschien doppelt pro Feld — RenderEdit reichte denselben Callback als
    labelAppendix UND fieldAppendix durch. Jetzt zwei getrennte Callbacks.
  - timestamp-Felder: neues TimestampInput konvertiert zwischen lokaler
    Wall-Clock (datetime-local) und UTC-Instant mit `Z` — Saves endeten
    vorher in 422 invalid_format. locatedTimestamps bleiben Wall-Clock
    (neues wallClock-Flag im EditFieldViewModel/FieldInputProps).
  - Validierungsfehler: errors.validation.\*-Keys (Zod-4-Codes +
    Framework-Codes) in den de/en-Default-Bundles, Field interpoliert
    issue.params ({minimum} etc.) — vorher rohe Keys in der UI.
  - AuthRoutesConfig.cookieDomain: Domain-Attribut für beide Auth-Cookies
    (Cross-Subdomain-Login), Logout löscht Domain- und host-only-Variante.
    Pass-through via RunProdApp/RunDevApp-Auth-Options.
  - HostDispatchFn bekommt `search` (Query-String) für verlustfreie
    Host-Redirects (additiv).

### Patch Changes

- Updated dependencies [34cb1f7]
  - @cosmicdrift/kumiko-framework@0.39.0
  - @cosmicdrift/kumiko-headless@0.39.0

## 0.38.0

### Patch Changes

- 0f093f1: Review-findings behavior wave (15 findings, incl. 1 High):

  - **framework:** `buildAppSchema` dev-assertion actually fires now — the JSON-roundtrip comparison could never detect leaked functions (both sides drop them identically); replaced with a `findNonJsonSafePath` walker that reports the offending path and treats PlatformComponent slots as opaque (High). TenantDb `readWhere` now permits NARROWING within the enforced `[own, SYSTEM]` scope (callers can exclude SYSTEM reference rows at the DB instead of post-filtering after a limit; widening remains impossible — covered by new where-merge tests). Boot-validator survives a missing `section.component` with the intended boot error instead of crashing. msp-rebuild throws `InternalError` consistently.
  - **headless:** `applyFormatSpec` priority renders its `emptyLabel` ("—") for empty values again instead of collapsing to "" (regression vs. the old callback); `escapeHtmlAttr` escapes `'` (superset of `escapeHtml`, restores the apostrophe-escaping legal-pages had before the dedup).
  - **renderer:** `dispatcherErrorText` passes `error.i18nParams` to translate — placeholders no longer render raw.
  - **dev-server:** SPA fallback also answers HEAD (parity with prod).
  - **bundled-features:** invite-accept checks alreadyMember directly against the memberships projection (the filtered `tenant:query:memberships` made re-invites into disabled tenants hit the unique constraint); template-resolver list excludes SYSTEM rows at the DB (no post-filter starvation of the 500-row limit); custom-fields form: clearing a stored value dispatches `clear-custom-field` and dirty compares against initialValues (covered by new clear-path tests); Stripe env accepts restricted `rk_` keys; tenant-switcher uses `||` so empty names fall back; `inviteEmailMismatch` error factory.

- Updated dependencies [8becbed]
- Updated dependencies [0f093f1]
- Updated dependencies [ffcce8a]
- Updated dependencies [7a00d80]
  - @cosmicdrift/kumiko-framework@0.38.0
  - @cosmicdrift/kumiko-headless@0.38.0

## 0.37.0

### Patch Changes

- @cosmicdrift/kumiko-framework@0.37.0
- @cosmicdrift/kumiko-headless@0.37.0

## 0.36.0

### Patch Changes

- Updated dependencies [d84a515]
  - @cosmicdrift/kumiko-framework@0.36.0
  - @cosmicdrift/kumiko-headless@0.36.0

## 0.35.0

### Patch Changes

- Updated dependencies [6553405]
  - @cosmicdrift/kumiko-framework@0.35.0
  - @cosmicdrift/kumiko-headless@0.35.0

## 0.34.2

### Patch Changes

- ce4a16f: Set-Value-UI: gespeicherte customField-Werte beim Edit anzeigen (nicht write-only)

  Die `CustomFieldsFormSection` lud nur die Field-Definitionen, nie die
  gespeicherten Werte der Entity — die Inputs starteten beim Edit immer leer.
  Set-Value war damit „write-only": man konnte Werte setzen, sah den Bestand
  aber nie (Read-Back nach Reload war leer).

  Fix: `ExtensionSectionProps` bekommt `initialValues`; `EntityEditUpdateForm`
  reicht `record.customFields` (aus der detail-row) über `RenderEdit` an die
  Section durch. Die Section füllt die Inputs daraus, `pending` trackt nur
  Änderungen (Save bleibt bis zur ersten Eingabe disabled, nur geänderte
  Felder werden geschrieben). Folgt auf den create-mode-Fix (0.34.1).

  - @cosmicdrift/kumiko-framework@0.34.2
  - @cosmicdrift/kumiko-headless@0.34.2

## 0.34.1

### Patch Changes

- 689133c: Set-Value-UI: Extension-Section bekommt im Edit-Mode die echte entity-id

  `RenderEdit` mountete extension-sections (Custom-Fields-Set-Value-UI) mit
  `entityId={vm.id}` (= `values["id"]`). Der Update-Form lässt `id` aber
  bewusst aus den Form-values (id ist keine deklarierte Field), also war
  `vm.id` im Edit immer `undefined` → die Section blieb fälschlich im
  create-mode ("Save the entity first") obwohl die Entity längst existiert.
  Bug seit der Extension-Section-Einführung. Fix: `EntityEditUpdateForm`
  reicht die route-`entityId` explizit über die neue `RenderEdit`-prop durch;
  Create-/ActionForm-/ConfigEdit-Pfade fallen unverändert auf `vm.id` zurück.

  - @cosmicdrift/kumiko-framework@0.34.1
  - @cosmicdrift/kumiko-headless@0.34.1

## 0.34.0

### Minor Changes

- 9be544f: feat(screen-types): declarative FieldCondition and RowFieldExtractor replace function props

  `FieldCondition` is now a JSON-safe union (`boolean | { field, eq } | { field, ne }`) instead of `(data, ctx) => boolean`. `visible`, `readOnly`, and `required` on `EditFieldSpec` and row-action props use the new declarative form. `RowFieldExtractor` props (`entityId`, `params`, `payload`) are also declarative (`"fieldName"` / `{ pick }` / `{ map }`). All function-form props are removed — they were silently dropped by `JSON.stringify` in schema-injection.

### Patch Changes

- Updated dependencies [9be544f]
  - @cosmicdrift/kumiko-framework@0.34.0
  - @cosmicdrift/kumiko-headless@0.34.0

## 0.33.0

### Patch Changes

- @cosmicdrift/kumiko-framework@0.33.0
- @cosmicdrift/kumiko-headless@0.33.0

## 0.32.1

### Patch Changes

- b418259: navigate-Row-Actions: deklarativer entityId-Default für entityEdit-Ziele

  `action.entityId` ist eine Function und überlebt JSON-injizierte
  Schemas (`window.__KUMIKO_SCHEMA__`) nicht. Zielt die Action auf einen
  entityEdit-Screen, greift jetzt `row.id` als Default — der Edit öffnet
  auch in JSON-Schema-Apps im Update-Mode statt im Create-Mode.
  actionForm-/Custom-Ziele bekommen weiterhin KEINE entityId.

  - @cosmicdrift/kumiko-framework@0.32.1
  - @cosmicdrift/kumiko-headless@0.32.1

## 0.32.0

### Minor Changes

- 05c4447: Workspace-Navigation + Row-Action-Fehler sichtbar machen

  - `useBrowserNavApi` honoriert jetzt den dokumentierten NavTarget-Contract:
    `workspaceId` weglassen = aktueller Workspace bleibt. Vorher erzeugte
    `navigate({ screenId })` im Workspace-Mode einen Pfad ohne Workspace-
    Prefix, `parsePath` las das Screen-Segment als Workspace-Id und
    `WorkspaceShell` revertete sofort auf den Default-Screen — Edit-/
    Toolbar-Navigate-Aktionen wirkten tot.
  - `RowActionNavigate` hat ein neues optionales `entityId(row)`:
    entityEdit-Targets bekommen die Id als Pfad-Segment (`route.entityId`),
    `?id=`-Search-Params öffneten den Edit-Screen im Create-Mode.
  - navigate-Row-Actions setzen Search-Params jetzt NACH `nav.navigate`
    (pushState trägt keine Query — vorher gesetzte Params klebten an der
    alten URL, actionForm-Prefill kam leer an).
  - Row-Action-Writes verwerfen Failure-Results nicht mehr:
    `WriteFailedError` (neu exportiert, inkl. `dispatcherErrorText`) wird
    geworfen und im Web-Renderer als destructive Toast gezeigt (inkl.
    docsUrl). Vorher schloss der Confirm-Dialog kommentarlos — "Klick tut
    nichts". Confirm-Dialoge schließen außerdem auch bei rejected
    onConfirm statt offen zu hängen.

### Patch Changes

- 5bb198b: ConfigCascadeView übersetzt + scope-gefiltert

  - Source-Badges und Cascade-Texte zeigten rohe i18n-Keys
    (`config.source.default` …) — die Keys existierten in keinem Bundle.
    Jetzt `kumiko.config.source.*` / `kumiko.config.cascade.*` mit de/en-
    Defaults in `kumikoDefaultTranslations`; `ConfigSourceBadge` nutzt
    dieselben Keys statt hartkodiertem Englisch.
  - Nicht-System-Screens zeigen nur noch die eigene Cascade-Ebene plus
    EINE neutrale „Vorgabe"-Zeile (effektiver Wert) — System/App-Override/
    Computed sind Operator-Interna und für Tenant-/User-Scope unsichtbar.
    `screenScope="system"` behält die Vollsicht.

- 0009486: Theme-Persistenz, cancelTarget für actionForms, Login-Legal-Links

  - Theme-Wahl wird in localStorage persistiert (`kumiko:theme`) und beim
    ersten Mount restored (`applyStoredThemeMode` + `THEME_STORAGE_KEY`
    exportiert) — vorher war der Dark/Light-Toggle nach jedem Reload weg.
    FOUC-Schutz: Inline-Script-Snippet siehe tokens.ts-Header.
  - `ActionFormScreenDefinition.cancelTarget?: string | false`: entkoppelt
    den Abbrechen-Button vom Submit-`redirect`; `false` entfernt ihn
    (Single-Action-Screens wie „Test-Mail senden"). Boot-Validator prüft
    String-Targets wie `redirect`.
  - `LoginScreen` bekommt `legalLinks` (Impressum/Datenschutz unterhalb
    der Card) — der Login ist oft die einzige öffentliche Seite einer
    Admin-Domain und braucht erreichbare Legal-Links (Impressumspflicht).

- Updated dependencies [05c4447]
- Updated dependencies [0009486]
  - @cosmicdrift/kumiko-framework@0.32.0
  - @cosmicdrift/kumiko-headless@0.32.0

## 0.31.1

### Patch Changes

- Updated dependencies [6f79d05]
  - @cosmicdrift/kumiko-framework@0.31.1
  - @cosmicdrift/kumiko-headless@0.31.1

## 0.31.0

### Patch Changes

- Updated dependencies [b74ddbe]
- Updated dependencies [5b1a594]
  - @cosmicdrift/kumiko-framework@0.31.0
  - @cosmicdrift/kumiko-headless@0.31.0

## 0.30.0

### Patch Changes

- Updated dependencies [00020b4]
  - @cosmicdrift/kumiko-framework@0.30.0
  - @cosmicdrift/kumiko-headless@0.30.0

## 0.29.0

### Patch Changes

- Updated dependencies [f9d41ae]
- Updated dependencies [290a05b]
- Updated dependencies [3186d8a]
  - @cosmicdrift/kumiko-framework@0.29.0
  - @cosmicdrift/kumiko-headless@0.29.0

## 0.28.0

### Patch Changes

- Updated dependencies [743db9b]
- Updated dependencies [e42fef9]
  - @cosmicdrift/kumiko-framework@0.28.0
  - @cosmicdrift/kumiko-headless@0.28.0

## 0.27.0

### Patch Changes

- Updated dependencies [ea365d1]
  - @cosmicdrift/kumiko-framework@0.27.0
  - @cosmicdrift/kumiko-headless@0.27.0

## 0.26.0

### Patch Changes

- 4911a41: fix(render-field): forward the app i18n locale (`useLocale`) to money/date inputs. Previously they fell back to `navigator.language` (browser language) — `money` only honoured an explicit `field.locale`, `date`/`timestamp` passed no locale at all. When the app language differed from the browser language this caused a decimal-separator mismatch (comma vs. period). `field.locale` still overrides the app locale.
  - @cosmicdrift/kumiko-framework@0.26.0
  - @cosmicdrift/kumiko-headless@0.26.0

## 0.25.0

### Patch Changes

- Updated dependencies [924d48c]
  - @cosmicdrift/kumiko-framework@0.25.0
  - @cosmicdrift/kumiko-headless@0.25.0

## 0.24.1

### Patch Changes

- 52cd396: Fix a batch of "wrong-api" issues surfaced in PR review:

  - **`runProdApp` boot-path now reads the injected `envSource`, not the real
    `process.env`.** `requireEnv`/`readEnv`, the `PORT` read, and the
    `KUMIKO_SKIP_ES_OPS` guard all thread the validated env-source (default
    `process.env`), so a caller injecting env (tests / mirrored boot) fully
    controls configuration instead of silently picking up ambient values.
  - **`set-custom-field` embedded validation is now type-shape only.** Embedded
    sub-fields had their `required`/`maxLength`/`format`/`default` constraints
    stripped at the top level but not per sub-field, so a required sub-field
    still rejected missing/empty values — contrary to the documented
    "type-mismatches and ONLY type-mismatches" contract. Embedded values with a
    missing or empty required sub-field are now accepted (the constraint is
    enforced elsewhere, not at set-time), matching the top-level behavior.
  - **`useExtensionSectionComponent(name?)` accepts an optional name**, mirroring
    `useColumnRenderer`, so callers can invoke the hook unconditionally without
    passing a `""` stub.
  - **`kumiko init-deploy` scaffolds into `ctx.cwd`** (not `process.cwd()`) and
    derives the displayed paths via `node:path` `relative(ctx.cwd, …)`, so the
    write target and the printed paths share one root under injected working
    directories.
  - Generated dev-app comment uses the valid `bunx kumiko dev` invocation.

- Updated dependencies [35d5833]
- Updated dependencies [6079a87]
- Updated dependencies [52cd396]
- Updated dependencies [c5fe2ba]
  - @cosmicdrift/kumiko-framework@0.24.1
  - @cosmicdrift/kumiko-headless@0.24.1

## 0.24.0

### Patch Changes

- Updated dependencies [c5b7d99]
  - @cosmicdrift/kumiko-framework@0.24.0
  - @cosmicdrift/kumiko-headless@0.24.0

## 0.23.1

### Patch Changes

- Updated dependencies [88d492a]
  - @cosmicdrift/kumiko-framework@0.23.1
  - @cosmicdrift/kumiko-headless@0.23.1

## 0.23.0

### Patch Changes

- Updated dependencies [e27b7b7]
- Updated dependencies [8289134]
  - @cosmicdrift/kumiko-framework@0.23.0
  - @cosmicdrift/kumiko-headless@0.23.0

## 0.22.0

### Minor Changes

- dcc8d4c: `EditSectionSpec` ist jetzt eine Discriminated Union mit `kind?: "fields"` (default, backwards-compat) und `kind: "extension"` (mountet eine feature-bereitgestellte Component). `EditSectionViewModel` parallel als Union (`kind` required). Neue exports: `EditFieldsSection`, `EditExtensionSection`, `EditFieldsSectionViewModel`, `EditExtensionSectionViewModel`, plus Type-Guard `isExtensionEditSection(section)`. Boot-Validator validiert den component-Marker für extension-sections im entityEdit-Block. Bestehende screens (kind weggelassen) rendern unverändert.
- dcc8d4c: `ExtensionSectionsProvider` + `useExtensionSectionComponent(name)`-Hook für client-side Component-Auflösung im entityEdit-Screen via `__component`-Marker. Apps registrieren Components über das neue `ClientFeatureDefinition.extensionSectionComponents`-Feld (Pattern analog zu `columnRenderers`, Last-Wins-Semantik bei Multi-Feature-Kollision). `createKumikoApp` aggregiert + mountet den Provider automatisch. RenderEdit mountet die aufgelöste Component mit `{ entityName, entityId }`; fehlt die Registrierung → Banner mit dem gesuchten Component-Namen.

### Patch Changes

- Updated dependencies [dcc8d4c]
- Updated dependencies [4156981]
  - @cosmicdrift/kumiko-framework@0.22.0
  - @cosmicdrift/kumiko-headless@0.22.0

## 0.21.1

### Patch Changes

- @cosmicdrift/kumiko-framework@0.21.1
- @cosmicdrift/kumiko-headless@0.21.1

## 0.21.0

### Patch Changes

- Updated dependencies [c1a044b]
  - @cosmicdrift/kumiko-framework@0.21.0
  - @cosmicdrift/kumiko-headless@0.21.0

## 0.20.0

### Patch Changes

- Updated dependencies [6777250]
  - @cosmicdrift/kumiko-framework@0.20.0
  - @cosmicdrift/kumiko-headless@0.20.0

## 0.19.1

### Patch Changes

- a146fc4: Add shared boot-seed contract (`SeedIfExists`, `runEventStoreSeed`) and default skip-if-exists for `seedTextBlock` / `seedComplianceProfile`.
- Updated dependencies [a146fc4]
  - @cosmicdrift/kumiko-framework@0.19.1
  - @cosmicdrift/kumiko-headless@0.19.1

## 0.19.0

### Patch Changes

- Updated dependencies [2c84510]
  - @cosmicdrift/kumiko-framework@0.19.0
  - @cosmicdrift/kumiko-headless@0.19.0

## 0.18.0

### Patch Changes

- Updated dependencies [ff49c38]
  - @cosmicdrift/kumiko-framework@0.18.0
  - @cosmicdrift/kumiko-headless@0.18.0

## 0.17.0

### Patch Changes

- Updated dependencies [239e9dc]
  - @cosmicdrift/kumiko-framework@0.17.0
  - @cosmicdrift/kumiko-headless@0.17.0

## 0.16.0

### Patch Changes

- Updated dependencies [1dcc743]
- Updated dependencies [9aeabb3]
  - @cosmicdrift/kumiko-framework@0.16.0
  - @cosmicdrift/kumiko-headless@0.16.0

## 0.15.0

### Patch Changes

- Updated dependencies [5a7f7ac]
  - @cosmicdrift/kumiko-framework@0.15.0
  - @cosmicdrift/kumiko-headless@0.15.0

## 0.14.0

### Patch Changes

- @cosmicdrift/kumiko-framework@0.14.0
- @cosmicdrift/kumiko-headless@0.14.0

## 0.13.0

### Patch Changes

- Updated dependencies [7f56b2f]
  - @cosmicdrift/kumiko-framework@0.13.0
  - @cosmicdrift/kumiko-headless@0.13.0

## 0.12.2

### Patch Changes

- Updated dependencies [597de52]
  - @cosmicdrift/kumiko-framework@0.12.2
  - @cosmicdrift/kumiko-headless@0.12.2

## 0.12.1

### Patch Changes

- Updated dependencies [f2ad7c4]
  - @cosmicdrift/kumiko-framework@0.12.1
  - @cosmicdrift/kumiko-headless@0.12.1

## 0.12.0

### Patch Changes

- @cosmicdrift/kumiko-framework@0.12.0
- @cosmicdrift/kumiko-headless@0.12.0

## 0.11.2

### Patch Changes

- Updated dependencies [92a84f0]
  - @cosmicdrift/kumiko-framework@0.11.2
  - @cosmicdrift/kumiko-headless@0.11.2

## 0.11.1

### Patch Changes

- @cosmicdrift/kumiko-framework@0.11.1
- @cosmicdrift/kumiko-headless@0.11.1

## 0.11.0

### Patch Changes

- Updated dependencies [30ea981]
- Updated dependencies [9347212]
  - @cosmicdrift/kumiko-framework@0.11.0
  - @cosmicdrift/kumiko-headless@0.11.0

## 0.10.0

### Patch Changes

- Updated dependencies [d06f029]
- Updated dependencies [753d392]
  - @cosmicdrift/kumiko-framework@0.10.0
  - @cosmicdrift/kumiko-headless@0.10.0

## 0.9.0

### Patch Changes

- Updated dependencies [51e22f5]
  - @cosmicdrift/kumiko-framework@0.9.0
  - @cosmicdrift/kumiko-headless@0.9.0

## 0.8.1

### Patch Changes

- Updated dependencies [4b5f91e]
  - @cosmicdrift/kumiko-framework@0.8.1
  - @cosmicdrift/kumiko-headless@0.8.1

## 0.8.0

### Patch Changes

- Updated dependencies [f34af9a]
- Updated dependencies [dff4123]
  - @cosmicdrift/kumiko-framework@0.8.0
  - @cosmicdrift/kumiko-headless@0.8.0

## 0.7.0

### Minor Changes

- bcf43b6: es-ops: `SeedMembershipRow` exposes `streamTenantId` (stream-tenant aus `kumiko_events.v1`) neben dem payload-`tenantId`. Seed-Authors müssen den `kumiko_events`-JOIN nicht mehr selbst bauen — `m.streamTenantId` ist der korrekte Wert für `systemWriteAs`'s `tenantIdOverride` wenn das Aggregate von einem fremden Executor angelegt wurde (typisches `seedTenantMembership(by=systemAdmin)`-Pattern).

### Patch Changes

- Updated dependencies [bcf43b6]
  - @cosmicdrift/kumiko-framework@0.7.0
  - @cosmicdrift/kumiko-headless@0.7.0

## 0.6.0

### Minor Changes

- 8489d18: feat(es-ops): Phase 1.5 — tenantIdOverride + dry-run-validator + E2E-Test + Doku

  Phase 1.5 schließt die Lücken aus Phase 1 die den ersten Driver-Use-Case
  (publicstatus admin-roles) blockten. Siehe Retro:
  `kumiko-platform/docs/plans/features/es-ops-phase1-retro.md` (PR #9).

  **A1 — tenantIdOverride:**
  `SeedMigrationContext.systemWriteAs(qn, payload, tenantIdOverride?)`.
  Default SYSTEM_TENANT_ID (unverändert für System-scope-Aggregates wie
  config-values). Mit override: `createSystemUser(tenantIdOverride)` als
  Executor, damit der Event-Store-Executor den Aggregate-Stream im
  richtigen Tenant findet. Fix für die `version_conflict`-Klasse-Bug
  (Memory `feedback_event_store_tenant_consistency.md`).

  **A2 — dry-run-validator:**
  Runner parsed seed-files vor `migration.run()` per regex
  `systemWriteAs\(["']([^"']+)["']`, sammelt handler-QNs, validiert
  gegen `registry.getWriteHandler(qn)`. Fail-fast mit klarer Message

  - Datei + QN statt zur Runtime "handler not found". Catched camelCase-
    typos (kebab-case-vs-camelCase Drift) + andere QN-Drift zur Boot-Zeit.
    runProdApp reicht den richtigen Registry rein (`registry` neu in
    RunPendingSeedMigrationsArgs).

  **A3 — E2E-Test:**
  `packages/bundled-features/src/__tests__/es-ops-e2e.integration.ts`
  mit `setupTestStack`-Pattern: tenant+config Features echt geladen,
  echtes Membership-Aggregate via TenantHandlers.addMember im Demo-Tenant,
  seed-migration ruft update-member-roles mit tenantIdOverride → write
  geht durch, Marker landed, Event in Store, Read-Model aktualisiert.
  Plus typo-Test: seed mit camelCase fail-t Dry-Run mit
  `/dry-run found.*unknown handler-QN/`. **TDD-First**: ohne A1+A2 wäre
  der test rot.

  **A4 — Doku:**
  `framework/src/es-ops/README.md` erweitert um „Wann brauche ich
  tenantIdOverride?" + „Deployment-Anforderungen" (Docker COPY, Idempotenz,
  Multi-Replica) + „Lokaler Smoke vor Push". Recipe-README + seed-files
  auf neue API aktualisiert.

  **A5 — Smoke-Skript-Template:**
  `samples/recipes/seed-migration/scripts/smoke.ts` als copy-paste-Template
  für App-Authors: Bun-runnable, offline (read-only, kein DB-Write),
  validiert Module-Load + QN-Resolution + System-User-Access. Recipe-
  README dokumentiert Pflicht-Pattern.

  **Bonus-Fix:**
  `tenant:write:create`-access auf `["system", "SystemAdmin"]` erweitert
  (symmetrisch zu update-member-roles). Aufgedeckt durch Recipe-Smoke +
  initial-tenants-Seed. Pinning-Test in `tenant.integration.ts` updated.

  **Test-State:** 45/45 grün (Pre-Push). Typecheck clean. Biome clean.
  as-cast-Audit clean. Guard-silent-skip clean. Recipe-Smoke clean.

  **Folge-Step (separater PR):** publicstatus driver-sample reaktivieren
  mit lokalem Pre-Push-Smoke gegen publicstatus' echtes Feature-Set.

### Patch Changes

- Updated dependencies [8489d18]
  - @cosmicdrift/kumiko-framework@0.6.0
  - @cosmicdrift/kumiko-headless@0.6.0

## 0.5.2

### Patch Changes

- 4f0d781: fix(tenant): updateMemberRoles erlaubt "system"-Rolle (symmetrisch zu create)

  Drift innerhalb des tenant-Features: `tenant:write:create` akzeptierte
  `["system", "SystemAdmin"]`, `tenant:write:update-member-roles` aber
  nur `["SystemAdmin"]`. Konsequenz: ops-tooling und seed-migrations
  (`createSystemUser` mit `roles: ["system"]`) konnten den Handler nicht
  aufrufen — `access_denied`.

  Live entdeckt beim ersten Driver-Sample der es-ops Phase 1: publicstatus
  seed `2026-05-20-fix-admin-roles.ts` rief `update-member-roles` via
  `systemWriteAs` → access_denied → Pod CrashLoopBackOff.

  Plus access-rule-Pinning-Test in `tenant.integration.ts`-scenario-7.

- Updated dependencies [4f0d781]
  - @cosmicdrift/kumiko-framework@0.5.2
  - @cosmicdrift/kumiko-headless@0.5.2

## 0.5.1

### Patch Changes

- 0e00015: fix(es-ops): path.resolve statt path.join für seedsDir → seed-files

  Bun's `await import()` braucht absolute Pfade. Wenn der App-Author
  `runProdApp({ seedsDir: "./seeds" })` setzt (relativ), würde
  `path.join("./seeds", "foo.ts")` einen relativen Pfad liefern → Bun's
  Import-Resolver such relativ zum `runner.ts`-Modul (nicht zum
  `process.cwd()`) → `Cannot find module 'seeds/...' from '<runner-path>'`.

  `path.resolve` löst gegen `process.cwd()` auf → absolute Pfade →
  Import funktioniert. Aufgedeckt beim ersten Live-Boot der publicstatus-
  Driver-Migration (Pod CrashLoopBackOff).

- Updated dependencies [0e00015]
  - @cosmicdrift/kumiko-framework@0.5.1
  - @cosmicdrift/kumiko-headless@0.5.1

## 0.5.0

### Minor Changes

- 7ff69ab: feat(es-ops): Phase 1 — file-based seed-migrations

  Neues first-class Operations-Pattern fürs Framework. Liefert `seed-migrations`
  als drizzle-migrate-equivalent für Event-Sourcing-Aggregate-Updates die
  idempotent-Seeder nicht erfassen können (z.B. „Member hat schon eine
  Rolle, aber jetzt soll noch eine dazukommen").

  Public-API:

  - `runProdApp({ seedsDir })` — Auto-apply pending Migrations beim Boot
  - `SeedMigration`-Interface (default-Export einer `seeds/<id>.ts`-File)
  - `SeedMigrationContext` mit `systemWriteAs` (ruft existing write-handler
    als System-User) + Read-Helpers (`findUserByEmail`,
    `findMembershipsOfUser`, `findTenants`)
  - CLI: `bunx kumiko ops seed:new|status|apply`
  - Tracking-Table `kumiko_es_operations` mit `operation_type`-Discriminator
    (vorbereitet auf Phase 2+ Operations: projection-rebuild, event-replay,
    stream-migration, ...)
  - Env-Flags: `KUMIKO_SKIP_ES_OPS=1` (alle skippen für Recovery),
    `KUMIKO_SKIP_ES_OPS_<ID>=1` (einzelne kaputte skippen)

  Garantien: single-run via tracking, atomic via per-migration-Tx,
  chronological order via filename-prefix, fail-stop bei Failure (kein
  Partial-Apply), ES-konform via Handler-Dispatch.

  Sub-path-Export: `@cosmicdrift/kumiko-framework/es-ops`

  Plan-Doc: `kumiko-platform/docs/plans/features/es-ops.md`
  Recipe: `samples/recipes/seed-migration/`
  Driver-Use-Case: publicstatus admin-roles-drift (parallel-Branch
  `feat/es-ops-driver-admin-roles`).

  Phase 2+ skizziert + offen markiert — Implementation pro Use-Case.

### Patch Changes

- Updated dependencies [7ff69ab]
  - @cosmicdrift/kumiko-framework@0.5.0
  - @cosmicdrift/kumiko-headless@0.5.0

## 0.4.1

### Patch Changes

- 010b410: feat(auth-email-password): "Bestätigungs-Mail erneut senden" im LoginScreen

  LoginScreen bietet bei reason=email_not_verified jetzt einen Resend-Link
  im Fehler-Banner — der existierende `requestEmailVerification`-Endpoint
  wird direkt aufgerufen, der Banner wechselt nach Erfolg zum Info-Variant
  ("Wir haben dir eine neue Bestätigungs-Mail geschickt.").

  UX-Details:

  - Bei 429 → inline-Hint "Bitte warte kurz und versuche es erneut."
  - Bei Netzwerk/sonstigen Fehlern → inline-Hint "Konnte nicht senden."
  - Anti-Typo-Gate: ändert der User die Email-Eingabe nach dem Login-Fail,
    verschwindet der Resend-Link — sonst würde Resend silent-success an die
    geänderte (potentiell typoed) Adresse gehen ohne User-Feedback.
  - Andere Failure-Codes (invalid_credentials etc.) zeigen weiterhin keinen
    Resend-Link.

  i18n: 4 neue Keys (DE+EN) im `auth.login.resend*`-Namespace, additive.
  Apps die ihre Translations override-en müssen nichts ändern.

  Additive UI-Feature — keine API-Breaks, keine Schema-Migration.

- Updated dependencies [010b410]
  - @cosmicdrift/kumiko-framework@0.4.1
  - @cosmicdrift/kumiko-headless@0.4.1

## 0.4.0

### Minor Changes

- 825e7d2: Visual-Tree V.1.4 → V.1.6 — Feature-complete Editor + Folder-Hierarchy + Roving-tabindex.

  **V.1.4** — explicit `folder?: string` Schema-Field auf text-block-entity. Slug bleibt
  kebab-only validiert, Folder explizit gesetzt. Tree gruppiert via `groupBlocksByFolder`
  (ersetzt `groupBlocksBySlugPrefix`). `Subscribe<T>` Signature um optional `emitError`
  erweitert für explicit async-error-Pfade. ProviderBranch zeigt Error-Banner mit
  Retry-Button. Drift-Test pinnt seedTextBlock-vs-set.write Slug-Validation.

  **V.1.4b** — URL-State-Routing für Editor-Target via `nav.searchParams`. F5 + Back-Button
  stellen den Editor-State wieder her. Format: `?t=text-content:edit&a_slug=...&a_lang=...`.
  Plus `useDispatchTarget` hook ersetzt globalen `dispatchTarget` als empfohlenen Production-
  Pfad (legacy bleibt für Test-Hooks).

  **V.1.5** — Arrow-Key-Navigation (`<aside role="tree">`, ARIA-tree-Pattern) + SSE-driven
  Tree-Refresh. `ClientFeatureDefinition.treeEntities?: string[]` listet Entity-Namen pro
  Provider; live-events triggern provider-re-mount → Stale-Tree-state="stub"→"filled"
  flippt nach save automatisch.

  **V.1.5c+d** — Active-Node-Highlight (explicit blue + 2px border-l + scrollIntoView),
  VS-Code-Polish (compact spacing, focus-visible, folder-icon-color text-amber, indent-
  guides per ancestor-depth), Folder-Wrapper für legal-pages ("📁 Legal" + slug-first
  Verschachtelung) und text-content ("📁 Content").

  **V.1.6** — Multi-level Folder-Splitting (`folder="page/marketing"` → nested folders,
  walk-or-create-pattern, folder/leaf-collision-tolerant). Roving-tabindex (nur focused-
  treeitem hat tabIndex=0, Tab cyclt aus dem Tree raus).

  35/35 kumiko check PASS, 13/13 group-blocks + 22/22 text-content integration tests grün.
  Browser + Keyboard lokal validated.

  **Breaking**: `TreeContext` Type entfernt (V.1.2 SR2-Rip — war nie genutzt). Provider sind
  session-bound: `TreeChildrenSubscribe = () => Subscribe<T>` statt `(ctx) => Subscribe<T>`.

  **V.1.7-Followups**: useEffect-deps in VisualTree-focus-init (Performance), Cancellation-
  Token in TreeProvider's fetch (emit-after-unmount-warning), inline-rename, drag-drop,
  file-icons per slug-extension, parent-jump bei ArrowLeft auf collapsed-item.

### Patch Changes

- Updated dependencies [825e7d2]
  - @cosmicdrift/kumiko-framework@0.4.0
  - @cosmicdrift/kumiko-headless@0.4.0

## 0.3.0

### Minor Changes

- 0.3.0 bringt zwei neue Subsysteme (Step-Engine Tier-3 + Visual-Tree) plus
  eine AST-Codemod-Pipeline als Vorarbeit für den L2-AI-Layer.

  ### Breaking Changes

  - `skipTransitionGuard` → `unsafeSkipTransitionGuard` (Rename in
    feature-ast + engine). Der `unsafe`-Prefix macht die Tragweite des
    Casts sichtbar und ist konsistent zur `unsafeProjectionUpsert`- und
    `r.rawTable`-Konvention. Migration: 1:1-Ersetzung, keine Verhaltens-Änderung.

  ### Features

  - **Step-Engine M.4 — Tier-3 Workflow-Engine.** Neue Step-Vocabulary
    `wait`, `waitForEvent`, `retry` ermöglicht persistierte Long-Running-Flows
    über Job-Boundaries hinweg. Q7 Snapshot-at-Start hängt jedem Step-Run
    einen SHA-256-Fingerprint des Aggregat-Zustands an, sodass Replays
    deterministisch gegen den ursprünglichen Eingangszustand laufen.
  - **Visual-Tree V.1.x — Tree-API + Editor-Panel.** Neue `VisualTree`-
    Component plus TreeProvider-Pattern; erste TreeProviders für
    `text-content` und `legal-pages` (CMS-light + Impressum/Privacy).
    Fundament für den späteren No-Code-Designer (~3000 LOC, 98 Tests).
  - **Codemod-Pipeline.** AST-basierte Patcher-Module für strukturelle
    Feature-Edits — wird vom kommenden L2-AI-Layer als Tool-Surface
    verwendet, ist aber eigenständig nutzbar für ts-morph-style Migrationen.
  - **user-data-rights Sample-Recipe.** DSGVO Art. 15/17/18/20 vollständig
    als Sample-Recipe (`samples/recipes/`) inklusive README — zeigt die
    Export- und Forget-Pipeline gegen den `compliance-profiles`-Default
    (`eu-dsgvo`).

  ### Fixes

  - `tier-engine`: auto-default-tier-Hook benutzt jetzt `ctx.db.raw` für
    Event-Store-Operationen (#37, vorher: stiller Bug, 22 Tage live).
  - `engine`: unsafe-projection-upsert nutzt `as never` statt `as any` —
    schmaler Cast-Surface, weniger Compiler-Knebel.
  - `visual-tree`: runtime-isolation marker für client-konsumierte Files,
    damit der Multi-Entry-Build den richtigen Bundle-Split bekommt.
  - `feature-ast`: vollständiger `unsafeSkipTransitionGuard`-Rename (war
    in zwei Modulen noch der alte Name).
  - `framework`: Error-Reasons + `noConsole`-Lint + No-Date-API-Guard
    wieder push-ready.

  ### Library-Updates

  hono 4.12, jose 6.2, stripe 22.1, meilisearch 0.58, marked 18,
  bun-types 1.3.13, lucide-react 1.14, bullmq 5.76, ioredis 5.10,
  i18next 26.0, react + radix-ui-primitives auf aktuelle Minors.

### Patch Changes

- Updated dependencies
  - @cosmicdrift/kumiko-framework@0.3.0
  - @cosmicdrift/kumiko-headless@0.3.0

## 0.2.3

### Patch Changes

- @cosmicdrift/kumiko-framework@0.2.3
- @cosmicdrift/kumiko-headless@0.2.3

## 0.2.2

### Patch Changes

- 7a7da3e: Re-publish 0.2.1 → 0.2.2 mit korrekt aufgelösten cross-package-Versionen.
  0.2.1 hatte `workspace:*` als Wert in den dependencies (npm publish ohne
  yarn-pack rewrite), Konsumenten bekamen "Workspace not found".

  publish-with-oidc.sh nutzt jetzt `yarn pack` (rewrited workspace:\*) +
  `npm publish <tarball>` (OIDC + provenance).

- Updated dependencies [7a7da3e]
  - @cosmicdrift/kumiko-framework@0.2.2
  - @cosmicdrift/kumiko-headless@0.2.2

## 0.2.1

### Patch Changes

- 48b7f6a: CI: switch publish to npm-CLI with OIDC Trusted Publishing + provenance.
  No source changes — verifies the new publish path produces a verified-
  provenance attestation on npmjs.com instead of token-based publish.
- Updated dependencies [48b7f6a]
  - @cosmicdrift/kumiko-framework@0.2.1
  - @cosmicdrift/kumiko-headless@0.2.1

## 0.2.0

### Minor Changes

- 6c70b6f: fix(tenant): seedTenant idempotent gegen Event-Store-Projection-Drift.

  Verhindert version_conflict beim App-Boot wenn Aggregat existiert aber
  Projection-Row fehlt (rebuild-drift, async-lag, manueller DB-Eingriff).

### Patch Changes

- Updated dependencies [6c70b6f]
  - @cosmicdrift/kumiko-framework@0.2.0
  - @cosmicdrift/kumiko-headless@0.2.0

## 0.1.0

### Minor Changes

- 59ba6d7: Initial public release of Kumiko — AI-native backend builder.

  What ships in 0.1.0:

  - **Engine** (`@cosmicdrift/kumiko-framework`): `defineFeature`, `r.entity`, `r.writeHandler`, `r.queryHandler`, `r.projection`, `r.multiStreamProjection`, `r.hook`, `r.translations`, `r.crud`, `r.referenceData`, `r.screen`, `r.nav`, `r.authClaims`, full lifecycle pipeline with field-level access checks
  - **Pipeline** (`@cosmicdrift/kumiko-framework`): `createDispatcher`, JWT auth via jose, Zod schema validation, role-based access checks, command/write/query split
  - **DB** (`@cosmicdrift/kumiko-framework`): Drizzle helpers (`buildDrizzleTable`, `applyCursorQuery`), CRUD executor, Postgres dialect, optimistic locking, soft delete, multi-tenant scoping
  - **Event sourcing** (`@cosmicdrift/kumiko-framework`): aggregate streams, single + multi-stream projections, event upcasters, asOf queries, archive support, AsyncDaemon-pattern dispatcher
  - **Bundled features** (`@cosmicdrift/kumiko-bundled-features`): auth-email-password, sessions, tenants, users, jobs, secrets, file-provider-s3, mail-transport-smtp/inmemory, billing-foundation, cap-counter, channel-in-app, delivery, feature-toggles, legal-pages
  - **Renderer** (`@cosmicdrift/kumiko-renderer`, `@cosmicdrift/kumiko-renderer-web`): schema-driven CRUD UI for React + Expo Web, override paths, list debounce, theme tokens
  - **Headless** (`@cosmicdrift/kumiko-headless`): view-models for list/edit screens, locale-aware
  - **Dev server** (`@cosmicdrift/kumiko-dev-server`): `runDevApp`, `runProdApp`, `kumiko-build` for production bundles (client + server), Docker-ready
  - **Realtime** (`@cosmicdrift/kumiko-dispatcher-live`): SSE broadcast across tenants, Redis Pub/Sub backend
  - **CLI** (`bin/kumiko.ts`): interactive dev menu, test runners, check pipeline (Biome + TypeScript + 18 guards + Vitest)

  This is a pre-1.0 release — APIs may change between minor versions. Breaking changes will be documented per release.

### Patch Changes

- Updated dependencies [59ba6d7]
  - @cosmicdrift/kumiko-framework@0.1.0
  - @cosmicdrift/kumiko-headless@0.1.0
