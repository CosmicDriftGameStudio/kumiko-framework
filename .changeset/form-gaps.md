---
"@cosmicdrift/kumiko-types": patch
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-renderer": minor
"@cosmicdrift/kumiko-locale-de": patch
"@cosmicdrift/kumiko-locale-es": patch
"@cosmicdrift/kumiko-locale-fr": patch
"@cosmicdrift/kumiko-locale-it": patch
---

Forms close four gaps found building an import screen: a `load` form always shows the stored record, a number field starts empty, `slots.beforeForm` renders, and an actionForm reads a text file and offers result downloads.

An actionForm with `load` loads again when it opens while another view still holds an older answer, so reopening shows the current record; after a submit it keeps what the user entered unless it declares `resetOnSuccess`. A number field without a declared `default` starts empty even when required, in every form kind (entity forms, actionForm, configEdit, secretMint); the required check runs on submit, and an explicit `default` stays. `slots.beforeForm` renders above the form fields on web and native. A text field can declare `fileInput: { accept }`: the user chooses or drops a file, the client reads it as UTF-8 (a byte order mark is dropped), shows file name and line count, and refuses a file that is not UTF-8 with a message instead of garbled text; pasting still works. A write result may carry `downloads: [{ label, fileName, mimeType, content }]`; the success box shows one save button per entry, validated at the boundary, in the browser only; drag and drop onto the file field is web only too, native offers the file picker only.

<!-- kumiko-changes
feature: renderer
type: breaking
title: Required number fields without a default start empty instead of 0
detail: A number field without a declared `default` starts empty in every form kind (entity forms, actionForm, configEdit, secretMint), also when it is required. The required check runs on submit.
migration: A field that relied on starting at 0 must declare `default: 0`. Tests and e2e specs that expect 0 in an untouched field, or submit without filling it, must fill the field or expect it empty. In a wizard with `saveAndCloseOnCreate`, saving early now leads to the step of an empty required number field instead of storing 0.
affects: createNumberField, actionForm, configEdit, secretMint
-->

<!-- kumiko-changes
feature: renderer
type: improvement
title: Forms reload fresh, read a text file and offer result downloads
detail: A load form shows the stored record on reopen. `slots.beforeForm` renders above the form. A text field with `fileInput: { accept }` is filled from a chosen or dropped UTF-8 file (name and line count shown, other encodings refused), and an actionForm result with `downloads` shows one save button per file. Adds the kumiko.field.file-input.* texts to all locale packages.
migration: A `slots.beforeForm` that was declared before had no effect and now renders. Result downloads and drag and drop work on web only for now.
-->
