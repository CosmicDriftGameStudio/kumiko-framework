---
"@cosmicdrift/kumiko-types": patch
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-renderer": patch
"@cosmicdrift/kumiko-locale-de": patch
"@cosmicdrift/kumiko-locale-es": patch
"@cosmicdrift/kumiko-locale-fr": patch
"@cosmicdrift/kumiko-locale-it": patch
---

Forms close four gaps found building an import screen: a `load` form always shows the stored record, a number field starts empty, `slots.beforeForm` renders, and an actionForm reads a text file and offers result downloads.

An actionForm with `load` reloads after a successful submit and, when it opens while another view still holds an older answer, loads again before it shows values, so reopening shows the current record. A number field without a declared `default` starts empty even when required, in every form kind (entity forms, actionForm, configEdit, secretMint); the required check runs on submit, and an explicit `default` stays. `slots.beforeForm` renders above the form fields on web and native. A text field can declare `fileInput: { accept }`: the user chooses or drops a file, the client reads it as UTF-8 (a byte order mark is dropped), shows file name and line count, and refuses a file that is not UTF-8 with a message instead of garbled text; pasting still works. A write result may carry `downloads: [{ label, fileName, mimeType, content }]`; the success box shows one save button per entry, validated at the boundary, in the browser only; drag and drop onto the file field is web only too, native offers the file picker only.

<!-- kumiko-changes
feature: renderer
type: improvement
title: Forms reload fresh, number fields start empty, file input and result downloads
detail: A load form shows the stored record on reopen and after a submit. A required number field without a default starts empty instead of 0. `slots.beforeForm` renders above the form. A text field with `fileInput: { accept }` is filled from a chosen or dropped UTF-8 file (name and line count shown, other encodings refused), and an actionForm result with `downloads` shows one save button per file. Adds the kumiko.field.file-input.* texts to all locale packages.
migration: A required number field without a `default` now starts empty in all apps, configEdit and secretMint included, and sends no value while untouched: tests that expect 0 there break, and a field that relied on 0 must declare `default: 0`. Result downloads and drag and drop work on web only for now.
-->
