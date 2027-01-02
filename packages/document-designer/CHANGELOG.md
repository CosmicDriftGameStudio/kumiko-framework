# @cosmicdrift/kumiko-document-designer

## 0.432.0

### Patch Changes

- 8051594: The company data screen has a field for the company name, and documents print it.
  
  <!-- kumiko-changes
  feature: tenant
  type: improvement
  title: Company name in the company data screen
  detail: First field of the contact section and first letterhead line. `{{tenantName}}` in document PDFs prints it when set and the tenant's name otherwise. `readCompanyName` from `renderer-mail-html` returns the same name for table PDFs.
  -->
- Updated dependencies [f618d02]
- Updated dependencies [8051594]
- Updated dependencies [20c4c0e]
- Updated dependencies [72ad680]
- Updated dependencies [0799865]
- Updated dependencies [8051594]
- Updated dependencies [c29d58e]
- Updated dependencies [dc4aa07]
- Updated dependencies [e8fddbf]
- Updated dependencies [f1cb54c]
- Updated dependencies [8e32c03]
- Updated dependencies [c29d58e]
- Updated dependencies [cdb251a]
- Updated dependencies [f618d02]
- Updated dependencies [f618d02]
- Updated dependencies [f618d02]
- Updated dependencies [ead5184]
- Updated dependencies [097fc11]
- Updated dependencies [1afe590]
- Updated dependencies [37861ff]
- Updated dependencies [d525583]
- Updated dependencies [a0b91e6]
- Updated dependencies [51f369b]
- Updated dependencies [dc4aa07]
- Updated dependencies [1dfd7b0]
- Updated dependencies [0799865]
- Updated dependencies [aec85ed]
- Updated dependencies [f618d02]
- Updated dependencies [8051594]
- Updated dependencies [8051594]
- Updated dependencies [ca7ff5a]
- Updated dependencies [8051594]
- Updated dependencies [395f852]
- Updated dependencies [cdb251a]
- Updated dependencies [dc4aa07]
- Updated dependencies [1dfd7b0]
- Updated dependencies [f618d02]
- Updated dependencies [c29d58e]
- Updated dependencies [8e32c03]
- Updated dependencies [a171880]
- Updated dependencies [dc4aa07]
- Updated dependencies [0799865]
- Updated dependencies [0799865]
- Updated dependencies [c29d58e]
- Updated dependencies [c29d58e]
- Updated dependencies [cdb251a]
- Updated dependencies [8051594]
- Updated dependencies [c29d58e]
- Updated dependencies [f618d02]
- Updated dependencies [c29d58e]
- Updated dependencies [c29d58e]
- Updated dependencies [865cec8]
  - @cosmicdrift/kumiko-bundled-features@0.432.0
  - @cosmicdrift/kumiko-renderer@0.432.0
  - @cosmicdrift/kumiko-types@0.432.0
  - @cosmicdrift/kumiko-framework@0.432.0

## 0.431.0

### Patch Changes

- c6d4c3e: Data export mails, billing hints and a few translations say what actually happens.
  
  <!-- kumiko-changes
  feature: user-data-rights
  type: fix
  title: Data export mails no longer claim a break-in when an admin requested the export
  detail: The export ready and export failed mails name an admin as a possible requester. Also corrected: the consent hint (tick all boxes), the scheduled-cancellation error, the reset dialog of mail templates, informal French app texts, and the Spanish word for tenant. The English restore dialog of mail templates now says "standard version" and "Restore" instead of "system template" and "Reset". The German, Spanish, French and Italian texts for the trial run's model choice now say that platform connections are rejected, and the empty record search says that only the 200 newest records are searched.
  -->
- 4b79d43: Saving a mail template keeps the editor on screen, so text typed and buttons pressed right after "Save" are no longer lost.
  
  <!-- kumiko-changes
  feature: document-designer
  type: fix
  title: Saving a mail template no longer loses what you type next
  detail: Saving remounted the whole mail editor once the reload had finished. Text typed in between was dropped, the page jumped to the top and a click on "More settings" could get lost; the first save of a template showed a loading screen on top. The editor now stays mounted through a save and a publish and takes over the stored state. Reset, copy and a language switch still load the editor from the stored row.
  -->
- d9b3cca: Web apps can opt in to a privacy page with one box per action (`privacy-center`) and to a one-card report page (`report-page`, needs `helpdeskClient()` from `helpdesk/web`), both through `adaptSchema`. The mail editor shows labelled fields, full language names, example values in place of placeholder names and a taller preview. An incomplete verification link offers to send a new one.
  
  <!-- kumiko-changes
  feature: user-data-rights
  type: improvement
  title: Optional one-box privacy and report pages, plainer mail editor
  detail: Opt in through adaptSchema with privacy-center and report-page. Apps that do not opt in keep their pages.
  -->
- e7f1751: Record pages can show a "next step" box, a history feed and a closed "all details" section; lists are calmer.
  
  Multiline table columns get the free width, the "used by" list in the document designer shows short names in full, and the sections of a single page without a record use normal headings.
  
  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: Next-step box, history feed and due dates on record pages and lists
  detail: projectionDetail takes nextStep, related lists take display "history", fields sections take collapsed, list columns take display "due". Lists with five rows or fewer show no search field, the idle sort arrow appears on hover or focus, and a row menu holding only the automatic Edit of a clickable row is gone when the opened page offers editing itself.
  -->
  
  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: Record pages on phones keep the main action within thumb reach
  detail: On phones the primary header action of a record page is a wide button at the bottom edge, the record is named once in the shell bar, and the phone number and contact action of the next-step box are two buttons side by side. A history feed never sits in a card and has a small muted heading. With a bottom menu bar, sticky footers stand above it and an arrow before the record name leads back to the list; the phone number never wraps. A history feed and phone dashboard lists align flush with their headings, folded history text skips blank lines, drawers use the content surface on phones too, and the actions of a closed section sit in its title row once it is open. Opening a section scrolls it into view.
  -->
  
  Existing options: collapsed, iconByValue, nextStep, dueField, noteField, contact, phoneField and action replace nothing. No section option starts closed (hideOnNarrow and tabs hide differently); no option maps a select value of a row to an icon (select options carry no icon); no detail option draws a box with a headline, due date, note and call target (header, metrics and actions have no phone link or due pill), and nextStep with its fields is that one box, each field optional because a record may lack it.
- d9b3cca: Calmer forms and short lists in the browser, and a database search adapter for apps without a search server.
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: Forms and settings look the same everywhere
  detail: Switch-only settings save at once and offer Undo. An action form without inputs opens as a dialog. Read-only values show as text, destructive actions stand apart from Save, and short lists drop search, filters and columns that say the same everywhere.
  -->
  
  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: List search can run on the database
  detail: createDatabaseSearchAdapter matches plaintext fields without a search server. Fields with personal data still need the search server.
  -->
  
  <!-- kumiko-changes
  feature: mail-foundation
  type: improvement
  title: Test your mail server and see how the sender looks
  detail: mail-foundation:write:send-test mails the calling admin's own address through the stored settings, limited to 10 per hour, with plain-language reasons. The choices and the sender address field now say who sends and how to add a name.
  -->
  
  A settings mask can carry action buttons; the mail settings have "Send test email".
  The notification pages say at the top whether an alarm reaches you, with one button to try or fix it. New options of the delivery feature: `pushStartsOn` hides phone switches until that date and names it, `audienceNoteKey` adds one sentence about who gets alarms.
  The single switch for marketing mail shows "on" while any marketing type is still on, so switching it off reaches every type and Undo never turns one on.
  
  Existing options: `hidden` and `hideOnNarrow` are fixed per screen, but only the loaded rows say whether a column tells them apart (`onlyWhenDiffering`); a status column must stay even when all rows agree, so this cannot apply to every column.
- d9b3cca: The mail editor shows subject, text, preview and test mail; everything else is folded away.
  
  The list of platform templates no longer has the column "Used by", so titles keep their words whole; the customisations drawer names the uses.
  
  <!-- kumiko-changes
  feature: document-designer
  type: improvement
  title: Simple view in the mail editor
  detail: When the mail goes out under its name, subject, text and hint at the end on the left, live preview with "send me a test mail" on the right, one bar to save and publish that says from when on recipients get the text. Above the text stay bold, italic, link and placeholder. Block tools, comparison with the standard text, placeholders, files, sender, layout, chrome, usage and versions are under "More settings", which stays open across a save. The language choice shows only with more than one language. The edit/preview switch and the header buttons are gone.
  -->
- Updated dependencies [d9b3cca]
- Updated dependencies [d9b3cca]
- Updated dependencies [ebc9ea7]
- Updated dependencies [d9b3cca]
- Updated dependencies [7b8e1b2]
- Updated dependencies [d9b3cca]
- Updated dependencies [d9b3cca]
- Updated dependencies [d9b3cca]
- Updated dependencies [d9b3cca]
- Updated dependencies [c6d4c3e]
- Updated dependencies [d9b3cca]
- Updated dependencies [c6d4c3e]
- Updated dependencies [e5e8cff]
- Updated dependencies [e7f1751]
- Updated dependencies [38cdf97]
- Updated dependencies [d9b3cca]
- Updated dependencies [d9b3cca]
- Updated dependencies [cb2607b]
- Updated dependencies [c6d4c3e]
- Updated dependencies [80c75c0]
- Updated dependencies [565cb98]
- Updated dependencies [565cb98]
- Updated dependencies [65a8ea5]
- Updated dependencies [e5e8cff]
- Updated dependencies [e7f1751]
- Updated dependencies [838379e]
- Updated dependencies [d9b3cca]
- Updated dependencies [d9b3cca]
- Updated dependencies [c28f1db]
- Updated dependencies [4da962c]
- Updated dependencies [0c9a406]
- Updated dependencies [813398d]
- Updated dependencies [e791d30]
- Updated dependencies [a91c571]
- Updated dependencies [e7f1751]
- Updated dependencies [87b46ca]
- Updated dependencies [d9b3cca]
- Updated dependencies [d9b3cca]
- Updated dependencies [d9b3cca]
- Updated dependencies [e5e8cff]
- Updated dependencies [d9b3cca]
- Updated dependencies [4b79d43]
- Updated dependencies [838379e]
- Updated dependencies [d9b3cca]
- Updated dependencies [bea9de4]
- Updated dependencies [d9b3cca]
- Updated dependencies [d9b3cca]
- Updated dependencies [968422d]
- Updated dependencies [e7f1751]
- Updated dependencies [bf9bc78]
- Updated dependencies [598175c]
- Updated dependencies [e5e8cff]
- Updated dependencies [f25c642]
- Updated dependencies [40aaf41]
- Updated dependencies [a91c571]
- Updated dependencies [d9b3cca]
- Updated dependencies [d9b3cca]
- Updated dependencies [e33c839]
- Updated dependencies [4d948bf]
- Updated dependencies [d9b3cca]
- Updated dependencies [d9b3cca]
- Updated dependencies [565cb98]
- Updated dependencies [d03a358]
- Updated dependencies [98b8aa7]
- Updated dependencies [d9b3cca]
- Updated dependencies [d9b3cca]
- Updated dependencies [d9b3cca]
- Updated dependencies [d9b3cca]
- Updated dependencies [17c5fe6]
- Updated dependencies [d9b3cca]
- Updated dependencies [d9b3cca]
- Updated dependencies [60cf333]
- Updated dependencies [27202bb]
- Updated dependencies [c6d4c3e]
  - @cosmicdrift/kumiko-types@0.431.0
  - @cosmicdrift/kumiko-framework@0.431.0
  - @cosmicdrift/kumiko-renderer@0.431.0
  - @cosmicdrift/kumiko-bundled-features@0.431.0

## 0.430.0

### Minor Changes

- c833a6c: The template overview and the layout editor take their German texts from `@cosmicdrift/kumiko-locale-de`, like every bundled feature. The bundle shared by server and client (`DOCUMENT_DESIGNER_I18N`) carried a second, identical copy of 419 German texts and is now English only. The texts of the PDF template editor keep the German and Spanish copy the package ships.
  
  <!-- kumiko-changes
  feature: document-designer
  type: breaking
  title: German texts of the template overview come from the German language package
  detail: The bundle shared by server and client held the German text next to the English one, and locale-de held the same 419 texts again. Apps that mount `localeDe()` and `localeDeClient()` see the same texts as before; with `address: "formal"` the formal wording now has a single source. An app that shows the document designer in German without the language package sees these texts in English.
  migration: Check that the app mounts `localeDe()` on the server and `localeDeClient()` on the client if it shows the document designer in German. Nothing to do when it does.
  affects: documentDesignerClient, document-designer
  -->

### Patch Changes

- bd38d90: Sort string arrays with an explicit code-point comparator (`compareByCodepoint`, now shared from `@cosmicdrift/kumiko-types/compare-by-codepoint`), and bound two regex matches (search hint trimming, login email check).
  
  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: One locale-independent string comparator for every sort
  detail: `compareByCodepoint` now lives in `@cosmicdrift/kumiko-types/compare-by-codepoint` (re-exported from `@cosmicdrift/kumiko-framework/utils`) and replaces the default comparator and private copies; order is unchanged. Email plausibility checks reject input over 254 characters before matching.
  -->
- Updated dependencies [6806e5e]
- Updated dependencies [f3f62b0]
- Updated dependencies [facdca5]
- Updated dependencies [04c42b0]
- Updated dependencies [355c358]
- Updated dependencies [6ba812b]
- Updated dependencies [dd2d8cc]
- Updated dependencies [27262a2]
- Updated dependencies [2ead751]
- Updated dependencies [162af6d]
- Updated dependencies [c7a62af]
- Updated dependencies [34a2e7d]
- Updated dependencies [c92c72b]
- Updated dependencies [355c358]
- Updated dependencies [c467101]
- Updated dependencies [14e4a79]
- Updated dependencies [30b0a1e]
- Updated dependencies [04b0add]
- Updated dependencies [d14316f]
- Updated dependencies [8d1f9c6]
- Updated dependencies [511aaef]
- Updated dependencies [a4cc21b]
- Updated dependencies [14e4a79]
- Updated dependencies [65d77b8]
- Updated dependencies [2f4ccc0]
- Updated dependencies [30b0a1e]
- Updated dependencies [30b0a1e]
- Updated dependencies [6630193]
- Updated dependencies [511aaef]
- Updated dependencies [511aaef]
- Updated dependencies [f36f8b6]
- Updated dependencies [4847d8e]
- Updated dependencies [6c5ad28]
- Updated dependencies [12805fb]
- Updated dependencies [593933f]
- Updated dependencies [c79b951]
- Updated dependencies [30b0a1e]
- Updated dependencies [26ae8a2]
- Updated dependencies [ffa43f4]
- Updated dependencies [161758b]
- Updated dependencies [1d6ab19]
- Updated dependencies [9f8f749]
- Updated dependencies [e57a841]
- Updated dependencies [b7405ec]
- Updated dependencies [b51369c]
- Updated dependencies [3682433]
- Updated dependencies [3e4a529]
- Updated dependencies [f068f72]
- Updated dependencies [df52433]
- Updated dependencies [162af6d]
- Updated dependencies [48948de]
- Updated dependencies [08d6eae]
- Updated dependencies [f6ec743]
- Updated dependencies [373c29e]
- Updated dependencies [3611e98]
- Updated dependencies [4178b8e]
- Updated dependencies [30db466]
- Updated dependencies [12805fb]
- Updated dependencies [162af6d]
- Updated dependencies [fdf3aaa]
- Updated dependencies [355c358]
- Updated dependencies [247c8c7]
- Updated dependencies [0aadb06]
- Updated dependencies [047506b]
- Updated dependencies [3a06e7c]
- Updated dependencies [50aa2c2]
- Updated dependencies [8b8346c]
- Updated dependencies [57ec943]
- Updated dependencies [8d1f9c6]
- Updated dependencies [14e4a79]
- Updated dependencies [20977d4]
- Updated dependencies [61653bc]
- Updated dependencies [2b402bc]
- Updated dependencies [0799600]
- Updated dependencies [7d0b76d]
- Updated dependencies [a4ab242]
- Updated dependencies [2dd809a]
- Updated dependencies [30b0a1e]
- Updated dependencies [05177ad]
- Updated dependencies [d14316f]
- Updated dependencies [35d1f03]
- Updated dependencies [30b0a1e]
- Updated dependencies [71916b0]
- Updated dependencies [5c0ca7b]
- Updated dependencies [6c5ad28]
- Updated dependencies [48948de]
- Updated dependencies [94ecf12]
- Updated dependencies [55a72f9]
- Updated dependencies [48948de]
- Updated dependencies [6c5ad28]
- Updated dependencies [5c0ca7b]
- Updated dependencies [217a4ca]
- Updated dependencies [24736a3]
- Updated dependencies [48948de]
- Updated dependencies [f3f62b0]
- Updated dependencies [3611e98]
- Updated dependencies [11aae1e]
- Updated dependencies [3611e98]
- Updated dependencies [3611e98]
- Updated dependencies [d1ca1ea]
- Updated dependencies [3611e98]
- Updated dependencies [55a72f9]
- Updated dependencies [2ead751]
- Updated dependencies [6c5ad28]
- Updated dependencies [30b0a1e]
- Updated dependencies [30b0a1e]
- Updated dependencies [6c5ad28]
- Updated dependencies [29fd9b0]
- Updated dependencies [1b09d0a]
- Updated dependencies [48948de]
- Updated dependencies [30b0a1e]
- Updated dependencies [71916b0]
- Updated dependencies [c5fda28]
- Updated dependencies [f3f62b0]
- Updated dependencies [3611e98]
- Updated dependencies [2ead751]
- Updated dependencies [57f6199]
- Updated dependencies [1b09d0a]
- Updated dependencies [3611e98]
- Updated dependencies [805d5b8]
- Updated dependencies [2165314]
- Updated dependencies [2165314]
- Updated dependencies [2165314]
- Updated dependencies [2165314]
- Updated dependencies [2165314]
- Updated dependencies [2165314]
- Updated dependencies [20977d4]
- Updated dependencies [14e4a79]
- Updated dependencies [48948de]
- Updated dependencies [4bb41b9]
- Updated dependencies [bf1becc]
- Updated dependencies [d14316f]
- Updated dependencies [00a7475]
- Updated dependencies [27262a2]
- Updated dependencies [48948de]
- Updated dependencies [bf2919e]
- Updated dependencies [48948de]
- Updated dependencies [7fdfc87]
- Updated dependencies [bf1becc]
- Updated dependencies [bf1becc]
- Updated dependencies [bf1becc]
- Updated dependencies [4ae6f97]
- Updated dependencies [bf1becc]
- Updated dependencies [bf1becc]
- Updated dependencies [bf1becc]
- Updated dependencies [3860f06]
- Updated dependencies [4c02bd1]
- Updated dependencies [355c358]
- Updated dependencies [0e9b6a7]
- Updated dependencies [6f5f597]
- Updated dependencies [34231e8]
- Updated dependencies [886f944]
- Updated dependencies [30b0a1e]
- Updated dependencies [5626c68]
- Updated dependencies [4ceb853]
- Updated dependencies [4ceb853]
- Updated dependencies [4ceb853]
- Updated dependencies [4ceb853]
- Updated dependencies [4ceb853]
- Updated dependencies [4ceb853]
- Updated dependencies [78a746c]
- Updated dependencies [78a746c]
- Updated dependencies [78a746c]
- Updated dependencies [78a746c]
- Updated dependencies [dc09dee]
- Updated dependencies [5333816]
- Updated dependencies [10c298e]
- Updated dependencies [c6416e0]
- Updated dependencies [e43322a]
- Updated dependencies [b19a833]
- Updated dependencies [70abccb]
- Updated dependencies [75675c5]
- Updated dependencies [6adea3b]
- Updated dependencies [2af3cc9]
- Updated dependencies [b394104]
- Updated dependencies [08a1b86]
- Updated dependencies [5d0ab00]
- Updated dependencies [b624a87]
- Updated dependencies [3888005]
- Updated dependencies [5bdefda]
- Updated dependencies [6c40854]
- Updated dependencies [b7b577c]
- Updated dependencies [6aea26f]
- Updated dependencies [30b0a1e]
- Updated dependencies [bd38d90]
- Updated dependencies [4feca80]
- Updated dependencies [b3d9f1f]
- Updated dependencies [119d022]
- Updated dependencies [d14316f]
- Updated dependencies [27262a2]
- Updated dependencies [2811b0a]
- Updated dependencies [c79b951]
- Updated dependencies [f242aea]
- Updated dependencies [1a4d85c]
- Updated dependencies [f3b5a87]
- Updated dependencies [76ccf1d]
- Updated dependencies [2eb44a4]
- Updated dependencies [3860f06]
- Updated dependencies [88b4241]
- Updated dependencies [1572ac9]
- Updated dependencies [d1800e3]
- Updated dependencies [3ac7d07]
- Updated dependencies [b23941a]
- Updated dependencies [6569592]
- Updated dependencies [cf52991]
- Updated dependencies [84e77de]
- Updated dependencies [27262a2]
- Updated dependencies [30b0a1e]
- Updated dependencies [e04deb8]
- Updated dependencies [25ea673]
- Updated dependencies [9b675d1]
- Updated dependencies [b0849f0]
- Updated dependencies [f4a8cba]
- Updated dependencies [1420b01]
- Updated dependencies [8e927c2]
- Updated dependencies [1d6ab19]
- Updated dependencies [4266566]
- Updated dependencies [c29f159]
- Updated dependencies [04c42b0]
- Updated dependencies [0782ed1]
- Updated dependencies [5404e3f]
  - @cosmicdrift/kumiko-bundled-features@0.430.0
  - @cosmicdrift/kumiko-renderer@0.430.0
  - @cosmicdrift/kumiko-framework@0.430.0
  - @cosmicdrift/kumiko-types@0.430.0

## 0.429.0

### Patch Changes

- Updated dependencies [3dd0ed4]
- Updated dependencies [b31e7ae]
- Updated dependencies [d508d24]
- Updated dependencies [1ef229e]
- Updated dependencies [fb2a00c]
- Updated dependencies [13d294f]
- Updated dependencies [fbfeef3]
- Updated dependencies [f7c390b]
- Updated dependencies [ab16add]
- Updated dependencies [6d9505a]
- Updated dependencies [b3d1644]
- Updated dependencies [ab16add]
- Updated dependencies [7eae4ea]
- Updated dependencies [b3d1644]
- Updated dependencies [b31e7ae]
- Updated dependencies [b31e7ae]
- Updated dependencies [835bb98]
- Updated dependencies [f94b4a5]
- Updated dependencies [dbbc5bc]
- Updated dependencies [171f309]
- Updated dependencies [b31e7ae]
- Updated dependencies [13d294f]
- Updated dependencies [97784f1]
- Updated dependencies [ab16add]
- Updated dependencies [7dcbcb7]
- Updated dependencies [5bae4b6]
- Updated dependencies [93fa598]
- Updated dependencies [b8e9686]
- Updated dependencies [b3d1644]
- Updated dependencies [ab16add]
- Updated dependencies [ab16add]
- Updated dependencies [13d294f]
- Updated dependencies [b31e7ae]
  - @cosmicdrift/kumiko-bundled-features@0.429.0
  - @cosmicdrift/kumiko-framework@0.429.0
  - @cosmicdrift/kumiko-types@0.429.0
  - @cosmicdrift/kumiko-renderer@0.429.0

## 0.428.0

### Patch Changes

- 109b4fd: Native lists and forms follow the iOS system apps.
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: Native lists follow the iOS system apps
  detail: Lists show their large title again; a header background on a large-title screen hid it on iOS 26. A row shows its title and one subtitle line with localized arrays, enum labels and short timestamps, the time sits in the title line. Context menus put destructive actions last in their own group. An empty list or a search without results shows a centered empty state with a symbol. A primary list action that is not called "create" goes into the bar as plus. The page behind a tapped row shows "Edit" in the navigation bar instead of as a row.
  -->
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: Native forms follow the iOS system apps
  detail: A sheet with unsaved input asks before it closes and cannot be swiped away; action forms and create pages report unsaved input, so leaving a create page with input asks as well. Config forms group their fields in one card and show an inherited value as the placeholder instead of a note under every field. A multi-select is one group of switch rows. Edit forms whose side actions confirm or carry an icon get rows at the end instead of the footer bar. A field error shows one message without a frame, and the form scrolls to the first error only when it is hidden. Leaving a field runs its blur check, an input icon is drawn in the row, and the web section navigation is left out on purpose.
  -->
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: Native text for list columns with a React cell
  detail: A column renderer can carry `native` next to `react`: a format spec the native list uses for its text, since React cells do not run there. `i18nText` takes an optional `field`, the row field that holds the key. With `fallbackField` the native list shows that row field when the key has no translation. Members (roles, status) and the template list (title, kind, origin, status) declare it; the template overview returns `titleKey` and `titleFallback`.
  -->
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: Extension sections in native forms
  detail: `KumikoNativeRoot` and `KumikoNativeApp` take `extensionSections`, the same name-to-component map the web app gets from its client features, so a framework section such as custom fields runs natively. A section without a native component can declare `component.native: { hint: "<i18n key>" }`; the native form then shows its title with that text as a footnote instead of the "not native yet" gap.
  -->
  
  <!-- kumiko-changes
  feature: custom-fields
  type: improvement
  title: No empty custom fields section
  detail: The custom fields form section reports itself empty when the entity has no field definitions, so the form leaves out the whole section with its title. Before, it showed "No custom fields defined for <entity>" with the raw entity name; the key `custom-fields.form.empty` is gone.
  -->
- Updated dependencies [7ee834c]
- Updated dependencies [d2d3dca]
- Updated dependencies [1023332]
- Updated dependencies [1428764]
- Updated dependencies [146cfa7]
- Updated dependencies [2b2b450]
- Updated dependencies [8c1f67f]
- Updated dependencies [53b09ce]
- Updated dependencies [42c7194]
- Updated dependencies [a5bfa04]
- Updated dependencies [15a4b66]
- Updated dependencies [a5bfa04]
- Updated dependencies [3b7de79]
- Updated dependencies [146cfa7]
- Updated dependencies [146cfa7]
- Updated dependencies [2679df6]
- Updated dependencies [2679df6]
- Updated dependencies [2679df6]
- Updated dependencies [a5bfa04]
- Updated dependencies [2679df6]
- Updated dependencies [2679df6]
- Updated dependencies [146cfa7]
- Updated dependencies [2679df6]
- Updated dependencies [2679df6]
- Updated dependencies [2679df6]
- Updated dependencies [2679df6]
- Updated dependencies [2679df6]
- Updated dependencies [2679df6]
- Updated dependencies [49977a3]
- Updated dependencies [2679df6]
- Updated dependencies [4dc4a80]
- Updated dependencies [4dc4a80]
- Updated dependencies [fdd4f00]
- Updated dependencies [fdd4f00]
- Updated dependencies [5de87f2]
- Updated dependencies [6000bcf]
- Updated dependencies [a5bfa04]
- Updated dependencies [cb84d80]
- Updated dependencies [1c8c3fd]
- Updated dependencies [cc6d025]
- Updated dependencies [93ac6c2]
- Updated dependencies [a5bfa04]
- Updated dependencies [d5ebfd9]
- Updated dependencies [5644c0a]
- Updated dependencies [eceeb1b]
- Updated dependencies [2f17ed3]
- Updated dependencies [e4490b9]
- Updated dependencies [a5bfa04]
- Updated dependencies [5644c0a]
- Updated dependencies [5e3f480]
- Updated dependencies [97b4ac9]
- Updated dependencies [cc6d025]
- Updated dependencies [146cfa7]
- Updated dependencies [8c1f67f]
- Updated dependencies [cc6d025]
- Updated dependencies [4d88fe6]
- Updated dependencies [a5bfa04]
- Updated dependencies [247d155]
- Updated dependencies [bf811d2]
- Updated dependencies [d2d3dca]
- Updated dependencies [31b8167]
- Updated dependencies [a00b56f]
- Updated dependencies [aee0f85]
- Updated dependencies [f1d2e7b]
- Updated dependencies [f1d2e7b]
- Updated dependencies [f1d2e7b]
- Updated dependencies [042de7c]
- Updated dependencies [2ca6d03]
- Updated dependencies [2ca6d03]
- Updated dependencies [2ca6d03]
- Updated dependencies [2ca6d03]
- Updated dependencies [f1d2e7b]
- Updated dependencies [f1d2e7b]
- Updated dependencies [f1d2e7b]
- Updated dependencies [146cfa7]
- Updated dependencies [cc6d025]
- Updated dependencies [8c1f67f]
- Updated dependencies [8c1f67f]
- Updated dependencies [d48ec23]
- Updated dependencies [d48ec23]
- Updated dependencies [146cfa7]
- Updated dependencies [a5bfa04]
- Updated dependencies [05eb61c]
- Updated dependencies [11f2112]
- Updated dependencies [d25cb87]
- Updated dependencies [fe84333]
- Updated dependencies [146cfa7]
- Updated dependencies [8c1f67f]
- Updated dependencies [400ecf3]
- Updated dependencies [a0561bf]
- Updated dependencies [801c8a6]
- Updated dependencies [a5bfa04]
- Updated dependencies [a5bfa04]
- Updated dependencies [e311684]
- Updated dependencies [a5bfa04]
- Updated dependencies [247d155]
- Updated dependencies [fdd4f00]
- Updated dependencies [4f87b2c]
- Updated dependencies [f820238]
- Updated dependencies [cc6d025]
- Updated dependencies [4a08a65]
- Updated dependencies [320a5ad]
- Updated dependencies [acd7b23]
- Updated dependencies [26f3ef6]
- Updated dependencies [6b41812]
- Updated dependencies [2cd158d]
- Updated dependencies [0ba3911]
- Updated dependencies [4d5f072]
- Updated dependencies [1e85332]
- Updated dependencies [50a51a7]
- Updated dependencies [8f5f6eb]
- Updated dependencies [50a51a7]
- Updated dependencies [a46ce0d]
- Updated dependencies [b5f1311]
- Updated dependencies [50a51a7]
- Updated dependencies [5686c21]
- Updated dependencies [50a51a7]
- Updated dependencies [d3282e1]
- Updated dependencies [a398bad]
- Updated dependencies [8c1f67f]
- Updated dependencies [8c1f67f]
- Updated dependencies [8f5f6eb]
- Updated dependencies [8c1f67f]
- Updated dependencies [a2b7e08]
- Updated dependencies [fc250e3]
- Updated dependencies [a37e1ed]
- Updated dependencies [afcdb07]
- Updated dependencies [109b4fd]
- Updated dependencies [8c1f67f]
- Updated dependencies [aea65c3]
- Updated dependencies [0ba3911]
- Updated dependencies [50a51a7]
- Updated dependencies [8c1f67f]
- Updated dependencies [8f5f6eb]
- Updated dependencies [a46ce0d]
- Updated dependencies [8c1f67f]
- Updated dependencies [50a51a7]
- Updated dependencies [2c9833b]
- Updated dependencies [094d266]
- Updated dependencies [41450da]
- Updated dependencies [8efd182]
- Updated dependencies [50a51a7]
- Updated dependencies [a2b7e08]
- Updated dependencies [546aeb0]
- Updated dependencies [e78df49]
- Updated dependencies [bc4ef75]
- Updated dependencies [a5bfa04]
- Updated dependencies [ecc3ad4]
- Updated dependencies [eceeb1b]
- Updated dependencies [9578e23]
- Updated dependencies [a2b7e08]
- Updated dependencies [172d927]
- Updated dependencies [cc6d025]
- Updated dependencies [60330e1]
- Updated dependencies [eceeb1b]
- Updated dependencies [f6850e3]
- Updated dependencies [2a69592]
- Updated dependencies [2a69592]
- Updated dependencies [808de2c]
- Updated dependencies [f6850e3]
- Updated dependencies [2679df6]
- Updated dependencies [a5bfa04]
- Updated dependencies [e8602cb]
- Updated dependencies [eceeb1b]
- Updated dependencies [1e986f7]
- Updated dependencies [f6850e3]
- Updated dependencies [c0cd59e]
- Updated dependencies [50a51a7]
- Updated dependencies [515cadd]
- Updated dependencies [ae571b4]
- Updated dependencies [da00556]
- Updated dependencies [801c8a6]
- Updated dependencies [462c45b]
- Updated dependencies [2df32db]
- Updated dependencies [247d155]
- Updated dependencies [42c7194]
- Updated dependencies [9755237]
- Updated dependencies [7f36555]
- Updated dependencies [a5bfa04]
- Updated dependencies [a5bfa04]
- Updated dependencies [146cfa7]
- Updated dependencies [146cfa7]
- Updated dependencies [a5bfa04]
- Updated dependencies [42c7194]
- Updated dependencies [5644c0a]
- Updated dependencies [4f1ee30]
- Updated dependencies [c1b9f91]
- Updated dependencies [055e7a4]
- Updated dependencies [493e7ca]
- Updated dependencies [eceeb1b]
- Updated dependencies [d25cb87]
- Updated dependencies [c1d3342]
- Updated dependencies [a5bfa04]
- Updated dependencies [a5bfa04]
- Updated dependencies [7007046]
- Updated dependencies [d48ec23]
  - @cosmicdrift/kumiko-bundled-features@0.428.0
  - @cosmicdrift/kumiko-framework@0.428.0
  - @cosmicdrift/kumiko-renderer@0.428.0
  - @cosmicdrift/kumiko-types@0.428.0

## 0.427.0

### Patch Changes

- 853f844: Log redaction, the custom CSS filter, string trims and text parsing no longer slow down quadratically on long runs of the same characters; results are unchanged.
  
  <!-- kumiko-changes
  feature: framework
  type: fix
  title: Log redaction, CSS filter and string trims scan long inputs once
  detail: URL and email redaction in logs, the custom CSS function check, trailing slash, dash, equals and newline trims, and several parsers in the CLI, dev server and guards rescanned long runs of the same characters once per character. They now scan each run once. Output is unchanged.
  -->
- 0ef8b2e: The short/long date format control and the chip date hint appear only for date variables.
  
  <!-- kumiko-changes
  feature: template-resolver
  type: fix
  title: Date format control only for date variables
  detail: The document editor offered the short/long date format for every placeholder and showed a date hint on its chip, although only variables of type `date` use it. `DocumentEditorProps` gains `dateVariables` (names of the date variables); the format buttons and the chip hint appear only for those. The PDF and mail designers and the document draft editor pass it from the variable schema.
  -->
- 5a1fe99: Review fixes in tooling: the security-baseline-stack codemod reads `runProdApp` options from the AST, a CSV that quotes `%PDF-` in a cell is accepted again, and one shared helper collapses line breaks.
  
  <!-- kumiko-changes
  feature: framework
  type: fix
  title: CSV uploads quoting %PDF- in a cell are accepted again
  detail: The text-format check for aliased extensions such as csv counts a PDF header only at byte 0, as before the 1024-byte header search. A real PDF renamed to .csv is still refused as a binary format.
  -->
  
  <!-- kumiko-changes
  feature: feature-ast
  type: fix
  title: security-baseline-stack codemod checks the runProdApp options object
  detail: The codemod parses bin/main.ts and looks for kmsMode, kms, allowPlaintextPii or a kmsWiring spread, and for rateLimit false, inside the options object of runProdApp calls. Comments, other objects and type annotations no longer count as KMS wiring, and runProdApp options that are not an object literal are reported as manual.
  -->
  
  <!-- kumiko-changes
  feature: types
  type: improvement
  title: collapseLineBreaks in @cosmicdrift/kumiko-types/collapse-line-breaks
  detail: One helper replaces six hand-written line-break regexes in env dry-run, upgrade-cli, the template resolver, the API docs markdown and the document designer. A lone carriage return now counts as a line break there too, so a description cannot end the `#` comment in the dry-run output.
  -->
- Updated dependencies [c3994b1]
- Updated dependencies [4c23c5e]
- Updated dependencies [9c25606]
- Updated dependencies [c3994b1]
- Updated dependencies [c3994b1]
- Updated dependencies [c3994b1]
- Updated dependencies [a937e9d]
- Updated dependencies [149c946]
- Updated dependencies [4c23c5e]
- Updated dependencies [e86a633]
- Updated dependencies [af73a16]
- Updated dependencies [807e7c4]
- Updated dependencies [c3994b1]
- Updated dependencies [e86a633]
- Updated dependencies [341f713]
- Updated dependencies [726c8b6]
- Updated dependencies [a24f1fe]
- Updated dependencies [50c4902]
- Updated dependencies [268beed]
- Updated dependencies [0963398]
- Updated dependencies [e86a633]
- Updated dependencies [3ecf59e]
- Updated dependencies [7996893]
- Updated dependencies [184b0f3]
- Updated dependencies [4096b8d]
- Updated dependencies [0963398]
- Updated dependencies [4096b8d]
- Updated dependencies [23e3d73]
- Updated dependencies [c3994b1]
- Updated dependencies [7996893]
- Updated dependencies [c3994b1]
- Updated dependencies [23e3d73]
- Updated dependencies [a32bd27]
- Updated dependencies [fef2abd]
- Updated dependencies [23e3d73]
- Updated dependencies [23e3d73]
- Updated dependencies [23e3d73]
- Updated dependencies [0963398]
- Updated dependencies [c3994b1]
- Updated dependencies [f42def8]
- Updated dependencies [3d83cc7]
- Updated dependencies [c3994b1]
- Updated dependencies [5e7231a]
- Updated dependencies [6cf684b]
- Updated dependencies [96ac59a]
- Updated dependencies [6453cd2]
- Updated dependencies [4096b8d]
- Updated dependencies [89d598d]
- Updated dependencies [c3994b1]
- Updated dependencies [c3994b1]
- Updated dependencies [c3994b1]
- Updated dependencies [853f844]
- Updated dependencies [0eec1dd]
- Updated dependencies [e86a633]
- Updated dependencies [909e7da]
- Updated dependencies [c3994b1]
- Updated dependencies [ee0e378]
- Updated dependencies [c3994b1]
- Updated dependencies [96f313f]
- Updated dependencies [4eeaa6a]
- Updated dependencies [4c23c5e]
- Updated dependencies [0363ef6]
- Updated dependencies [24673cd]
- Updated dependencies [e86a633]
- Updated dependencies [4096b8d]
- Updated dependencies [c3994b1]
- Updated dependencies [23e3d73]
- Updated dependencies [623e88d]
- Updated dependencies [0963398]
- Updated dependencies [e7a3b4b]
- Updated dependencies [e86a633]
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
- Updated dependencies [c3994b1]
- Updated dependencies [8e8e08d]
- Updated dependencies [8e8e08d]
- Updated dependencies [c3994b1]
- Updated dependencies [5ee6f36]
- Updated dependencies [f71b685]
- Updated dependencies [473cd81]
- Updated dependencies [bd5748a]
- Updated dependencies [c3994b1]
- Updated dependencies [3e00c72]
- Updated dependencies [3c4d3bd]
- Updated dependencies [7789ce5]
- Updated dependencies [aa89fa9]
- Updated dependencies [a316ed9]
- Updated dependencies [0ef8b2e]
- Updated dependencies [0ef8b2e]
- Updated dependencies [913085a]
- Updated dependencies [e5e2407]
- Updated dependencies [b1eb9f1]
- Updated dependencies [6f763c5]
- Updated dependencies [cf5bd05]
- Updated dependencies [6d848fc]
- Updated dependencies [f64d166]
- Updated dependencies [f9fb211]
- Updated dependencies [a77f453]
- Updated dependencies [195af25]
- Updated dependencies [f8226e0]
- Updated dependencies [5ec3481]
- Updated dependencies [dc0bceb]
- Updated dependencies [6c88bd7]
- Updated dependencies [5a1fe99]
- Updated dependencies [d440709]
- Updated dependencies [c3994b1]
- Updated dependencies [c3994b1]
- Updated dependencies [1fff5d3]
- Updated dependencies [909c26c]
- Updated dependencies [e4d3302]
- Updated dependencies [c3994b1]
  - @cosmicdrift/kumiko-framework@0.427.0
  - @cosmicdrift/kumiko-renderer@0.427.0
  - @cosmicdrift/kumiko-types@0.427.0
  - @cosmicdrift/kumiko-bundled-features@0.427.0

## 0.426.1

### Patch Changes

- fbf9e90: Document editor and PDF fixes: fold marks only on upright A4, read-only and repeat-row guards in the table toolbar, template import cannot double-submit, draft creation refuses an unsanitizable template.
  
  <!-- kumiko-changes
  feature: document-designer
  type: fix
  title: Document editor and PDF print review fixes
  detail: DIN fold and punch marks are printed and previewed only on upright A4 (shared `PDF_FOLD_MARK_POSITIONS_MM` and `isFoldMarkPaper`); Letter and landscape sheets get none. The table toolbar locks number fields and image alignment in a read-only editor and no longer removes the repeat or repeated-header row. The PDF editor disables "import from template" while the import handler runs. `document-draft:create` answers with a validation error instead of copying template HTML that fails the sanitizer.
  -->
- Updated dependencies [56161fd]
- Updated dependencies [ac3d140]
- Updated dependencies [c1387f3]
- Updated dependencies [70b9411]
- Updated dependencies [a54fbad]
- Updated dependencies [5b257b1]
- Updated dependencies [fbf9e90]
- Updated dependencies [70345d9]
- Updated dependencies [86afac6]
- Updated dependencies [9ccb3c0]
- Updated dependencies [2377b8b]
- Updated dependencies [35806b4]
  - @cosmicdrift/kumiko-framework@0.426.1
  - @cosmicdrift/kumiko-bundled-features@0.426.1
  - @cosmicdrift/kumiko-renderer@0.426.1
  - @cosmicdrift/kumiko-types@0.426.1

## 0.426.0

### Patch Changes

- Updated dependencies [2e9782d]
- Updated dependencies [1f0d1da]
- Updated dependencies [428f5f6]
- Updated dependencies [2e9782d]
- Updated dependencies [2e9782d]
- Updated dependencies [e1940a6]
- Updated dependencies [2e9782d]
- Updated dependencies [2e9782d]
- Updated dependencies [2e9782d]
- Updated dependencies [2e9782d]
- Updated dependencies [2e9782d]
  - @cosmicdrift/kumiko-renderer@0.426.0
  - @cosmicdrift/kumiko-types@0.426.0
  - @cosmicdrift/kumiko-bundled-features@0.426.0
  - @cosmicdrift/kumiko-framework@0.426.0

## 0.425.1

### Patch Changes

- Updated dependencies [e960a41]
  - @cosmicdrift/kumiko-framework@0.425.1
  - @cosmicdrift/kumiko-bundled-features@0.425.1
  - @cosmicdrift/kumiko-renderer@0.425.1
  - @cosmicdrift/kumiko-types@0.425.1

## 0.425.0

### Patch Changes

- 34cf35e: Forms save through their one Save button. A note typed into the notes section of an edit form is written with the form's Save. Resetting a config value to its inherited value marks the field and saves with the form. A failed footer action no longer leaves its values in the form. The layout editor blocks publishing and applying while the layout has unsaved changes. Actions on a projection detail ask before they discard input typed into a write form.
  
  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: Forms save through their one Save button
  detail: The notes section inside an edit form has no own add button any more; a typed note counts as unsaved input and is written by the form's Save (addNote), a standalone notes section keeps its button. On a config edit screen "Reset" sets the field to the inherited value and the reset is written with Save (config:write:reset), typing after a reset writes the typed value instead; a reset to a value equal to the current override changes nothing visible and is not saved. A footer action with a patch (for example "Save as urgent") sends its patch with this one submit only; when the write fails the patch is not kept in the form, so the next Save does not send it. The layout editor disables "Publish drafts" and "Apply to templates" while the layout has unsaved changes and says to save first (key documentDesigner.usedBy.saveFirst, de, es, fr, it translated). On a projection detail, an action that does not submit a write form asks "You have unsaved changes in this form…" while a write form section holds typed input, as entityEdit does; the action named in submitWith sends the input without the question. Nothing to do for apps.
  -->
- 34cf35e: Workspaces collect the admin navs of every mounted feature with `collectAdminArea`.
  
  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: Workspaces collect navs by admin area
  detail: A nav declares `adminArea: "tenant" | "platform"`, a workspace declares `collectAdminArea` with the same value. At boot the workspace lists every matching nav of the mounted features after its explicit `nav` list, sorted by `order`, each QN once. The navs count as reachable for the unreachable-screen warning. `AdminNavArea` is exported from the engine.
  -->
  
  admin-shell collects its workspace navs instead of listing them.
  
  <!-- kumiko-changes
  feature: admin-shell
  type: breaking
  title: admin-shell workspaces collect navs; includeDocumentDesigner removed
  detail: The tenant and platform workspaces of admin-shell now use `collectAdminArea`, so they also list event consumers, export jobs, feature toggles, the cap list and the document templates of mounted features. A new platform nav `admin-shell:nav:users` opens `user:screen:user-list` for SystemAdmin. Apps that keep `registerWorkspaces: false` set `collectAdminArea` on their own workspaces and drop the hand-written nav lists. The option `includeDocumentDesigner` is removed because the document-designer navs carry their area.
  migration: Remove `includeDocumentDesigner` from `createAdminShellFeature`. In app workspaces replace the lists of standard nav QNs with `collectAdminArea: "tenant"` or `"platform"`, and delete own users and system-check navs in favour of `admin-shell:nav:users` and `createReadinessFeature({ nav: { adminArea: "platform" } })`.
  affects: createAdminShellFeature, includeDocumentDesigner, registerWorkspaces, admin-shell:nav
  -->
  
  delivery and sessions let the app pick the admin area of their log navs.
  
  <!-- kumiko-changes
  feature: delivery
  type: improvement
  title: delivery-log nav takes an adminArea option
  detail: `createDeliveryFeature({ adminArea })` tags the delivery-log nav for a collecting workspace. Unset, the nav stays out of every admin area, as before.
  -->
  
  <!-- kumiko-changes
  feature: sessions
  type: improvement
  title: session-list nav takes an adminArea option
  detail: `createSessionsFeature({ adminArea })` tags the session-list nav for a collecting workspace. Unset, the nav stays out of every admin area, as before.
  -->
  
  <!-- kumiko-changes
  feature: readiness
  type: improvement
  title: System-check nav takes an adminArea
  detail: `createReadinessFeature({ nav: { adminArea } })` puts the system-check nav into the collecting admin workspace.
  -->
  
  <!-- kumiko-changes
  feature: document-designer
  type: improvement
  title: Template navs carry their admin area
  detail: `document-designer:nav:templates` belongs to the tenant area, `document-designer:nav:platform-templates` to the platform area, so collecting workspaces list them without extra wiring.
  -->
- 34cf35e: Tenant branding moved from managed-pages into its own `branding` feature, so mail, PDF and the document designer get branding without public pages.
  
  <!-- kumiko-changes
  feature: branding
  type: breaking
  title: Branding is its own feature
  detail: createBrandingFeature({ allowCustomCss }) registers the branding config keys (branding:config:title, description, site-url, accent-color, logo-url, logo-file, layout-preset, custom-css), the anonymous branding:query:tokens query, the branding:screen:branding-settings screen and brandingClient() translations; createBrandingCssFeature() gates custom CSS. managed-pages now requires branding and no longer exports BRANDING_QN, readBranding, MANAGED_PAGES_CSS_FEATURE, createManagedPagesCssFeature or the allowCustomCss option. The mail renderer and the document designer read the new keys and feature name.
  migration: Mount createBrandingFeature() (with allowCustomCss and createBrandingCssFeature() where custom CSS was used) wherever managed-pages, mail branding or the document designer branding rail is used; import BRANDING_QN from @cosmicdrift/kumiko-bundled-features/branding; replace managed-pages:query:branding with branding:query:tokens and managed-pages:config:branding-* with branding:config:*; add brandingClient() to the client features. Stored values under the old managed-pages:config:branding-* keys are still read: branding:query:tokens, readBranding and the mail and PDF renderers fall back to the old key when the new key has no stored value, so tenants keep their branding without a migration step, and the branding settings form shows such a value and writes the new key on save; a value stored under the new key, even a cleared one, wins.
  affects: managed-pages, BRANDING_QN, readBranding, MANAGED_PAGES_CSS_FEATURE, createManagedPagesCssFeature, allowCustomCss, renderer-mail-html, document-designer
  -->
  
  <!-- kumiko-changes
  feature: managed-pages
  type: breaking
  title: Branding exports removed from managed-pages
  detail: `BRANDING_QN`, `MANAGED_PAGES_CSS_FEATURE` and `createManagedPagesCssFeature` are no longer exported from managed-pages. Branding config, query and screen live in the branding feature, and custom CSS is gated by `createBrandingCssFeature()`.
  migration: Import `BRANDING_QN` from @cosmicdrift/kumiko-bundled-features/branding and replace `createManagedPagesCssFeature()` with `createBrandingCssFeature()` next to `createBrandingFeature({ allowCustomCss })`. `MANAGED_PAGES_CSS_FEATURE` is replaced by `BRANDING_CSS_FEATURE` from the same branding subpath.
  affects: BRANDING_QN, MANAGED_PAGES_CSS_FEATURE, createManagedPagesCssFeature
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
- 34cf35e: The PDF editor uploads a template resource with a key again.
  
  <!-- kumiko-changes
  feature: document-designer
  type: fix
  title: PDF editor resource upload sends the resource key
  detail: The upload button in the PDF editor called `template-resolver:write:resource-upload` without `key`, which the handler schema rejects, so no image could be added there. The editor now derives the key from the file name and adds a numeric suffix when the template already links that key, as the mail editor does.
  -->
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [49e723e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [49e723e]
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
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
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
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [4bc40f3]
- Updated dependencies [4bc40f3]
- Updated dependencies [4bc40f3]
- Updated dependencies [e9d5559]
- Updated dependencies [4bc40f3]
- Updated dependencies [6f043fa]
- Updated dependencies [34cf35e]
- Updated dependencies [a44b984]
- Updated dependencies [99da456]
- Updated dependencies [34cf35e]
- Updated dependencies [007d227]
- Updated dependencies [a44b984]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [3f3bb46]
- Updated dependencies [4bc40f3]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
  - @cosmicdrift/kumiko-bundled-features@0.425.0
  - @cosmicdrift/kumiko-framework@0.425.0
  - @cosmicdrift/kumiko-renderer@0.425.0
  - @cosmicdrift/kumiko-types@0.425.0

## 0.424.1

### Patch Changes

- Updated dependencies [3bcef0e]
- Updated dependencies [3116b76]
- Updated dependencies [557fd97]
- Updated dependencies [3bcef0e]
  - @cosmicdrift/kumiko-bundled-features@0.424.1
  - @cosmicdrift/kumiko-renderer@0.424.1
  - @cosmicdrift/kumiko-types@0.424.1
  - @cosmicdrift/kumiko-framework@0.424.1
  - @cosmicdrift/kumiko-renderer-puppeteer-client@0.424.1

## 0.424.0

### Minor Changes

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

### Patch Changes

- Updated dependencies [acd7c43]
- Updated dependencies [acd7c43]
- Updated dependencies [5a59a54]
- Updated dependencies [acd7c43]
- Updated dependencies [acd7c43]
- Updated dependencies [acd7c43]
- Updated dependencies [acd7c43]
  - @cosmicdrift/kumiko-renderer@0.424.0
  - @cosmicdrift/kumiko-bundled-features@0.424.0
  - @cosmicdrift/kumiko-renderer-puppeteer-client@0.424.0
  - @cosmicdrift/kumiko-framework@0.424.0
  - @cosmicdrift/kumiko-types@0.424.0

## 0.423.0

### Patch Changes

- Updated dependencies [ed97ac9]
- Updated dependencies [ed97ac9]
- Updated dependencies [ed97ac9]
- Updated dependencies [ed97ac9]
- Updated dependencies [900d7b0]
  - @cosmicdrift/kumiko-renderer-puppeteer-client@0.423.0
  - @cosmicdrift/kumiko-bundled-features@0.423.0
  - @cosmicdrift/kumiko-framework@0.423.0
  - @cosmicdrift/kumiko-renderer@0.423.0
  - @cosmicdrift/kumiko-types@0.423.0

## 0.422.0

### Patch Changes

- Updated dependencies [76880fe]
- Updated dependencies [bc3e5fd]
- Updated dependencies [8231064]
  - @cosmicdrift/kumiko-bundled-features@0.422.0
  - @cosmicdrift/kumiko-renderer-puppeteer-client@0.422.0
  - @cosmicdrift/kumiko-renderer@0.422.0
  - @cosmicdrift/kumiko-types@0.422.0
  - @cosmicdrift/kumiko-framework@0.422.0

## 0.421.0

### Patch Changes

- Updated dependencies [94ce33c]
  - @cosmicdrift/kumiko-framework@0.421.0
  - @cosmicdrift/kumiko-bundled-features@0.421.0
  - @cosmicdrift/kumiko-renderer@0.421.0
  - @cosmicdrift/kumiko-renderer-puppeteer-client@0.421.0
  - @cosmicdrift/kumiko-types@0.421.0

## 0.420.0

### Minor Changes

- c8da12e: The template editor exposes the letter features: the image bubble sets the print width and alignment, the divider bubble sets color and weight, the table toolbar adds and removes plain rows (a row under the repeat row prints once), and the layout settings offer a table line color, fold marks, header/footer on page 1 switches and corner marks; the table toolbar sets cell padding, width, alignment and the lines above and below the cursor row, and the placeholder bubble switches a date between short and long. The layout settings also take a paper color (`paperColor`, `#rrggbb`, reset to white) that tints the whole printed page, margins, header and footer included, and the editor paper. The editor paper draws the image size, alignment, divider style and fold marks, and dims a header or footer that starts on page 2.
  
  <!-- kumiko-changes
  feature: template-resolver
  type: improvement
  title: Editor controls for letter features
  detail: The content editor bubble gains image width in mm and left/center/right alignment (plus the existing full-bleed switch in layout regions) and a divider bubble with color and weight. The table toolbar gets add-row and remove-row buttons; a row added under the repeat row is a plain row. The pdf-layout settings gain table line color, fold marks and header/footer on page 1 switches; the layout paper shows fold marks on the left edge and dims a region that starts on page 2.
  -->
- ba53683: The PDF template editor shows an "Import from a template" button when a client feature registers the `ai-agent:import-template` action.
  
  <!-- kumiko-changes
  feature: document-designer
  type: improvement
  title: PDF template editor can hand a template to the AI assistant
  detail: When a client feature registers the ai-agent:import-template client action, the PDF editor header shows an "Import from a template" button that calls it with the slug, the current locale and the template title.
  -->

### Patch Changes

- Updated dependencies [ac5f57f]
- Updated dependencies [cc4aeb4]
- Updated dependencies [c8da12e]
- Updated dependencies [c8da12e]
- Updated dependencies [cb56293]
- Updated dependencies [cce0ca1]
- Updated dependencies [2f9a416]
- Updated dependencies [253b33a]
- Updated dependencies [3cbb084]
- Updated dependencies [4640dba]
  - @cosmicdrift/kumiko-types@0.420.0
  - @cosmicdrift/kumiko-framework@0.420.0
  - @cosmicdrift/kumiko-renderer@0.420.0
  - @cosmicdrift/kumiko-bundled-features@0.420.0
  - @cosmicdrift/kumiko-renderer-puppeteer-client@0.420.0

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

- 78a9eed: The PDF editor's loading state is visible and the inherited margins no longer jump.
  
  <!-- kumiko-changes
  feature: document-designer
  type: fix
  title: Visible loading state in the PDF template editor
  detail: While the layout loads, the canvas shows skeleton rows on a white sheet; before, they had the colour of the canvas background and the editor looked empty. The "From layout" margin line appears once the layout is in instead of showing the default margins first.
  -->
- Updated dependencies [9d30dab]
- Updated dependencies [672049d]
- Updated dependencies [672049d]
  - @cosmicdrift/kumiko-bundled-features@0.419.0
  - @cosmicdrift/kumiko-renderer-puppeteer-client@0.419.0
  - @cosmicdrift/kumiko-framework@0.419.0
  - @cosmicdrift/kumiko-renderer@0.419.0
  - @cosmicdrift/kumiko-types@0.419.0

## 0.418.0

### Patch Changes

- Updated dependencies [e9a7d69]
- Updated dependencies [d7d1009]
- Updated dependencies [11bc811]
- Updated dependencies [aa8ee93]
- Updated dependencies [aa8ee93]
- Updated dependencies [aa8ee93]
- Updated dependencies [01224e7]
  - @cosmicdrift/kumiko-framework@0.418.0
  - @cosmicdrift/kumiko-types@0.418.0
  - @cosmicdrift/kumiko-renderer@0.418.0
  - @cosmicdrift/kumiko-bundled-features@0.418.0
  - @cosmicdrift/kumiko-renderer-puppeteer-client@0.418.0

## 0.417.0

### Patch Changes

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
- Updated dependencies [b969c3e]
- Updated dependencies [6d80f27]
- Updated dependencies [4e7aa1c]
  - @cosmicdrift/kumiko-renderer@0.417.0
  - @cosmicdrift/kumiko-types@0.417.0
  - @cosmicdrift/kumiko-framework@0.417.0
  - @cosmicdrift/kumiko-bundled-features@0.417.0
  - @cosmicdrift/kumiko-renderer-puppeteer-client@0.417.0

## 0.416.0

### Patch Changes

- Updated dependencies [934172f]
- Updated dependencies [934172f]
- Updated dependencies [934172f]
- Updated dependencies [add54f1]
- Updated dependencies [add54f1]
- Updated dependencies [add54f1]
- Updated dependencies [d147995]
- Updated dependencies [add54f1]
- Updated dependencies [add54f1]
- Updated dependencies [add54f1]
- Updated dependencies [add54f1]
- Updated dependencies [a9a6c05]
- Updated dependencies [ea3ab4d]
- Updated dependencies [add54f1]
  - @cosmicdrift/kumiko-bundled-features@0.416.0
  - @cosmicdrift/kumiko-types@0.416.0
  - @cosmicdrift/kumiko-framework@0.416.0
  - @cosmicdrift/kumiko-renderer@0.416.0
  - @cosmicdrift/kumiko-renderer-puppeteer-client@0.416.0

## 0.415.0

### Patch Changes

- 34e38a0: A titled dashboard stat strip no longer leaves an empty cell for a tile the user may not open; dashboard cards share the hint sentence style, and a few docs and types are corrected.
  
  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: Titled stat strip drops tiles the user may not open
  detail: The strip wrapped every stat in its own cell, so a gated tile left an empty cell with a dangling separator. Gated tiles are now filtered before the cell is drawn. The dashboard card headline reuses the table's hint sentence class, the createPlacement and rowActionMode docs match the code, and TEMPLATE_EDITOR_SCREENS is read-only.
  -->
- Updated dependencies [7d4d98b]
- Updated dependencies [c8f6862]
- Updated dependencies [936c2fa]
- Updated dependencies [936c2fa]
- Updated dependencies [9e86e17]
- Updated dependencies [e701e18]
- Updated dependencies [175e232]
- Updated dependencies [0dde660]
- Updated dependencies [6f8efad]
- Updated dependencies [b56f27a]
- Updated dependencies [175e232]
- Updated dependencies [fe78a93]
- Updated dependencies [e3ad367]
- Updated dependencies [1a8b340]
- Updated dependencies [0c06c90]
- Updated dependencies [7aae1af]
- Updated dependencies [4ba9300]
- Updated dependencies [98e82ff]
- Updated dependencies [dec0521]
- Updated dependencies [4e4a883]
- Updated dependencies [36c874d]
- Updated dependencies [793b9df]
- Updated dependencies [b018a5d]
- Updated dependencies [748a1cf]
- Updated dependencies [939c0cb]
- Updated dependencies [09348da]
- Updated dependencies [9db048a]
- Updated dependencies [ec48537]
- Updated dependencies [cabb8f3]
- Updated dependencies [61b69e7]
- Updated dependencies [2891f68]
- Updated dependencies [50447ab]
- Updated dependencies [34e38a0]
- Updated dependencies [725216a]
- Updated dependencies [a4e9adf]
- Updated dependencies [bc16118]
- Updated dependencies [4319b98]
- Updated dependencies [fa35300]
- Updated dependencies [0590bc7]
  - @cosmicdrift/kumiko-framework@0.415.0
  - @cosmicdrift/kumiko-renderer@0.415.0
  - @cosmicdrift/kumiko-types@0.415.0
  - @cosmicdrift/kumiko-bundled-features@0.415.0
  - @cosmicdrift/kumiko-renderer-puppeteer-client@0.415.0

## 0.414.0

### Minor Changes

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

### Patch Changes

- 762ca19: Review round 2, document designer: an archived template with an open draft keeps its archived status in the editor, editor handles follow a changed `onEditorReady` callback, and unreachable null guards and duplicated types in the designers are gone.
  
  <!-- kumiko-changes
  feature: document-designer
  type: fix
  title: review round 2 document designer fixes
  detail: `toWorkingRow` keeps `archived` for an archived row with an open draft instead of reporting it as a draft, so find-by-id and layout-source show the template as archived and publish brings the draft back. `useEditorHandleReport` re-reports the handle when `onEditorReady` changes on a standing editor and unregisters the old callback. The repeat-bar list label ignores inherited object keys. Dead null guards in the PDF and mail editors, the redundant variable guard in the insert panel and the unused bullet-list text are removed, and the copies of `Translate`, `Primitives` and the selected-block type now come from one place. Tests cover the PDF editor's branding query without managed-pages and drop an unsafe cast.
  -->
- b8599af: Screens can report the record they show through a neutral screen focus, and the sidebar's expanded state is changed only by the user.
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: screen focus seam and user-owned sidebar state
  detail: `ScreenFocusProvider` (mounted by `DefaultAppShell` and `WorkspaceShell`), `useSetScreenFocus(focus)` and `useScreenFocus()` let a screen report `{ entityName, recordId, label, facts? }`, compared by value and cleared on unmount; the PDF template editor reports its template. `useShellFocusMode()` no longer collapses or restores the sidebar. The sidebar's open state is kept in localStorage (`kumiko.sidebar.open`) and changes only through the user's own clicks; a collapsed sidebar on a focus screen still shows the focus rail.
  -->
- 39d9e93: The template overview query filters by slug, and the document-designer web barrel exports the template title helpers and the editor screen ids, so an app can name the template open in an editor without copying the framework's logic.
  
  <!-- kumiko-changes
  feature: template-resolver
  type: improvement
  title: Overview query filters by slug
  detail: `template-resolver:query:overview` accepts `slug` as a filter field next to kindGroup, kind, origin and status, so a client can fetch the one row of an open template instead of paging through its kind.
  -->
  
  <!-- kumiko-changes
  feature: document-designer
  type: improvement
  title: Template title helpers and editor screen ids exported
  detail: `@cosmicdrift/kumiko-document-designer/web` exports `templateTitle`, `templateTitleText`, `DOCUMENT_DESIGNER_FEATURE`, `MAIL_EDITOR_SCREEN_ID`, `PDF_TEMPLATE_EDITOR_SCREEN_ID`, `TEMPLATE_EDITOR_SCREENS` and the type `TemplateEditorKind`. An app that reads the `slug` search parameter of an editor route can resolve the shown title the same way the overview does.
  -->
- Updated dependencies [d205705]
- Updated dependencies [4e33f01]
- Updated dependencies [896dc21]
- Updated dependencies [9d88ba0]
- Updated dependencies [564fb1f]
- Updated dependencies [258c2e0]
- Updated dependencies [f0c33c6]
- Updated dependencies [896dc21]
- Updated dependencies [26c19e5]
- Updated dependencies [896dc21]
- Updated dependencies [d3e8558]
- Updated dependencies [896dc21]
- Updated dependencies [d3474b9]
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
- Updated dependencies [c6379e6]
- Updated dependencies [e0ec0b6]
- Updated dependencies [b8599af]
- Updated dependencies [c7fd68e]
- Updated dependencies [8ed713c]
- Updated dependencies [5ee88f6]
- Updated dependencies [8ed3f4f]
- Updated dependencies [2d9f3a7]
- Updated dependencies [9d88ba0]
- Updated dependencies [2ac9914]
- Updated dependencies [b766f7b]
- Updated dependencies [9d88ba0]
- Updated dependencies [896dc21]
- Updated dependencies [15412c7]
- Updated dependencies [227c31e]
- Updated dependencies [ba9a383]
- Updated dependencies [f5e673d]
- Updated dependencies [227c31e]
- Updated dependencies [bbf126a]
- Updated dependencies [b1379a6]
- Updated dependencies [e4ca30c]
- Updated dependencies [e795fd9]
- Updated dependencies [25cc04c]
- Updated dependencies [762ca19]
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
- Updated dependencies [1f8ff6f]
- Updated dependencies [298da75]
- Updated dependencies [4ae2115]
- Updated dependencies [f504e08]
- Updated dependencies [a24a7e3]
- Updated dependencies [525a3d3]
- Updated dependencies [9708601]
- Updated dependencies [3c4d034]
- Updated dependencies [c0353fd]
- Updated dependencies [d49f073]
- Updated dependencies [713af52]
- Updated dependencies [6bab678]
- Updated dependencies [a5da9b5]
- Updated dependencies [9afe1cb]
- Updated dependencies [fe4ebe3]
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
- Updated dependencies [f972e66]
- Updated dependencies [8e8da00]
- Updated dependencies [f152b8f]
- Updated dependencies [b6f57e0]
- Updated dependencies [8269315]
- Updated dependencies [1c618b6]
- Updated dependencies [fed1e32]
- Updated dependencies [9bff1f2]
- Updated dependencies [911d5de]
- Updated dependencies [283f9a5]
- Updated dependencies [5406d5d]
- Updated dependencies [99799bf]
- Updated dependencies [1a5a9ca]
- Updated dependencies [59c5a67]
- Updated dependencies [c4c28b5]
- Updated dependencies [b8599af]
- Updated dependencies [9d88ba0]
- Updated dependencies [896dc21]
- Updated dependencies [b27b2c7]
- Updated dependencies [ae7f685]
- Updated dependencies [39d9e93]
- Updated dependencies [dc3cde7]
- Updated dependencies [f2ed11b]
  - @cosmicdrift/kumiko-bundled-features@0.414.0
  - @cosmicdrift/kumiko-framework@0.414.0
  - @cosmicdrift/kumiko-types@0.414.0
  - @cosmicdrift/kumiko-renderer@0.414.0
  - @cosmicdrift/kumiko-renderer-puppeteer-client@0.414.0

## 0.413.1

### Patch Changes

- Updated dependencies [495ebf3]
- Updated dependencies [b2d9939]
- Updated dependencies [d2db585]
- Updated dependencies [cd65eb5]
  - @cosmicdrift/kumiko-renderer@0.413.1
  - @cosmicdrift/kumiko-bundled-features@0.413.1
  - @cosmicdrift/kumiko-types@0.413.1
  - @cosmicdrift/kumiko-framework@0.413.1
  - @cosmicdrift/kumiko-renderer-puppeteer-client@0.413.1

## 0.413.0

### Patch Changes

- Updated dependencies [06dfdb4]
- Updated dependencies [bc3aea0]
- Updated dependencies [0626fb7]
- Updated dependencies [b6c876d]
  - @cosmicdrift/kumiko-framework@0.413.0
  - @cosmicdrift/kumiko-bundled-features@0.413.0
  - @cosmicdrift/kumiko-renderer@0.413.0
  - @cosmicdrift/kumiko-renderer-puppeteer-client@0.413.0
  - @cosmicdrift/kumiko-types@0.413.0

## 0.412.0

### Patch Changes

- Updated dependencies [5d9b870]
- Updated dependencies [f155fcb]
- Updated dependencies [93aba34]
- Updated dependencies [348275a]
- Updated dependencies [84dd88f]
- Updated dependencies [f6a8fa7]
  - @cosmicdrift/kumiko-types@0.412.0
  - @cosmicdrift/kumiko-framework@0.412.0
  - @cosmicdrift/kumiko-bundled-features@0.412.0
  - @cosmicdrift/kumiko-renderer@0.412.0
  - @cosmicdrift/kumiko-renderer-puppeteer-client@0.412.0

## 0.411.0

### Patch Changes

- Updated dependencies [7985ab1]
- Updated dependencies [397c7d6]
- Updated dependencies [7985ab1]
- Updated dependencies [397c7d6]
- Updated dependencies [397c7d6]
- Updated dependencies [2ade68f]
- Updated dependencies [2ade68f]
  - @cosmicdrift/kumiko-bundled-features@0.411.0
  - @cosmicdrift/kumiko-types@0.411.0
  - @cosmicdrift/kumiko-framework@0.411.0
  - @cosmicdrift/kumiko-renderer@0.411.0
  - @cosmicdrift/kumiko-renderer-puppeteer-client@0.411.0

## 0.410.0

### Patch Changes

- Updated dependencies [f51a369]
  - @cosmicdrift/kumiko-types@0.410.0
  - @cosmicdrift/kumiko-framework@0.410.0
  - @cosmicdrift/kumiko-bundled-features@0.410.0
  - @cosmicdrift/kumiko-renderer@0.410.0
  - @cosmicdrift/kumiko-renderer-puppeteer-client@0.410.0

## 0.409.0

### Patch Changes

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
- Updated dependencies [1eecc1d]
- Updated dependencies [4161aa8]
- Updated dependencies [dcca36c]
- Updated dependencies [a8e08cf]
- Updated dependencies [6a8a07e]
- Updated dependencies [d2a1b3d]
- Updated dependencies [fb68269]
- Updated dependencies [61cb538]
- Updated dependencies [44d85e4]
- Updated dependencies [86e7f73]
- Updated dependencies [2aacb01]
- Updated dependencies [6181f9e]
- Updated dependencies [6056229]
- Updated dependencies [8c2c032]
- Updated dependencies [246fde6]
- Updated dependencies [61cb538]
- Updated dependencies [86e7f73]
- Updated dependencies [ad58cf2]
- Updated dependencies [ee30e47]
- Updated dependencies [248f1f4]
- Updated dependencies [2e426bf]
- Updated dependencies [3d2702d]
- Updated dependencies [ef46965]
- Updated dependencies [41c8953]
- Updated dependencies [a9c8650]
- Updated dependencies [b210415]
- Updated dependencies [e16a825]
- Updated dependencies [8903ae3]
- Updated dependencies [8a11519]
- Updated dependencies [4f4c995]
- Updated dependencies [d680b38]
- Updated dependencies [d5eeccf]
  - @cosmicdrift/kumiko-types@0.409.0
  - @cosmicdrift/kumiko-framework@0.409.0
  - @cosmicdrift/kumiko-renderer@0.409.0
  - @cosmicdrift/kumiko-bundled-features@0.409.0
  - @cosmicdrift/kumiko-renderer-puppeteer-client@0.409.0

## 0.408.0

### Patch Changes

- Updated dependencies [4a1ddd6]
- Updated dependencies [d7a16a4]
  - @cosmicdrift/kumiko-bundled-features@0.408.0
  - @cosmicdrift/kumiko-framework@0.408.0
  - @cosmicdrift/kumiko-renderer@0.408.0
  - @cosmicdrift/kumiko-renderer-puppeteer-client@0.408.0
  - @cosmicdrift/kumiko-types@0.408.0

## 0.407.0

### Patch Changes

- Updated dependencies [0929505]
- Updated dependencies [5da2b15]
- Updated dependencies [452d7fa]
  - @cosmicdrift/kumiko-framework@0.407.0
  - @cosmicdrift/kumiko-bundled-features@0.407.0
  - @cosmicdrift/kumiko-renderer@0.407.0
  - @cosmicdrift/kumiko-renderer-puppeteer-client@0.407.0
  - @cosmicdrift/kumiko-types@0.407.0

## 0.406.0

### Patch Changes

- Updated dependencies [bba71a9]
- Updated dependencies [bba71a9]
  - @cosmicdrift/kumiko-framework@0.406.0
  - @cosmicdrift/kumiko-bundled-features@0.406.0
  - @cosmicdrift/kumiko-types@0.406.0
  - @cosmicdrift/kumiko-renderer@0.406.0
  - @cosmicdrift/kumiko-renderer-puppeteer-client@0.406.0

## 0.405.0

### Patch Changes

- Updated dependencies [c0b5f51]
- Updated dependencies [403f98c]
- Updated dependencies [5f46e2b]
- Updated dependencies [6a35c7c]
- Updated dependencies [b3c8bc5]
  - @cosmicdrift/kumiko-framework@0.405.0
  - @cosmicdrift/kumiko-bundled-features@0.405.0
  - @cosmicdrift/kumiko-renderer@0.405.0
  - @cosmicdrift/kumiko-renderer-puppeteer-client@0.405.0
  - @cosmicdrift/kumiko-types@0.405.0

## 0.404.1

### Patch Changes

- Updated dependencies [a4a43c2]
  - @cosmicdrift/kumiko-bundled-features@0.404.1
  - @cosmicdrift/kumiko-framework@0.404.1
  - @cosmicdrift/kumiko-renderer-puppeteer-client@0.404.1
  - @cosmicdrift/kumiko-renderer@0.404.1
  - @cosmicdrift/kumiko-types@0.404.1

## 0.404.0

### Patch Changes

- Updated dependencies [7123167]
- Updated dependencies [7123167]
- Updated dependencies [7123167]
  - @cosmicdrift/kumiko-types@0.404.0
  - @cosmicdrift/kumiko-framework@0.404.0
  - @cosmicdrift/kumiko-bundled-features@0.404.0
  - @cosmicdrift/kumiko-renderer@0.404.0
  - @cosmicdrift/kumiko-renderer-puppeteer-client@0.404.0

## 0.403.0

### Patch Changes

- Updated dependencies [28ffdc2]
  - @cosmicdrift/kumiko-types@0.403.0
  - @cosmicdrift/kumiko-framework@0.403.0
  - @cosmicdrift/kumiko-renderer@0.403.0
  - @cosmicdrift/kumiko-bundled-features@0.403.0
  - @cosmicdrift/kumiko-renderer-puppeteer-client@0.403.0

## 0.402.0

### Patch Changes

- Updated dependencies [1f8a50c]
- Updated dependencies [e99caa1]
- Updated dependencies [6fd7cbc]
- Updated dependencies [7822446]
- Updated dependencies [db35c43]
- Updated dependencies [ba148ac]
- Updated dependencies [dd2b30f]
  - @cosmicdrift/kumiko-bundled-features@0.402.0
  - @cosmicdrift/kumiko-framework@0.402.0
  - @cosmicdrift/kumiko-renderer@0.402.0
  - @cosmicdrift/kumiko-types@0.402.0
  - @cosmicdrift/kumiko-renderer-puppeteer-client@0.402.0

## 0.401.0

### Patch Changes

- Updated dependencies [a11ae25]
- Updated dependencies [2ee38e5]
- Updated dependencies [2ee38e5]
  - @cosmicdrift/kumiko-bundled-features@0.401.0
  - @cosmicdrift/kumiko-framework@0.401.0
  - @cosmicdrift/kumiko-types@0.401.0
  - @cosmicdrift/kumiko-renderer@0.401.0
  - @cosmicdrift/kumiko-renderer-puppeteer-client@0.401.0

## 0.400.0

### Patch Changes

- Updated dependencies [5e5fa91]
- Updated dependencies [4bf242b]
- Updated dependencies [fa62e07]
- Updated dependencies [d8c43e7]
- Updated dependencies [10ee71d]
- Updated dependencies [e742383]
- Updated dependencies [10ee71d]
  - @cosmicdrift/kumiko-framework@0.400.0
  - @cosmicdrift/kumiko-types@0.400.0
  - @cosmicdrift/kumiko-renderer@0.400.0
  - @cosmicdrift/kumiko-bundled-features@0.400.0
  - @cosmicdrift/kumiko-renderer-puppeteer-client@0.400.0

## 0.399.0

### Patch Changes

- Updated dependencies [f6a0ca5]
- Updated dependencies [8cb9276]
- Updated dependencies [13a9366]
- Updated dependencies [a097d17]
- Updated dependencies [13a9366]
- Updated dependencies [13a9366]
- Updated dependencies [13a9366]
- Updated dependencies [13a9366]
- Updated dependencies [13a9366]
  - @cosmicdrift/kumiko-framework@0.399.0
  - @cosmicdrift/kumiko-types@0.399.0
  - @cosmicdrift/kumiko-bundled-features@0.399.0
  - @cosmicdrift/kumiko-renderer@0.399.0
  - @cosmicdrift/kumiko-renderer-puppeteer-client@0.399.0

## 0.398.0

### Patch Changes

- Updated dependencies [1b96c8c]
- Updated dependencies [bb422a5]
- Updated dependencies [0fe069a]
  - @cosmicdrift/kumiko-renderer@0.398.0
  - @cosmicdrift/kumiko-types@0.398.0
  - @cosmicdrift/kumiko-bundled-features@0.398.0
  - @cosmicdrift/kumiko-framework@0.398.0
  - @cosmicdrift/kumiko-renderer-puppeteer-client@0.398.0

## 0.397.0

### Patch Changes

- 944b4d2: The layout and PDF editors only ask for branding when managed-pages is mounted, so apps without it no longer log a 404 on every editor open.
  
  <!-- kumiko-changes
  feature: document-designer
  type: fix
  title: Editors skip the branding query without managed-pages
  detail: The layout editor and the PDF template editor queried managed-pages:query:branding unconditionally. In an app without managed-pages that query has no handler and answered 404 each time an editor opened. They now check the app schema for managed-pages first and show branding as unavailable without asking.
  -->
- Updated dependencies [9be3d0d]
- Updated dependencies [e771b3d]
- Updated dependencies [390025c]
- Updated dependencies [9be3d0d]
- Updated dependencies [e771b3d]
- Updated dependencies [390025c]
- Updated dependencies [390025c]
  - @cosmicdrift/kumiko-bundled-features@0.397.0
  - @cosmicdrift/kumiko-framework@0.397.0
  - @cosmicdrift/kumiko-types@0.397.0
  - @cosmicdrift/kumiko-renderer-puppeteer-client@0.397.0
  - @cosmicdrift/kumiko-renderer@0.397.0

## 0.396.0

### Patch Changes

- Updated dependencies [dd12c0d]
  - @cosmicdrift/kumiko-framework@0.396.0
  - @cosmicdrift/kumiko-types@0.396.0
  - @cosmicdrift/kumiko-bundled-features@0.396.0
  - @cosmicdrift/kumiko-renderer@0.396.0
  - @cosmicdrift/kumiko-renderer-puppeteer-client@0.396.0

## 0.395.0

### Patch Changes

- Updated dependencies [6599341]
- Updated dependencies [22ded17]
- Updated dependencies [092c5d7]
- Updated dependencies [6599341]
- Updated dependencies [9bce295]
- Updated dependencies [373a722]
  - @cosmicdrift/kumiko-bundled-features@0.395.0
  - @cosmicdrift/kumiko-renderer@0.395.0
  - @cosmicdrift/kumiko-types@0.395.0
  - @cosmicdrift/kumiko-framework@0.395.0
  - @cosmicdrift/kumiko-renderer-puppeteer-client@0.395.0

## 0.394.0

### Patch Changes

- Updated dependencies [a91f814]
- Updated dependencies [6effc06]
- Updated dependencies [5760047]
- Updated dependencies [5760047]
- Updated dependencies [5760047]
- Updated dependencies [5760047]
- Updated dependencies [0a3288c]
- Updated dependencies [b638ec7]
- Updated dependencies [307f9cb]
- Updated dependencies [6831978]
- Updated dependencies [a91f814]
- Updated dependencies [9638cd4]
- Updated dependencies [9c4e277]
- Updated dependencies [9638cd4]
- Updated dependencies [9638cd4]
- Updated dependencies [9638cd4]
- Updated dependencies [d24b405]
- Updated dependencies [eecf6fa]
- Updated dependencies [9638cd4]
- Updated dependencies [d40dded]
- Updated dependencies [9c4e277]
- Updated dependencies [9c4e277]
- Updated dependencies [a91f814]
- Updated dependencies [a91f814]
- Updated dependencies [b638ec7]
- Updated dependencies [b638ec7]
- Updated dependencies [307f9cb]
  - @cosmicdrift/kumiko-bundled-features@0.394.0
  - @cosmicdrift/kumiko-framework@0.394.0
  - @cosmicdrift/kumiko-renderer@0.394.0
  - @cosmicdrift/kumiko-types@0.394.0
  - @cosmicdrift/kumiko-renderer-puppeteer-client@0.394.0

## 0.393.0

### Patch Changes

- Updated dependencies [c01eb22]
  - @cosmicdrift/kumiko-bundled-features@0.393.0
  - @cosmicdrift/kumiko-renderer-puppeteer-client@0.393.0
  - @cosmicdrift/kumiko-renderer@0.393.0
  - @cosmicdrift/kumiko-framework@0.393.0
  - @cosmicdrift/kumiko-types@0.393.0

## 0.392.2

### Patch Changes

- Updated dependencies [9bd6b78]
- Updated dependencies [970a751]
  - @cosmicdrift/kumiko-bundled-features@0.392.2
  - @cosmicdrift/kumiko-framework@0.392.2
  - @cosmicdrift/kumiko-renderer-puppeteer-client@0.392.2
  - @cosmicdrift/kumiko-renderer@0.392.2
  - @cosmicdrift/kumiko-types@0.392.2

## 0.392.1

### Patch Changes

- Updated dependencies [51fc72c]
- Updated dependencies [1ded969]
  - @cosmicdrift/kumiko-bundled-features@0.392.1
  - @cosmicdrift/kumiko-renderer@0.392.1
  - @cosmicdrift/kumiko-renderer-puppeteer-client@0.392.1
  - @cosmicdrift/kumiko-framework@0.392.1
  - @cosmicdrift/kumiko-types@0.392.1

## 0.392.0

### Patch Changes

- Updated dependencies [383b6a8]
- Updated dependencies [99eea8a]
- Updated dependencies [4810041]
- Updated dependencies [3cfb343]
- Updated dependencies [3d7f455]
- Updated dependencies [c22ca75]
- Updated dependencies [e92277d]
- Updated dependencies [05c9bef]
- Updated dependencies [c639de3]
- Updated dependencies [95227c3]
  - @cosmicdrift/kumiko-framework@0.392.0
  - @cosmicdrift/kumiko-bundled-features@0.392.0
  - @cosmicdrift/kumiko-types@0.392.0
  - @cosmicdrift/kumiko-renderer@0.392.0
  - @cosmicdrift/kumiko-renderer-puppeteer-client@0.392.0

## 0.391.1

### Patch Changes

- Updated dependencies [70ceb25]
- Updated dependencies [20b9632]
  - @cosmicdrift/kumiko-framework@0.391.1
  - @cosmicdrift/kumiko-bundled-features@0.391.1
  - @cosmicdrift/kumiko-renderer@0.391.1
  - @cosmicdrift/kumiko-renderer-puppeteer-client@0.391.1
  - @cosmicdrift/kumiko-types@0.391.1

## 0.391.0

### Patch Changes

- Updated dependencies [8e6d41e]
- Updated dependencies [c823c6f]
- Updated dependencies [6629d51]
- Updated dependencies [ffe0424]
  - @cosmicdrift/kumiko-framework@0.391.0
  - @cosmicdrift/kumiko-bundled-features@0.391.0
  - @cosmicdrift/kumiko-types@0.391.0
  - @cosmicdrift/kumiko-renderer@0.391.0
  - @cosmicdrift/kumiko-renderer-puppeteer-client@0.391.0

## 0.390.1

### Patch Changes

- Updated dependencies [8297c01]
  - @cosmicdrift/kumiko-framework@0.390.1
  - @cosmicdrift/kumiko-bundled-features@0.390.1
  - @cosmicdrift/kumiko-renderer@0.390.1
  - @cosmicdrift/kumiko-types@0.390.1
  - @cosmicdrift/kumiko-renderer-puppeteer-client@0.390.1

## 0.390.0

### Patch Changes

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
- 87271b5: The PDF template editor only uses a template detail whose id matches the row picked for the current scope and locale.
  
  <!-- kumiko-changes
  feature: document-designer
  type: fix
  title: The PDF editor no longer saves or publishes the previous row after a scope switch
  detail: When the host scope changed while the editor was open, for example once the SystemAdmin role loaded, the editor kept showing the tenant copy until the system row arrived. Save then wrote the tenant content as the system template, and publish sent the tenant row to publishSystem. The editor now shows the loading state until the detail of the newly picked row has loaded.
  -->
- 839325f: Split the PDF, layout and mail editors into state hooks, logic modules and render functions.
  
  <!-- kumiko-changes
  feature: document-designer
  type: improvement
  title: Split PDF, layout and mail editors into hooks and render functions
  detail: PdfTemplateEditor, LayoutEditorBody and MailEditorBody compose focused state hooks, pure logic modules and render functions for chrome, panes and previews. Rendered markup and behavior are unchanged.
  -->
- Updated dependencies [38e816b]
- Updated dependencies [2376b07]
- Updated dependencies [1a7eebe]
- Updated dependencies [5d7dfe1]
- Updated dependencies [a01d30a]
- Updated dependencies [c2fd4b3]
- Updated dependencies [4f4ec30]
- Updated dependencies [86af2d0]
- Updated dependencies [22f792d]
- Updated dependencies [84e9d9c]
- Updated dependencies [c2fd4b3]
- Updated dependencies [454b49d]
- Updated dependencies [4b36bd9]
- Updated dependencies [21b70ba]
- Updated dependencies [be576a7]
- Updated dependencies [5ee91c6]
- Updated dependencies [febcd93]
- Updated dependencies [c2fd4b3]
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
- Updated dependencies [8c25e2f]
- Updated dependencies [d6c1dec]
- Updated dependencies [22f9f23]
- Updated dependencies [9cf6cc6]
- Updated dependencies [6c1151a]
- Updated dependencies [54cda5b]
- Updated dependencies [9e6de88]
- Updated dependencies [a08fc93]
- Updated dependencies [78654fd]
- Updated dependencies [c64181f]
- Updated dependencies [1d392a4]
- Updated dependencies [276216d]
- Updated dependencies [5d38d3c]
- Updated dependencies [dd62f90]
- Updated dependencies [f5f2fe9]
- Updated dependencies [a01d30a]
  - @cosmicdrift/kumiko-bundled-features@0.390.0
  - @cosmicdrift/kumiko-framework@0.390.0
  - @cosmicdrift/kumiko-renderer@0.390.0
  - @cosmicdrift/kumiko-types@0.390.0
  - @cosmicdrift/kumiko-renderer-puppeteer-client@0.390.0

## 0.389.0

### Patch Changes

- 8a6508a: The layout editor edits the scope of the screen it was opened from. Before, a SystemAdmin who clicked Edit on a system-origin layout row on the tenant screen silently edited and published the system layout for all tenants. The tenant overview now always opens the tenant editor, the platform overview opens the new `platform-layout-editor` screen (SystemAdmin only) for the system layout, the editor asks `layout-source` for `scope` tenant or system, and `layout-source` refuses `scope: "system"` for anyone but a SystemAdmin.
  
  <!-- kumiko-changes
  feature: document-designer
  type: fix
  title: layout editor scope follows the entry screen
  detail: The tenant overview opens layout rows in the tenant editor even for a SystemAdmin, so a system-origin row there loads and saves the tenant layout through layout-source with scope tenant and upsert-tenant. The platform overview opens the new platform-layout-editor screen (PLATFORM_LAYOUT_EDITOR_SCREEN_ID) for the system layout. layout-source takes an optional scope and answers 403 to scope system for non-SystemAdmins. templateRowActions now takes { platform }.
  -->
- fe7a9b3: The mail editor drops a record pick when the declared variables of the template change. Before, a pick kept travelling with preview and test mail and, once a variable was removed and added again, brought its old value back. A pick for a variable that is not declared is still filtered out of the request.
  
  <!-- kumiko-changes
  feature: document-designer
  type: fix
  title: mail editor resets the record pick when variables change
  detail: The picked record values are cleared as soon as the set of declared variables changes, so a removed or renamed variable no longer leaves a stale pick behind and a re-added variable does not revive an old value.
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
- Updated dependencies [77a25ac]
- Updated dependencies [e2211ac]
- Updated dependencies [641f268]
- Updated dependencies [ffbb25e]
- Updated dependencies [641f268]
- Updated dependencies [ffbb25e]
- Updated dependencies [ad0c891]
- Updated dependencies [947470b]
- Updated dependencies [1dc3182]
- Updated dependencies [dd5fd28]
- Updated dependencies [a50674e]
- Updated dependencies [8a6508a]
- Updated dependencies [53e2a0e]
- Updated dependencies [9253635]
- Updated dependencies [ab1ca17]
- Updated dependencies [f75a6dd]
- Updated dependencies [5b72552]
- Updated dependencies [bd1b61a]
- Updated dependencies [5947ab0]
- Updated dependencies [7d5f95c]
- Updated dependencies [2dd1de3]
- Updated dependencies [7336a78]
- Updated dependencies [768a67e]
- Updated dependencies [f0c2983]
- Updated dependencies [c14ccd3]
- Updated dependencies [ae805dd]
- Updated dependencies [203085b]
- Updated dependencies [6eb3960]
- Updated dependencies [6bb9d66]
- Updated dependencies [a407a3c]
- Updated dependencies [9a72476]
- Updated dependencies [d8f9c73]
- Updated dependencies [91fb415]
- Updated dependencies [9253635]
- Updated dependencies [e5fe5f2]
- Updated dependencies [8628ea3]
- Updated dependencies [bec6021]
- Updated dependencies [ae66401]
- Updated dependencies [bec6021]
- Updated dependencies [9253635]
- Updated dependencies [a50674e]
- Updated dependencies [59028a5]
- Updated dependencies [5b707a6]
- Updated dependencies [cee9e32]
- Updated dependencies [aa83c70]
- Updated dependencies [bec6021]
- Updated dependencies [a50674e]
- Updated dependencies [80399a2]
- Updated dependencies [59028a5]
- Updated dependencies [a50674e]
- Updated dependencies [c37831d]
- Updated dependencies [d6940f1]
- Updated dependencies [ff84ee4]
- Updated dependencies [2602c62]
- Updated dependencies [2602c62]
- Updated dependencies [2602c62]
- Updated dependencies [2602c62]
- Updated dependencies [2602c62]
- Updated dependencies [2602c62]
- Updated dependencies [2602c62]
- Updated dependencies [2602c62]
- Updated dependencies [2602c62]
- Updated dependencies [2602c62]
- Updated dependencies [8449190]
- Updated dependencies [080c5e7]
- Updated dependencies [76c95ae]
  - @cosmicdrift/kumiko-bundled-features@0.389.0
  - @cosmicdrift/kumiko-framework@0.389.0
  - @cosmicdrift/kumiko-types@0.389.0
  - @cosmicdrift/kumiko-renderer@0.389.0
  - @cosmicdrift/kumiko-renderer-puppeteer-client@0.389.0

## 0.388.0

### Patch Changes

- ff553d1: Row actions stay on one line, edit forms keep declared columns and select width, and a system-scope configEdit reads the system level.
  
  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: Single-line row actions, stable form columns and select width, system-scope configEdit
  detail: Row actions never wrap onto a second line; the template overview lets long titles break and cuts the slug earlier so the table keeps room at 1280 px. In screen forms a section with explicitly declared columns (two or more) lays out as that many columns, and a select cell is as wide as a text cell instead of growing with its help text. A configEdit screen with scope system now reads the system level, so a SystemAdmin no longer sees the value of their own tenant row.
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
- 22bc0a7: Review fixes: seeded layout titles resolve in the PDF editor and mail rail, the client-error rate limiter evicts the least recently seen IPs instead of resetting every window, the SSE heartbeat ping counts towards stalled-client detection, and the `__Host-` session cookies are expired even with `secureCookies:false`. The exported `runAsDirectCallEntry` is now `runAsAgentToolCallEntry`.
  
  <!-- kumiko-changes
  feature: document-designer
  type: fix
  title: Seeded layout titles show translated in the PDF editor and mail rail
  detail: A layout seeded with a title i18n key now shows its translated name in the PDF editor header and the mail editor properties rail instead of the raw key.
  -->
  
  <!-- kumiko-changes
  feature: framework
  type: fix
  title: Client-error rate limit survives address rotation
  detail: Without Redis, the per-process limiter now drops the least recently seen IPs when more than 10000 are tracked, so a flood of fresh addresses no longer resets the window of every other IP.
  -->
  
  <!-- kumiko-changes
  feature: framework
  type: fix
  title: Stalled SSE clients are dropped without further broadcasts
  detail: The heartbeat ping is written and tracked like entity frames instead of awaited, so a client that stopped reading is aborted at the next heartbeat after the stall timeout and releases its broker slot.
  -->
  
  <!-- kumiko-changes
  feature: framework
  type: fix
  title: Leftover __Host- cookies are expired with secureCookies:false too
  detail: Clearing the session cookies now always sends the Secure delete for the __Host- auth and csrf variants when the configured names are unprefixed, so an app switched to secureCookies:false behind a TLS proxy no longer keeps a stale __Host- csrf cookie.
  -->
  
  <!-- kumiko-changes
  feature: framework
  type: breaking
  title: runAsDirectCallEntry renamed to runAsAgentToolCallEntry
  detail: The internal request-context helper also marks its scope as an agent tool call, so the name now says so; it stays reserved for dispatchToolCall.
  migration: replace imports of runAsDirectCallEntry from @cosmicdrift/kumiko-framework/internal/request-context with runAsAgentToolCallEntry; the signature is unchanged
  -->
- Updated dependencies [7e54012]
- Updated dependencies [f81f639]
- Updated dependencies [bd38fdc]
- Updated dependencies [7447ac1]
- Updated dependencies [7e54012]
- Updated dependencies [b4be520]
- Updated dependencies [ff553d1]
- Updated dependencies [e1c01e4]
- Updated dependencies [2b49eb8]
- Updated dependencies [be79841]
- Updated dependencies [1adee91]
- Updated dependencies [9eec92b]
- Updated dependencies [044428c]
- Updated dependencies [9ba9cf4]
- Updated dependencies [7e54012]
- Updated dependencies [4e3bb2c]
- Updated dependencies [ff553d1]
- Updated dependencies [6262122]
- Updated dependencies [453b3f0]
- Updated dependencies [4ce85cd]
- Updated dependencies [ee0aaf9]
- Updated dependencies [ed4e21b]
- Updated dependencies [374a12b]
- Updated dependencies [cecdf71]
- Updated dependencies [014b9ab]
- Updated dependencies [37db191]
- Updated dependencies [b62c381]
- Updated dependencies [ab7c4ee]
- Updated dependencies [5520352]
- Updated dependencies [a0a8204]
- Updated dependencies [7ef7e6c]
- Updated dependencies [2924949]
- Updated dependencies [c52702e]
- Updated dependencies [b62e6cd]
- Updated dependencies [1e3e94d]
- Updated dependencies [084c9c0]
- Updated dependencies [c5b197e]
- Updated dependencies [c2a97fd]
- Updated dependencies [669cd2e]
- Updated dependencies [3c57f8f]
- Updated dependencies [2fb7e2b]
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
- Updated dependencies [1425622]
  - @cosmicdrift/kumiko-framework@0.388.0
  - @cosmicdrift/kumiko-renderer@0.388.0
  - @cosmicdrift/kumiko-bundled-features@0.388.0
  - @cosmicdrift/kumiko-types@0.388.0
  - @cosmicdrift/kumiko-renderer-puppeteer-client@0.388.0

## 0.387.0

### Patch Changes

- Updated dependencies [10d7581]
- Updated dependencies [935306d]
- Updated dependencies [39afc25]
- Updated dependencies [e4ea6e1]
- Updated dependencies [5a25c89]
- Updated dependencies [2b4c84a]
- Updated dependencies [c25b54f]
- Updated dependencies [de7a63d]
  - @cosmicdrift/kumiko-framework@0.387.0
  - @cosmicdrift/kumiko-bundled-features@0.387.0
  - @cosmicdrift/kumiko-renderer@0.387.0
  - @cosmicdrift/kumiko-types@0.387.0
  - @cosmicdrift/kumiko-renderer-puppeteer-client@0.387.0

## 0.386.0

### Patch Changes

- Updated dependencies [f0a9e8f]
- Updated dependencies [5759e39]
  - @cosmicdrift/kumiko-framework@0.386.0
  - @cosmicdrift/kumiko-types@0.386.0
  - @cosmicdrift/kumiko-renderer@0.386.0
  - @cosmicdrift/kumiko-bundled-features@0.386.0
  - @cosmicdrift/kumiko-renderer-puppeteer-client@0.386.0

## 0.385.0

### Patch Changes

- Updated dependencies [3b011a8]
- Updated dependencies [9950dd0]
- Updated dependencies [e345be5]
  - @cosmicdrift/kumiko-framework@0.385.0
  - @cosmicdrift/kumiko-bundled-features@0.385.0
  - @cosmicdrift/kumiko-types@0.385.0
  - @cosmicdrift/kumiko-renderer@0.385.0
  - @cosmicdrift/kumiko-renderer-puppeteer-client@0.385.0

## 0.384.0

### Minor Changes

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

- Updated dependencies [c28119a]
- Updated dependencies [f516b5d]
- Updated dependencies [26cd745]
- Updated dependencies [26cd745]
- Updated dependencies [26cd745]
  - @cosmicdrift/kumiko-framework@0.384.0
  - @cosmicdrift/kumiko-bundled-features@0.384.0
  - @cosmicdrift/kumiko-types@0.384.0
  - @cosmicdrift/kumiko-renderer@0.384.0
  - @cosmicdrift/kumiko-renderer-puppeteer-client@0.384.0

## 0.383.1

### Patch Changes

- Updated dependencies [4ea38e1]
  - @cosmicdrift/kumiko-framework@0.383.1
  - @cosmicdrift/kumiko-bundled-features@0.383.1
  - @cosmicdrift/kumiko-renderer@0.383.1
  - @cosmicdrift/kumiko-renderer-puppeteer-client@0.383.1
  - @cosmicdrift/kumiko-types@0.383.1

## 0.383.0

### Minor Changes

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
  - @cosmicdrift/kumiko-renderer@0.383.0
  - @cosmicdrift/kumiko-bundled-features@0.383.0
  - @cosmicdrift/kumiko-renderer-puppeteer-client@0.383.0

## 0.382.0

### Patch Changes

- @cosmicdrift/kumiko-bundled-features@0.382.0
  - @cosmicdrift/kumiko-framework@0.382.0
  - @cosmicdrift/kumiko-renderer@0.382.0
  - @cosmicdrift/kumiko-renderer-puppeteer-client@0.382.0
  - @cosmicdrift/kumiko-types@0.382.0

## 0.381.0

### Patch Changes

- Updated dependencies [0d2692f]
  - @cosmicdrift/kumiko-renderer@0.381.0
  - @cosmicdrift/kumiko-bundled-features@0.381.0
  - @cosmicdrift/kumiko-framework@0.381.0
  - @cosmicdrift/kumiko-renderer-puppeteer-client@0.381.0
  - @cosmicdrift/kumiko-types@0.381.0

## 0.380.0

### Patch Changes

- Updated dependencies [07ccdc9]
  - @cosmicdrift/kumiko-framework@0.380.0
  - @cosmicdrift/kumiko-types@0.380.0
  - @cosmicdrift/kumiko-bundled-features@0.380.0
  - @cosmicdrift/kumiko-renderer@0.380.0
  - @cosmicdrift/kumiko-renderer-puppeteer-client@0.380.0

## 0.379.0

### Minor Changes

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
- d72e1fc: The runtime of a feature file now follows from its path: `src/<feature>/web/**` is client code, everything else is server or isomorphic. The `@runtime` markers are gone from bundled-features and the document designer, and the isomorphic constants, i18n and name files moved under `web/`. Every existing export subpath stays valid and points at the new file.
  
  <!-- kumiko-changes
  feature: user-data-rights
  type: improvement
  title: Client files of a feature live under web/
  detail: Files that carried a runtime-client marker moved into <feature>/web/ (constants.ts, i18n.ts, qualified-names and similar), so the runtime-isolation guard reads the runtime from the path. Export subpaths such as ./tenant/constants are unchanged; only relative imports into the old file locations break. The web-side translation glue of user-data-rights, managed-pages, admin-shell, audit, jobs and the document designer is now web/default-translations.ts.
  migration: Run bun kumiko-upgrade --apply, or bun kumiko codemod feature-layout . --write. It moves every file marked as runtime client from src/features/<feature>/ into src/features/<feature>/web/, rewrites the relative imports and drops the marker. Add --check to list what is left.
  codemod: scripts/codemod/feature-layout.ts
  -->
  
  <!-- kumiko-changes
  feature: guards
  type: improvement
  title: App-feature-structure guard flags runtime-client markers
  detail: The guard reports a runtime-client marker in a feature file, outside web/ as client code in the server tree and inside web/ as redundant. dev/ is classified as the dev runtime by path.
  -->
- Updated dependencies [ba1a10e]
- Updated dependencies [ba1a10e]
- Updated dependencies [aa886cc]
- Updated dependencies [ba1a10e]
- Updated dependencies [2a057b1]
- Updated dependencies [5876d7b]
- Updated dependencies [ba1a10e]
- Updated dependencies [ba1a10e]
- Updated dependencies [ba1a10e]
- Updated dependencies [632da48]
- Updated dependencies [632da48]
- Updated dependencies [632da48]
- Updated dependencies [94d55c0]
- Updated dependencies [d72e1fc]
- Updated dependencies [ba1a10e]
- Updated dependencies [ba1a10e]
- Updated dependencies [ba1a10e]
- Updated dependencies [9d81e04]
- Updated dependencies [ba1a10e]
- Updated dependencies [7b01b0d]
- Updated dependencies [7b01b0d]
- Updated dependencies [ece210b]
- Updated dependencies [7b01b0d]
- Updated dependencies [ece210b]
- Updated dependencies [ece210b]
- Updated dependencies [ece210b]
- Updated dependencies [ece210b]
- Updated dependencies [ece210b]
- Updated dependencies [ece210b]
- Updated dependencies [ece210b]
- Updated dependencies [ece210b]
- Updated dependencies [ece210b]
- Updated dependencies [434be6e]
  - @cosmicdrift/kumiko-renderer@0.379.0
  - @cosmicdrift/kumiko-framework@0.379.0
  - @cosmicdrift/kumiko-types@0.379.0
  - @cosmicdrift/kumiko-bundled-features@0.379.0
  - @cosmicdrift/kumiko-renderer-puppeteer-client@0.379.0

## 0.378.0

### Minor Changes

- 2d7ee3e: Document PDFs can embed the images of a record
  
  <!-- kumiko-changes
  feature: template-resolver
  type: improvement
  title: Document PDFs embed the images of a record
  detail: A template variable of type images (templateVariable.images()) holds FileRef ids of the record. The new Images block (div[data-images], PDF templates only, rejected for mail kinds) renders them as data-URI images in the real PDF render. Only files of the rendering tenant are read, only png, jpeg, gif and webp, at most 24 images and 20 MB per document; missing, foreign, oversized or non-image ids are dropped silently. Previews and draft PDFs never read files and show one placeholder box per block. An images variable never renders as inline text. i18n keys template-resolver.documentEditor.images, template-resolver.documentEditor.imagesVariable and templateResolver.errors.document.imagesBlockPdfOnly ship in de, es, fr and it.
  migration: Declare a template variable with type `images`, place the Images block, and pass FileRef ids of the record in `variables`. Images resolve only in the real PDF render, previews show placeholders. The ids must come from the record on the server, never from client input: a resolved id is read for the whole tenant without an entity access check.
  -->
- a08f6d6: Only the SystemAdmin edits templates by default. An app unlocks TenantAdmins per kind and slug with `createTemplateResolverFeature({ tenantEditable: [{ kind, slug, access }] })`; reading and delivery are unchanged. Template collections without an `access` rule are SystemAdmin-only. The document designer takes `createDocumentDesignerFeature({ access })` for its editor screens, and `composeRendererStack` passes `templateResolver` options through.
  
  <!-- kumiko-changes
  feature: template-resolver
  type: breaking
  title: Template editing is SystemAdmin-only unless the app unlocks it
  detail: Every tenant write handler, the overview and resource upload accept SystemAdmin only, plus the roles of the tenantEditable entries. A write on a template that is not unlocked fails with templateNotTenantEditable. The test send follows the same rule. For a non-SystemAdmin an unknown template id answers 403 like a locked one, so the response does not reveal whether it exists. Collections without an access rule default to SystemAdmin.
  migration: Where TenantAdmins must keep editing a template, pass tenantEditable to createTemplateResolverFeature, for example tenantEditable: [{ kind: "mail", slug: "billing:notify:invoice-issued", access: { roles: ["TenantAdmin"] } }]. Give template collections an explicit access rule if tenants should manage them.
  -->
  
  <!-- kumiko-changes
  feature: document-designer
  type: breaking
  title: Designer screens are SystemAdmin-only unless the app passes access
  detail: The templates screen, layout, PDF and mail editors are visible to SystemAdmin only by default. createDocumentDesignerFeature takes an optional access rule whose roles are added.
  migration: Pass createDocumentDesignerFeature({ access: templateEditAccess(tenantEditable) }) with the same entries given to the template resolver when TenantAdmins edit templates.
  -->
  
  <!-- kumiko-changes
  feature: dev-server
  type: improvement
  title: composeRendererStack forwards templateResolver options
  detail: RendererStackOptions.templateResolver is passed to createTemplateResolverFeature, so an app can set tenantEditable.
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

- f47cbd1: Files fields show download and PDF preview on detail screens
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: Files fields show download and PDF preview
  detail: A read-only detail field with renderer { format: "file" } (projectionDetail, readOnly edit field) lists each file with its name and a download link; PDFs get an inline preview toggle. New optional primitive FileValueList, and PdfPreview (moved here from the document designer) with a per-source bounded document cache so several PDFs can share a page. i18n keys kumiko.field.file-list.download/preview/hidePreview and kumiko.widget.pdf-preview.* ship in de, es, fr and it.
  migration: PdfPreview is now exported from @cosmicdrift/kumiko-renderer/web (props: source {base64}|{url}, testId).
  -->
- ddb9d3d: The mail preview fills the editor column instead of a fixed 560px box
  
  <!-- kumiko-changes
  feature: document-designer
  type: fix
  title: Mail preview fills the editor column
  detail: The preview frame (HTML and plain text) had a fixed height of 560px, so long mails were cut off mid-sentence with an empty grey area below. The frame now grows with the center column (at least 420px) and scrolls inside.
  -->
- Updated dependencies [2d7ee3e]
- Updated dependencies [ebdac5c]
- Updated dependencies [f47cbd1]
- Updated dependencies [0250376]
- Updated dependencies [bde6050]
- Updated dependencies [a08f6d6]
- Updated dependencies [a08f6d6]
- Updated dependencies [a08f6d6]
- Updated dependencies [6352d97]
  - @cosmicdrift/kumiko-types@0.378.0
  - @cosmicdrift/kumiko-framework@0.378.0
  - @cosmicdrift/kumiko-bundled-features@0.378.0
  - @cosmicdrift/kumiko-renderer-puppeteer-client@0.378.0
  - @cosmicdrift/kumiko-renderer@0.378.0

## 0.377.0

### Patch Changes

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
- Updated dependencies [ae10fa6]
- Updated dependencies [e552c13]
- Updated dependencies [e3ecf83]
- Updated dependencies [c00af64]
- Updated dependencies [60a29a8]
- Updated dependencies [9400d43]
- Updated dependencies [c00af64]
- Updated dependencies [c00af64]
- Updated dependencies [fd450c2]
  - @cosmicdrift/kumiko-bundled-features@0.377.0
  - @cosmicdrift/kumiko-renderer@0.377.0
  - @cosmicdrift/kumiko-framework@0.377.0
  - @cosmicdrift/kumiko-types@0.377.0
  - @cosmicdrift/kumiko-renderer-puppeteer-client@0.377.0

## 0.376.0

### Patch Changes

- Updated dependencies [05ba6c5]
- Updated dependencies [5274ebc]
- Updated dependencies [6a15526]
- Updated dependencies [e3e3faa]
  - @cosmicdrift/kumiko-bundled-features@0.376.0
  - @cosmicdrift/kumiko-types@0.376.0
  - @cosmicdrift/kumiko-framework@0.376.0
  - @cosmicdrift/kumiko-renderer-puppeteer-client@0.376.0
  - @cosmicdrift/kumiko-headless@0.376.0
  - @cosmicdrift/kumiko-renderer@0.376.0
  - @cosmicdrift/kumiko-renderer-web@0.376.0

## 0.375.0

### Minor Changes

- 4ca58ad: Template preview and test mail can render with chosen values
  
  <!-- kumiko-changes
  feature: template-resolver
  type: improvement
  title: Preview and test mail render with the values of a picked record
  detail: `template-resolver:query:preview` and `template-resolver:write:send-test` accept an optional `variables` object that replaces the declared example values for the named variables. The values are checked against the template's variable schema like a real send (unknown names and wrong types are rejected as `variables.<name>` validation errors); variables not passed keep their example. The mail editor now passes the values picked through the preview record picker into the preview and the test mail instead of only listing them.
  -->

### Patch Changes

- Updated dependencies [4ca58ad]
- Updated dependencies [5c7b19e]
  - @cosmicdrift/kumiko-bundled-features@0.375.0
  - @cosmicdrift/kumiko-renderer-puppeteer-client@0.375.0
  - @cosmicdrift/kumiko-renderer@0.375.0
  - @cosmicdrift/kumiko-renderer-web@0.375.0
  - @cosmicdrift/kumiko-framework@0.375.0
  - @cosmicdrift/kumiko-headless@0.375.0
  - @cosmicdrift/kumiko-types@0.375.0

## 0.374.0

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
  - @cosmicdrift/kumiko-renderer@0.374.0
  - @cosmicdrift/kumiko-renderer-web@0.374.0
  - @cosmicdrift/kumiko-bundled-features@0.374.0
  - @cosmicdrift/kumiko-renderer-puppeteer-client@0.374.0

## 0.373.0

### Patch Changes

- Updated dependencies [6913834]
- Updated dependencies [6913834]
  - @cosmicdrift/kumiko-framework@0.373.0
  - @cosmicdrift/kumiko-types@0.373.0
  - @cosmicdrift/kumiko-bundled-features@0.373.0
  - @cosmicdrift/kumiko-headless@0.373.0
  - @cosmicdrift/kumiko-renderer@0.373.0
  - @cosmicdrift/kumiko-renderer-puppeteer-client@0.373.0
  - @cosmicdrift/kumiko-renderer-web@0.373.0

## 0.372.0

### Patch Changes

- 7c04d2a: Designer shows placeholder labels instead of raw names
  
  <!-- kumiko-changes
  feature: document-designer
  type: fix
  title: The designer names placeholders by their label everywhere
  detail: Placeholder chips in the mail subject, the header label, the footer note and the paper editor now show only the variable's label; the raw name stays available as a tooltip. The tone select reads "From placeholder: <label>" instead of "{{tone}}", and the validation notes in the preview list labels instead of names. The file-name hint in the settings is translated (de, en, es). Unknown placeholders and variables without a label still show their name.
  -->
- 7c04d2a: Designer sample values show money and dates like the rendered mail
  
  <!-- kumiko-changes
  feature: document-designer
  type: fix
  title: Sample values show formatted money and dates
  detail: The sample-values bar in the mail preview formats money, dates and percentages in the language of the selected tab and with the tenant currency, through the same helpers the mail and PDF renderers use (formatDocumentMoney, formatDocumentDate and formatDocumentPercent, now exported from kumiko-headless). An amount reads "1.284,50 €" instead of "128450 EUR". The required star in the placeholder list stays on the label's last word instead of wrapping onto its own line. config/web now exports ConfigQueries.
  -->
- 5cd8710: Empty values use one placeholder everywhere
  
  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: Empty values use one placeholder everywhere
  detail: Empty table cells, reference columns, read-only fields and dashboard lists now share one em dash placeholder (exported as EMPTY_VALUE_PLACEHOLDER from the headless package) instead of mixing en and em dashes.
  -->
- Updated dependencies [a4401ab]
- Updated dependencies [de53a14]
- Updated dependencies [16ab9fe]
- Updated dependencies [7c04d2a]
- Updated dependencies [7c04d2a]
- Updated dependencies [7c04d2a]
- Updated dependencies [5cd8710]
- Updated dependencies [236858e]
- Updated dependencies [5cd8710]
- Updated dependencies [5cd8710]
- Updated dependencies [27b759f]
- Updated dependencies [5cd8710]
- Updated dependencies [5cd8710]
- Updated dependencies [5cd8710]
- Updated dependencies [221f81c]
- Updated dependencies [dca222d]
- Updated dependencies [2cb8b4f]
- Updated dependencies [5cd8710]
- Updated dependencies [7c04d2a]
- Updated dependencies [4224023]
- Updated dependencies [9bc4bc4]
- Updated dependencies [7c04d2a]
  - @cosmicdrift/kumiko-framework@0.372.0
  - @cosmicdrift/kumiko-bundled-features@0.372.0
  - @cosmicdrift/kumiko-headless@0.372.0
  - @cosmicdrift/kumiko-renderer@0.372.0
  - @cosmicdrift/kumiko-renderer-web@0.372.0
  - @cosmicdrift/kumiko-types@0.372.0
  - @cosmicdrift/kumiko-renderer-puppeteer-client@0.372.0

## 0.371.1

### Patch Changes

- 183d968: Document Designer client strings in Spanish
  
  <!-- kumiko-changes
  feature: document-designer
  type: fix
  title: The Document Designer editor shows its own texts in Spanish
  detail: The client translation bundle of the Document Designer (canvas caption, origin bar, tenant customisations, resources, PDF settings, preview and validation messages) had only en and de, so Spanish users saw these texts in English. It now ships an es block that uses tú and the same terms as locale-es (organización, diseño, marcador). A parity test keeps the keys and placeholders of en, de and es aligned.
  -->
- @cosmicdrift/kumiko-bundled-features@0.371.1
  - @cosmicdrift/kumiko-framework@0.371.1
  - @cosmicdrift/kumiko-headless@0.371.1
  - @cosmicdrift/kumiko-renderer@0.371.1
  - @cosmicdrift/kumiko-renderer-puppeteer-client@0.371.1
  - @cosmicdrift/kumiko-renderer-web@0.371.1
  - @cosmicdrift/kumiko-types@0.371.1

## 0.371.0

### Patch Changes

- Updated dependencies [5a822b2]
  - @cosmicdrift/kumiko-bundled-features@0.371.0
  - @cosmicdrift/kumiko-framework@0.371.0
  - @cosmicdrift/kumiko-renderer@0.371.0
  - @cosmicdrift/kumiko-renderer-puppeteer-client@0.371.0
  - @cosmicdrift/kumiko-headless@0.371.0
  - @cosmicdrift/kumiko-renderer-web@0.371.0
  - @cosmicdrift/kumiko-types@0.371.0

## 0.370.0

### Minor Changes

- 2930518: Mail editor: informal German, tenant sender hint, readable button chips
  
  <!-- kumiko-changes
  feature: document-designer
  type: fix
  title: Designer addresses the user informally in German, points tenant-routed senders to Email sending and renders chips inside buttons
  detail: All German document designer strings use du like the rest of the framework; the formal locale overrides keep Sie. For a notification with tenantTransport the sender hint in the mail editor says the address comes from the tenant's Email sending settings and links to that screen when the app mounts it; TemplateUsageEntry gains tenantTransport. A placeholder chip inside a button block is now drawn in inverted colors so the button text stays readable in the editor.
  -->
- 2930518: Template variable labels can be i18n keys
  
  <!-- kumiko-changes
  feature: template-resolver
  type: improvement
  title: templateVariable label accepts an i18n key; the designer shows the translation instead of the raw name
  detail: A label given as i18n key (templateVariable.text({ label: "billing:mail.variable.invoiceNumber" }) plus r.translations in each locale) is translated in the designer's variable rail, in the chips on the paper, in the steps and repeat block heads, in the placeholder, button, repeat and steps pickers of the editor toolbar and in the missing-variables footer; the raw variable name stays visible as tooltip. Plain-text labels keep working, a key without translation falls back to the key text. The server preview (sampleValuesFor, now with an optional labelText translator) names sample values by the translated label in the draft's locale. variableLabelMap in document-designer now takes the translator as first argument. VariableChips in the renderer takes optional labels.
  -->

### Patch Changes

- Updated dependencies [8ff5d19]
- Updated dependencies [a02e354]
- Updated dependencies [a02e354]
- Updated dependencies [79a0aa6]
- Updated dependencies [2930518]
- Updated dependencies [8ff5d19]
- Updated dependencies [4a6e151]
- Updated dependencies [a02e354]
- Updated dependencies [c051152]
- Updated dependencies [8ff5d19]
- Updated dependencies [75c45e4]
- Updated dependencies [2930518]
- Updated dependencies [2930518]
- Updated dependencies [2930518]
- Updated dependencies [7fa8420]
- Updated dependencies [8ff5d19]
  - @cosmicdrift/kumiko-framework@0.370.0
  - @cosmicdrift/kumiko-bundled-features@0.370.0
  - @cosmicdrift/kumiko-types@0.370.0
  - @cosmicdrift/kumiko-renderer@0.370.0
  - @cosmicdrift/kumiko-headless@0.370.0
  - @cosmicdrift/kumiko-renderer-puppeteer-client@0.370.0
  - @cosmicdrift/kumiko-renderer-web@0.370.0

## 0.369.0

### Patch Changes

- Updated dependencies [57c0cff]
- Updated dependencies [57c0cff]
- Updated dependencies [57c0cff]
- Updated dependencies [57c0cff]
- Updated dependencies [57c0cff]
- Updated dependencies [a4cab24]
  - @cosmicdrift/kumiko-bundled-features@0.369.0
  - @cosmicdrift/kumiko-types@0.369.0
  - @cosmicdrift/kumiko-framework@0.369.0
  - @cosmicdrift/kumiko-renderer@0.369.0
  - @cosmicdrift/kumiko-renderer-puppeteer-client@0.369.0
  - @cosmicdrift/kumiko-headless@0.369.0
  - @cosmicdrift/kumiko-renderer-web@0.369.0

## 0.368.0

### Patch Changes

- Updated dependencies [133ef08]
- Updated dependencies [39b5de4]
- Updated dependencies [1a1b772]
- Updated dependencies [fbc0759]
- Updated dependencies [7949df2]
- Updated dependencies [39b5de4]
- Updated dependencies [39b5de4]
- Updated dependencies [be3c6eb]
- Updated dependencies [be3c6eb]
- Updated dependencies [39b5de4]
- Updated dependencies [39b5de4]
- Updated dependencies [478ee1f]
- Updated dependencies [1404b33]
  - @cosmicdrift/kumiko-framework@0.368.0
  - @cosmicdrift/kumiko-bundled-features@0.368.0
  - @cosmicdrift/kumiko-renderer-puppeteer-client@0.368.0
  - @cosmicdrift/kumiko-types@0.368.0
  - @cosmicdrift/kumiko-renderer@0.368.0
  - @cosmicdrift/kumiko-renderer-web@0.368.0
  - @cosmicdrift/kumiko-headless@0.368.0

## 0.367.0

### Patch Changes

- f6b1803: Template conditions with data-if and a percent variable type
  
  <!-- kumiko-changes
  feature: template-resolver
  type: improvement
  title: Template conditions with data-if and a percent variable type
  detail: A paragraph, heading or table row with data-if="name" renders only when the variable has a value (0 counts as a value); inside a repeat row the name refers to the row field, on the repeat row itself to the root variable. The sanitizer keeps the attribute, and template validation reports a condition on an undeclared variable. New variable type percent (templateVariable.percent()) takes percentage points and renders locale-aware, 12 as "12 %" in German and "12%" in English; the preview uses its example value. The document designer has no toolbar control for conditions yet; the attribute survives editing.
  -->
- Updated dependencies [f6b1803]
- Updated dependencies [10de2c0]
- Updated dependencies [a0db2ac]
- Updated dependencies [f6b1803]
- Updated dependencies [f6b1803]
- Updated dependencies [f6b1803]
- Updated dependencies [f6b1803]
- Updated dependencies [f6b1803]
- Updated dependencies [f6b1803]
- Updated dependencies [f6b1803]
- Updated dependencies [04bf143]
- Updated dependencies [5f2cc2f]
  - @cosmicdrift/kumiko-bundled-features@0.367.0
  - @cosmicdrift/kumiko-renderer@0.367.0
  - @cosmicdrift/kumiko-renderer-web@0.367.0
  - @cosmicdrift/kumiko-types@0.367.0
  - @cosmicdrift/kumiko-framework@0.367.0
  - @cosmicdrift/kumiko-renderer-puppeteer-client@0.367.0
  - @cosmicdrift/kumiko-headless@0.367.0

## 0.366.0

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
- Updated dependencies [09d5344]
- Updated dependencies [22b7f6e]
- Updated dependencies [22b7f6e]
- Updated dependencies [a919906]
- Updated dependencies [15d76a8]
- Updated dependencies [22b7f6e]
- Updated dependencies [22b7f6e]
- Updated dependencies [22b7f6e]
- Updated dependencies [22b7f6e]
- Updated dependencies [8a7d835]
- Updated dependencies [7053800]
- Updated dependencies [3d58dea]
- Updated dependencies [49b3f10]
- Updated dependencies [5df8e3a]
- Updated dependencies [22b7f6e]
- Updated dependencies [7053800]
  - @cosmicdrift/kumiko-bundled-features@0.366.0
  - @cosmicdrift/kumiko-framework@0.366.0
  - @cosmicdrift/kumiko-types@0.366.0
  - @cosmicdrift/kumiko-renderer@0.366.0
  - @cosmicdrift/kumiko-renderer-puppeteer-client@0.366.0
  - @cosmicdrift/kumiko-renderer-web@0.366.0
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
  - @cosmicdrift/kumiko-bundled-features@0.365.1
  - @cosmicdrift/kumiko-types@0.365.1
  - @cosmicdrift/kumiko-headless@0.365.1
  - @cosmicdrift/kumiko-renderer@0.365.1
  - @cosmicdrift/kumiko-renderer-puppeteer-client@0.365.1
  - @cosmicdrift/kumiko-renderer-web@0.365.1

## 0.365.0

### Patch Changes

- 45abe9d: The document designer names seeded mails, opens in the UI language and shows the built-in layout
  
  <!-- kumiko-changes
  feature: document-designer
  type: improvement
  title: Seeded mails show readable titles and the editor opens in the UI language
  detail: A mail template without a stored title is named by its notification label (<feature>:notify.<name>.label) in the overview and the editor header instead of its slug. The mail editor opens on the UI language, or its base language, when the template has it, and falls back to the previous choice otherwise. The layout select offers the built-in standard layout when no default layout is stored, and the preview text field shows a hint while empty.
  -->
  
  <!-- kumiko-changes
  feature: auth-email-password
  type: improvement
  title: Auth mails carry designer labels
  detail: The feature registers <feature>:feature.label and notify labels for password-reset, account-unlock, email-verification, signup-activation and invite, so the document designer lists them by name. German and Spanish ship in the locale packages.
  -->
  
  <!-- kumiko-changes
  feature: user-data-rights
  type: improvement
  title: GDPR mails carry designer labels
  detail: Feature and notify labels for export-ready, export-failed, deletion-requested and deletion-executed name the GDPR mails in the document designer.
  -->
  
  <!-- kumiko-changes
  feature: billing-foundation
  type: improvement
  title: Contract mails carry designer labels
  detail: Feature and notify labels for contract-confirmation, contract-termination-receipt and contract-termination-operator-notice name the contract mails in the document designer.
  -->
  
  <!-- kumiko-changes
  feature: waitlist
  type: improvement
  title: Waitlist mails carry designer labels
  detail: Feature and notify labels for confirmation and admin-notice name the waitlist mails in the document designer.
  -->
- 72a5c9c: Document editors report null to onEditorReady when they are destroyed
  
  <!-- kumiko-changes
  feature: template-resolver
  type: breaking
  title: onEditorReady receives null when the editor is destroyed
  detail: DocumentTiptapEditor and PlaceholderLineEditor call onEditorReady(null) on destroy, so a held handle no longer points at a destroyed editor. The callback type is (handle: DocumentEditorHandle | null) => void. The document designer drops the handle of an unmounted field, so placeholder insertion no longer targets a destroyed editor.
  migration: A custom onEditorReady callback must accept null and drop its stored handle when it receives it.
  -->
- 6070813: Layout editor no longer asks for the platform override counts after a tenant save
  
  <!-- kumiko-changes
  feature: document-designer
  type: fix
  title: Layout editor no longer asks for the platform override counts after a tenant save
  detail: Saving or resetting a layout as tenant admin refetched the tenant-overrides query, which only the platform admin may read, so every save logged a 403. The reload now refetches it only for the platform admin.
  -->
- 45abe9d: Structured mails render as a card with a brand row, a toned chip and top line, a steps block and a footer band
  
  <!-- kumiko-changes
  feature: renderer-mail-html
  type: improvement
  title: Structured mail layouts render as a card with a footer band
  detail: The structured frame now draws a rounded white card with a border on the outer background. The top line sits inside the card, the footer region goes into a grey band at the bottom of the card, and the platform line from the footer resolver sits below the card. The in-code layout uses 640 px width and #ecedea as outer background and shows the tenant logo at 28 px height beside the tenant name, or an initial tile in the accent colour when no logo is set. Mail headings carry inline sizes (h1 30 px bold) and small text renders at 13 px. Existing structured layouts change their look accordingly; mjml layouts are unchanged.
  -->
  
  <!-- kumiko-changes
  feature: renderer-mail-html
  type: improvement
  title: Mail meta headerChip, tone and footerNote
  detail: A mail template can set meta.headerChip (a chip right of the brand row), meta.tone (accent, info, success, warning, danger or neutral; colours the chip, the top line of the card and the steps block) and meta.footerNote (a line above the site and unsubscribe links in the card band). All three accept placeholders and are rendered escaped; an unknown tone falls back to the accent colour. The band links the tenant site from the branding siteUrl next to the unsubscribe link. createRendererMailHtmlFeature({ brandSuffix }) adds a word after the tenant name in the brand row.
  -->
  
  <!-- kumiko-changes
  feature: template-resolver
  type: improvement
  title: Steps block in mail and PDF templates
  detail: The document editor offers a steps block in the toolbar block menu. It stores a fixed list of stages (value=label, at most 8) and the variable that names the current stage. Mail and PDF render it as a row of bars and labels; stages up to the current one are coloured, the current label is bold. Invalid blocks are dropped by the sanitizer and render nothing. Layout regions do not offer the block.
  -->
  
  <!-- kumiko-changes
  feature: dev-server
  type: improvement
  title: composeRendererStack passes a mail brand suffix resolver
  detail: composeRendererStack({ mailBrandSuffix }) hands the resolver to createRendererMailHtmlFeature as brandSuffix.
  -->
  
  <!-- kumiko-changes
  feature: document-designer
  type: improvement
  title: Mail editor rail edits header chip, tone and footer note
  detail: The properties rail of the mail editor has a section "Kopf und Fuß" with the header chip and the footer note as placeholder lines and the tone as a select (accent, info, success, warning, danger, neutral). The values are saved in the mail meta and show in the preview right away. A tone stored as placeholder stays as its own option; the accent tone is stored as no tone. template-resolver/web exports MAIL_TONES and MailTone.
  -->
  
  <!-- kumiko-changes
  feature: renderer-puppeteer-client
  type: improvement
  title: PDF steps block uses the branding accent colour
  detail: The steps block in a PDF document is coloured with the accent colour from the tenant branding, like in mails, and falls back to #1f5468 when no branding colour is set.
  -->
- b6b75fa: Layout validation waits for a pause in typing, quick mail uploads get distinct keys, and a failed system publish still reloads the editor
  
  <!-- kumiko-changes
  feature: document-designer
  type: fix
  title: Debounced layout validation, collision-free resource keys and reload after a half-finished system publish
  detail: The layout editor sent a validate query (with an MJML compile) on every change; it now waits 400 ms after the last edit. A second upload with the same file name before the row refetch finished reused the first key; keys handed out earlier are now remembered. When a SystemAdmin saved a mail version but publishing it failed, the editor kept the old state with the error shown; it now reloads so the stored version is visible.
  -->
- Updated dependencies [eef5ff1]
- Updated dependencies [84d7f1a]
- Updated dependencies [84d7f1a]
- Updated dependencies [eef5ff1]
- Updated dependencies [cd16f29]
- Updated dependencies [84d7f1a]
- Updated dependencies [72a5c9c]
- Updated dependencies [72a5c9c]
- Updated dependencies [7aa3223]
- Updated dependencies [eef5ff1]
- Updated dependencies [84d7f1a]
- Updated dependencies [84d7f1a]
- Updated dependencies [efa6253]
- Updated dependencies [84d7f1a]
- Updated dependencies [7e1b974]
- Updated dependencies [e4ecaba]
- Updated dependencies [ec7d696]
- Updated dependencies [efa6253]
- Updated dependencies [84d7f1a]
- Updated dependencies [eef5ff1]
- Updated dependencies [efa6253]
- Updated dependencies [45abe9d]
- Updated dependencies [72a5c9c]
- Updated dependencies [72a5c9c]
- Updated dependencies [81169ec]
- Updated dependencies [84d7f1a]
- Updated dependencies [efa6253]
- Updated dependencies [fbc6938]
- Updated dependencies [5a1cdc1]
- Updated dependencies [efa6253]
- Updated dependencies [eef5ff1]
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
- Updated dependencies [84d7f1a]
- Updated dependencies [efa6253]
- Updated dependencies [45abe9d]
- Updated dependencies [45abe9d]
- Updated dependencies [5e5d83b]
- Updated dependencies [72a5c9c]
- Updated dependencies [72a5c9c]
- Updated dependencies [a546703]
- Updated dependencies [84d7f1a]
- Updated dependencies [72a5c9c]
- Updated dependencies [72a5c9c]
- Updated dependencies [efa6253]
- Updated dependencies [5c276e6]
- Updated dependencies [21c5cbc]
- Updated dependencies [82dc9a4]
- Updated dependencies [fbc6938]
- Updated dependencies [efa6253]
- Updated dependencies [72a5c9c]
- Updated dependencies [efa6253]
- Updated dependencies [b6b75fa]
- Updated dependencies [b6b75fa]
- Updated dependencies [b6b75fa]
- Updated dependencies [b6b75fa]
- Updated dependencies [72a5c9c]
- Updated dependencies [0f8bff5]
- Updated dependencies [84d7f1a]
- Updated dependencies [067aa7b]
- Updated dependencies [fbc6938]
- Updated dependencies [efa6253]
- Updated dependencies [efa6253]
- Updated dependencies [eef5ff1]
- Updated dependencies [84d7f1a]
- Updated dependencies [84d7f1a]
- Updated dependencies [cd16f29]
- Updated dependencies [72a5c9c]
- Updated dependencies [2a33c8d]
- Updated dependencies [eef5ff1]
- Updated dependencies [72a5c9c]
- Updated dependencies [efa6253]
- Updated dependencies [84d7f1a]
- Updated dependencies [82dc9a4]
- Updated dependencies [eef5ff1]
- Updated dependencies [82dc9a4]
- Updated dependencies [72a5c9c]
  - @cosmicdrift/kumiko-bundled-features@0.365.0
  - @cosmicdrift/kumiko-framework@0.365.0
  - @cosmicdrift/kumiko-types@0.365.0
  - @cosmicdrift/kumiko-renderer@0.365.0
  - @cosmicdrift/kumiko-renderer-puppeteer-client@0.365.0
  - @cosmicdrift/kumiko-renderer-web@0.365.0
  - @cosmicdrift/kumiko-headless@0.365.0

## 0.364.0

### Minor Changes

- 68078ee: Editors and overview show an open draft beside the active version
  
  The editor header shows the served version (Active vN) next to the open draft (Draft vM), fed by the active field of find-by-id and layout-source; the template overview shows the draftVersion badge under the status of an active row.
  
  <!-- kumiko-changes
  feature: document-designer
  type: improvement
  title: Editors and overview show an open draft beside the active version
  -->
- c181b3f: Document designer editors follow the approved board
  
  Mail-layout templates accept appearance meta (width, font, outer background, accent line, button style) that the mail renderer applies, and the layout-source query returns it. The layout editor uses the shared editor shell with one paper and one shared toolbar (`DocumentContentEditor` gains `toolbarHost`). Mail and PDF editors share frame, info bar, rails and footer.
  
  The unused `sender` key of mail template meta is gone from the editor; stored rows that still carry it are read without it, so they stay editable.
  
  Invalid template meta now reports per-field messages (`templateResolver.errors.template.meta.<field>.required|invalid`) instead of the parser text; the editors show them at the field. The `tenant-overrides` query additionally returns one row per customising tenant (name, status, version, changed at/by) and, with `diffTenantId`, the diff to the system version. A language without a version shows an empty state in the mail editor instead of a disabled editor.
  
  The `compileDocumentBody` option `resourceImageMaxWidthPx` caps resource images in mails (180 px). The `send-test` command takes `prefixSubject` (default true) to skip the `[TEST]` subject prefix, the template preview returns `mailLayout` (slug, scope, version of the layout used), and `RenderedMail` carries the layout ref.
  
  <!-- kumiko-changes
  feature: document-designer
  type: improvement
  title: Document designer editors follow the approved board
  -->

### Patch Changes

- 8e81d73: PDF editor saves only the margins that are set; preview and error handling fixes
  
  <!-- kumiko-changes
  feature: document-designer
  type: fix
  title: PDF editor keeps unset margins unset, frees old PDF previews, and shows reset and diff errors
  detail: Setting one margin no longer stores the other three as 15 mm, so the layout's header and footer margins still apply to them. The PDF preview no longer re-renders pages or stacks text layers on re-render and destroys the previous document. A failed reset to the system version shows an error banner in the PDF and mail editors, and a failing diff query shows an error state with retry instead of loading forever. The canvas reserves the footer margin like the renderer. Page formats, orientations and default margins now come from template-resolver (new exports PDF_ORIENTATIONS, PDF_DEFAULT_MARGIN_MM, PDF_HEADER_MARGIN_MM, PDF_FOOTER_MARGIN_MM, PdfOrientation).
  -->
- 15039ce: The layout editor counts the users of a layout on the server instead of from a page of 200 templates
  
  <!-- kumiko-changes
  feature: template-resolver
  type: fix
  title: template-resolver:query:overview accepts layoutSlug to list only the mails and PDFs using that layout
  detail: The optional layoutSlug payload field keeps only documents whose layout slug matches; total counts the filtered rows. Without it the response is unchanged.
  -->
  
  <!-- kumiko-changes
  feature: document-designer
  type: fix
  title: Layout editor shows the real number of mails or PDFs using a layout
  detail: The editor asks the overview for the users of one layout (kind and layoutSlug filter) and takes the count from total, so a tenant with more than 200 templates no longer sees a too low usage number.
  -->
- 55f003d: Test isolation for the search payload warn spy and the mail editor placeholder rail
  
  <!-- kumiko-changes
  feature: framework
  type: fix
  title: Unit tests no longer leak a console.warn spy into later files
  detail: The search payload precedence tests spy on console.warn per test and restore it, so later files in the same --no-isolate worker start with the real console.warn. The mail editor missing-language test waits for the placeholder rail instead of reading it before the validate query settled.
  -->
- Updated dependencies [15039ce]
- Updated dependencies [8e81d73]
- Updated dependencies [a0dcd31]
- Updated dependencies [fd5009a]
- Updated dependencies [8e81d73]
- Updated dependencies [e9b032f]
- Updated dependencies [15039ce]
- Updated dependencies [cfbffba]
- Updated dependencies [15039ce]
- Updated dependencies [8e81d73]
- Updated dependencies [6b1567e]
- Updated dependencies [2b255c2]
- Updated dependencies [15039ce]
- Updated dependencies [8e81d73]
- Updated dependencies [92a9c52]
- Updated dependencies [fd5009a]
- Updated dependencies [8be3807]
- Updated dependencies [15039ce]
- Updated dependencies [8e81d73]
- Updated dependencies [c181b3f]
- Updated dependencies [8e81d73]
- Updated dependencies [fd5009a]
- Updated dependencies [8e81d73]
- Updated dependencies [8e81d73]
- Updated dependencies [8e81d73]
- Updated dependencies [15039ce]
- Updated dependencies [fd5009a]
- Updated dependencies [fd5009a]
- Updated dependencies [8e81d73]
- Updated dependencies [fd5009a]
- Updated dependencies [15039ce]
- Updated dependencies [8e81d73]
- Updated dependencies [8e81d73]
- Updated dependencies [8e81d73]
- Updated dependencies [b13c0d4]
- Updated dependencies [fd5009a]
- Updated dependencies [dfb2523]
- Updated dependencies [8fb6aa6]
- Updated dependencies [7482ee2]
- Updated dependencies [8e81d73]
- Updated dependencies [8e81d73]
- Updated dependencies [fd5009a]
- Updated dependencies [5a39305]
- Updated dependencies [8e81d73]
- Updated dependencies [8e81d73]
- Updated dependencies [fd5009a]
- Updated dependencies [7482ee2]
- Updated dependencies [f1b4367]
- Updated dependencies [fd5009a]
- Updated dependencies [15039ce]
- Updated dependencies [15039ce]
- Updated dependencies [15039ce]
- Updated dependencies [15039ce]
- Updated dependencies [e9b032f]
- Updated dependencies [15039ce]
- Updated dependencies [8be3807]
- Updated dependencies [22f40e1]
- Updated dependencies [5a2bea5]
- Updated dependencies [7482ee2]
- Updated dependencies [7482ee2]
- Updated dependencies [7482ee2]
- Updated dependencies [7482ee2]
- Updated dependencies [7482ee2]
- Updated dependencies [7482ee2]
- Updated dependencies [7482ee2]
- Updated dependencies [7482ee2]
- Updated dependencies [7482ee2]
- Updated dependencies [7482ee2]
- Updated dependencies [7482ee2]
- Updated dependencies [7482ee2]
- Updated dependencies [8e81d73]
- Updated dependencies [baf641a]
- Updated dependencies [8e81d73]
- Updated dependencies [92a9c52]
- Updated dependencies [15039ce]
- Updated dependencies [fd5009a]
- Updated dependencies [8e81d73]
- Updated dependencies [8be3807]
- Updated dependencies [8e81d73]
- Updated dependencies [15039ce]
- Updated dependencies [68078ee]
- Updated dependencies [15039ce]
- Updated dependencies [15039ce]
- Updated dependencies [b5a6395]
- Updated dependencies [fd5009a]
- Updated dependencies [55f003d]
- Updated dependencies [8e81d73]
- Updated dependencies [fd5009a]
- Updated dependencies [8e81d73]
- Updated dependencies [8e81d73]
  - @cosmicdrift/kumiko-bundled-features@0.364.0
  - @cosmicdrift/kumiko-framework@0.364.0
  - @cosmicdrift/kumiko-types@0.364.0
  - @cosmicdrift/kumiko-renderer-puppeteer-client@0.364.0
  - @cosmicdrift/kumiko-renderer@0.364.0
  - @cosmicdrift/kumiko-renderer-web@0.364.0
  - @cosmicdrift/kumiko-headless@0.364.0

## 0.363.0

### Minor Changes

- f16183c: Mail editor screen with live preview and test mail

  <!-- kumiko-changes
  feature: document-designer
  type: improvement
  title: Mail templates open in a mail editor with preview and test mail
  detail: The "Edit" row action of a mail template opens the new mail-editor screen: subject, preview text and content with placeholders from the notification, logo and file attachments, PDF-template attachments, layout and category, sandboxed preview (HTML or text, desktop or 375 px), test mail to the signed-in user and the audit-based version list. PreviewRecordPickerProvider is an optional slot for a "pick a record" action in the preview.
  -->

- 3c6b3da: Template overview and layout editor

  <!-- kumiko-changes
  feature: template-resolver
  type: improvement
  title: Overview and layout-source queries for the template designer
  detail: template-resolver:query:overview lists the mail, PDF and layout templates of the caller's tenant grouped by slug and kind (effective origin, locales, status, versions, layout slug, last change and the notifications that use it) and template-resolver:query:layout-source returns the header, signature and footer regions of a mail or PDF layout plus the locale a save has to use; a SystemAdmin also receives the MJML source of the system layout. The usage lookup is the exported collectTemplateUsage.
  -->

  <!-- kumiko-changes
  feature: managed-pages
  type: improvement
  title: Branding screen edits the logo file and readBranding returns logoFile
  detail: The branding settings screen has a logo upload for managed-pages:config:branding-logo-file, and readBranding and the branding query include logoFile next to logoUrl. The template resource errors template_resource_too_large and template_resource_unsupported_image have German and Spanish texts.
  -->

  <!-- kumiko-changes
  feature: admin-shell
  type: improvement
  title: includeDocumentDesigner lists the template navs in the admin workspaces
  detail: With includeDocumentDesigner, the tenant workspace shows document-designer:nav:templates and the platform workspace document-designer:nav:platform-templates. The option requires the document-designer feature and defaults to false.
  -->

  <!-- kumiko-changes
  feature: document-designer
  type: improvement
  title: Template overview, layout editor and an options object for documentDesignerClient
  detail: The package gains the server feature createDocumentDesignerFeature with the templates and platform-templates overviews and the layout-editor screen. documentDesignerClient now takes an options object instead of a screen id, and appLocales sets the languages column of the overview. The feature declares the pdf-template-editor screen (PDF_TEMPLATE_EDITOR_SCREEN_ID) and PDF rows open the PDF editor.
  -->

- 0a79504: Add the PDF template editor screen (`@cosmicdrift/kumiko-document-designer/web`): placeholder panel, page canvas with layout header and footer, page settings, validation footer and a pdf.js preview. The template-resolver document editor gains an `align` block, labelled placeholder chips, a repeat-table bar and an `onEditorReady` handle; `template-resolver/web` exports the qualified names; `renderer-puppeteer-client` exports `./qualified-names`; renderer-web's stylesheet scans the new package.

  <!-- kumiko-changes
  feature: document-designer
  type: improvement
  title: New package with the PDF template editor screen
  detail: "@cosmicdrift/kumiko-document-designer/web" exports documentDesignerClient(screenId), PdfTemplateEditorScreen, PdfTemplateEditor and documentDesignerTranslations. The screen takes the template from the URL (?slug=...&locale=...), edits the system template for a SystemAdmin and a tenant customisation for everyone else, and previews the printed PDF with pdf.js. template-resolver/web additionally exports DocumentEditorHandle, TemplateResolverQueries, TemplateResolverHandlers and TemplateResolverErrors.
  -->

  <!-- kumiko-changes
  feature: renderer-web
  type: improvement
  title: uploadFileRef uploads a file to the stack and returns its FileRef id
  detail: uploadFileRef(file, target?) posts to /api/files with the CSRF header and returns the new FileRef id; it throws FileUploadFailedError carrying the server message when the endpoint sent one. FileUploadInput uses it with unchanged behaviour.
  -->

### Patch Changes

- Updated dependencies [9120f65]
- Updated dependencies [ef689d8]
- Updated dependencies [9120f65]
- Updated dependencies [045f886]
- Updated dependencies [a12e094]
- Updated dependencies [9120f65]
- Updated dependencies [b9a146d]
- Updated dependencies [9120f65]
- Updated dependencies [58452ae]
- Updated dependencies [ef689d8]
- Updated dependencies [a12e094]
- Updated dependencies [3c6b3da]
- Updated dependencies [09a4aa2]
- Updated dependencies [b022cca]
- Updated dependencies [fcd6eb4]
- Updated dependencies [2972bc2]
- Updated dependencies [2972bc2]
- Updated dependencies [2972bc2]
- Updated dependencies [ef689d8]
- Updated dependencies [4a748c3]
- Updated dependencies [0a79504]
- Updated dependencies [0a79504]
- Updated dependencies [2972bc2]
- Updated dependencies [f7da271]
- Updated dependencies [9120f65]
- Updated dependencies [7ed530a]
- Updated dependencies [d35e9a0]
- Updated dependencies [549a6f6]
- Updated dependencies [f3fe91e]
- Updated dependencies [3c6b3da]
- Updated dependencies [2972bc2]
- Updated dependencies [3c6b3da]
- Updated dependencies [46b83b8]
- Updated dependencies [cbed66e]
- Updated dependencies [366d89f]
- Updated dependencies [a12e094]
- Updated dependencies [9120f65]
- Updated dependencies [9120f65]
  - @cosmicdrift/kumiko-bundled-features@0.363.0
  - @cosmicdrift/kumiko-framework@0.363.0
  - @cosmicdrift/kumiko-types@0.363.0
  - @cosmicdrift/kumiko-renderer-web@0.363.0
  - @cosmicdrift/kumiko-renderer-puppeteer-client@0.363.0
  - @cosmicdrift/kumiko-renderer@0.363.0
  - @cosmicdrift/kumiko-headless@0.363.0
