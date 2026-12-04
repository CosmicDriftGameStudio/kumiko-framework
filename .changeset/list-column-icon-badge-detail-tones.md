---
"@cosmicdrift/kumiko-types": patch
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-renderer": patch
---

A list column can draw an icon left of its value with `iconField` (a row field holding a `NavIconKey`) and `iconToneField` (a row field holding a `ListBadgeTone`); it combines with `hint` and works in list tables, phone cards and dashboard lists.

A `display: "badge"` column can show a muted second line under the pill with `badgeDetailField`; boot rejects the option without `display: "badge"`, and `iconToneField` without `iconField`.

`ListBadgeTone` gains `info` (blue) and `violet`, backed by the status theme tokens `--color-status-active` and the new `--color-status-violet`, light and dark.

A column with `format: "image"` draws an http(s) URL value as a thumbnail; other schemes are not rendered as an image.

A select facet takes `display: "chips"` (an "All" chip plus one chip per option) or `"segment"` (a segment toggle at the right of the toolbar). Options take a `tone`; `optionTonesField` names a field of the enclosing detail record holding `{ [optionValue]: ListBadgeTone }` that wins over the static tone, so a relatedList can colour a chip by data. Boot rejects `optionTonesField` on a projectionList.

A projectionList takes `footnote` (an i18n key, `{total}` is the hit count) shown under the table; `DataTable` takes the translated text as `footnote`.

A toolbar action `{ kind: "download", query }` and a bulk action `{ kind: "download", query }` run a query returning `{ fileName, url }` and start the browser download (hidden on native). The bulk query receives the selected `ids`; boot requires its schema to bound `ids` to `MAX_BULK_SELECTION`.

`ListColumnHint.detailPlacement: "inline"` puts the muted detail on the sentence line behind the value; the phone card keeps it below.

<!-- kumiko-changes
feature: renderer
type: improvement
title: List columns with icon, badge detail line, info and violet tones, image URLs
detail: ListColumnSpec gains iconField and iconToneField (icon left of the value, also next to a hint) and badgeDetailField (muted line under a badge). ListBadgeTone gains info and violet. An image column draws an http(s) URL value as a thumbnail. Boot rejects badgeDetailField without display badge and iconToneField without iconField. Select facets gain display chips or segment, option tones (static or from the detail record via optionTonesField), projectionList gains footnote, toolbar and bulk actions gain kind download, hints gain detailPlacement inline.
-->
