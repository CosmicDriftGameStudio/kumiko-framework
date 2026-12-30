---
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-dev-server": patch
"@cosmicdrift/kumiko-server-runtime": patch
"@cosmicdrift/kumiko-testing": patch
---

A dev start prints far fewer lines: unreachable nav entries share one line, and debug messages appear only when asked for.

<!-- kumiko-changes
feature: framework
type: improvement
title: A dev start prints a short, English log
detail: Nav entries that no workspace shows are listed in one line instead of one warning each; the returned boot warnings stay the same. Without a configured logger, debug messages reach the console only with LOG_LEVEL=debug or trace. runDevApp uses the fixed instance id "dev" unless KUMIKO_INSTANCE_ID is set, so restarts no longer leave orphaned cursors behind. The remaining German messages of the dev server and the bundle build, and the comments in scaffolded features, are English. kumiko-dev passes Bun flags such as --preload and --env-file on to the server process, and after an edit that breaks the server it waits for the next save instead of exiting.
-->
