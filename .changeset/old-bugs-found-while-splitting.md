---
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-bundled-features": patch
"@cosmicdrift/kumiko-renderer": patch
"@cosmicdrift/kumiko-feature-ast": patch
"@cosmicdrift/kumiko-locale-de": patch
"@cosmicdrift/kumiko-locale-es": patch
"@cosmicdrift/kumiko-locale-fr": patch
"@cosmicdrift/kumiko-locale-it": patch
---

Bugs that were already in the code and came up while the long files were split.

<!-- kumiko-changes
feature: auth-email-password
type: fix
title: The sign-in form stays usable when the server cannot be reached
detail: A failed connection left the form locked without a message until the page was reloaded. It now shows "Login failed." and can be sent again; the code form behaves the same.
-->

<!-- kumiko-changes
feature: tenant-lifecycle
type: fix
title: One tenant that cannot start its destruction no longer stops the sweep for all others
-->

<!-- kumiko-changes
feature: template-resolver
type: fix
title: Seeding a text block again applies a changed content format
detail: The new content was stored but kept the old format, so HTML was rendered as Markdown. Without a given format the row keeps its own.
-->

<!-- kumiko-changes
feature: inbound-mail-foundation
type: fix
title: A mail watcher restarts even if recording its error fails
detail: The failed write was an unhandled rejection and the watcher stayed down. It is logged now and the restart goes ahead.
-->

<!-- kumiko-changes
feature: framework
type: fix
title: Reference data with JSON values no longer writes an update event on every start
-->

<!-- kumiko-changes
feature: framework
type: fix
title: A stream handler that fails while the client disconnects no longer raises an unhandled rejection
-->

<!-- kumiko-changes
feature: renderer
type: fix
title: A native chart with a preselected range and no points shows the empty text instead of crashing
-->

<!-- kumiko-changes
feature: renderer
type: fix
title: Loading and error lines of dynamic navigation sections follow the user's language
detail: They were fixed German texts. The new key is kumiko.nav.provider-error; the bundled locales carry it.
-->

<!-- kumiko-changes
feature: renderer
type: fix
title: A download action in the record header honours display
-->

<!-- kumiko-changes
feature: feature-ast
type: fix
title: Quoted keys such as "access" survive reading and rewriting a feature
detail: A quoted key was read as missing and dropped on the rewrite, an access rule included.
-->

<!-- kumiko-changes
feature: feature-ast
type: fix
title: Removing a pattern keeps other code on the same line
-->
