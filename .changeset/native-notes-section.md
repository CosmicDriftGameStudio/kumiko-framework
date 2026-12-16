---
"@cosmicdrift/kumiko-bundled-features": patch
---

The notes history now has a read-only native section: `NativeNotesSection` from `@cosmicdrift/kumiko-bundled-features/notes-history/native` lists the notes of a record on the phone, newest first, with author, date and time and the full text, and has an empty state and a failed load with "Try again". Mount it as `extensionSections={{ [NOTES_SECTION_EXTENSION_NAME]: NativeNotesSection }}`.

<!-- kumiko-changes
feature: notes-history
type: improvement
title: Read-only native notes section
detail: New entry point `@cosmicdrift/kumiko-bundled-features/notes-history/native` exports `NativeNotesSection` (props `entityName`, `entityId`, like the web section), `NOTES_SECTION_EXTENSION_NAME` and `defaultTranslations`. It shows the 200 newest notes with author and date and time in the user's locale; it only reads.
migration: None. Pass `NativeNotesSection` under `NOTES_SECTION_EXTENSION_NAME` in `extensionSections` and add the exported `defaultTranslations` as a fallback bundle.
-->
