---
"@cosmicdrift/kumiko-renderer": patch
"@cosmicdrift/kumiko-locale-de": patch
"@cosmicdrift/kumiko-locale-es": patch
"@cosmicdrift/kumiko-locale-fr": patch
"@cosmicdrift/kumiko-locale-it": patch
---

The native app covers the remaining list and detail elements and follows the system look on iPhone and iPad; photos of a detail page get a gallery on the web.

<!-- kumiko-changes
feature: renderer
type: improvement
title: Native lists, detail pages and files cover what the schema declares, in the look of the system
detail: Lists - row, section, toolbar and bulk actions with typeToConfirm ask for the word; date and number ranges and server-searched facets open a filter sheet, on the iPad as a popover at the filter button; rowMuted, rowStruck, rowFill and cellEditor are drawn; holding a row on iOS shows a preview card; select mode offers one delete; a list keeps its large title when a page above it closes. Detail pages - sections of kind chart and stepList are drawn; a group title inside a card lines up with its rows; a column or field may carry native { format "file" } or { format "image" } next to its React component; photos open in the system preview with a close button and can be swiped; on Android files open in the app for their kind instead of the share sheet, audio files have a timeline to tap and drag. The preview card, the photo preview and the popover need the packages and patches of samples/native-shell. The timeline appears when the player of createAudioPlayer offers the new optional seekTo.
-->

<!-- kumiko-changes
feature: renderer
type: improvement
title: Photos on web detail pages stand in their own shape and open large
detail: A file field that holds pictures shows them side by side with rounded corners instead of file rows with a framed preview. A click opens the large view with arrows, a counter and a download button.
-->

<!-- kumiko-changes
feature: renderer
type: fix
title: Grouped lists show their rows after a filter or sort change
detail: After a filter, search or sort change the groups of a list kept their headings and counts but stayed empty until a heading left the screen and came back, or until "Load more" was pressed. The headings on screen now reload their rows. Affects web and native lists with table.grouping.
-->
