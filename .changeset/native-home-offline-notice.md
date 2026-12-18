---
"@cosmicdrift/kumiko-renderer": patch
---

The native start page and other dashboards now say so when the network is gone: with answers of an earlier load still on screen they show one quiet line on top, "No connection, as of 8:12", with "Try again" that reloads every affected query, and the figures stay readable. Before, the tiles kept their last numbers with no hint, and a failed tile could turn into an error line. Pulling a dashboard or the start page down reloads all its queries, and so does coming back to the app from the background, so the line shows up when the app is opened without network. The menu counters and list totals keep their last number meanwhile, and the status card shows the time of the latest answer even when the figures stayed the same. Without an earlier answer the error stays as it was.

<!-- kumiko-changes
feature: renderer
type: improvement
title: The native start page shows when it is offline
detail: A dashboard of the native app (the start page included) collects the queries that fail with a network error while their last answer is on screen and draws one line above its panels, `kumiko.native.stale.offlineAsOf` with the time of the oldest affected answer, plus "Try again" for all of them. The panels keep their last figures and draw no error of their own for the network failure. Pulling the page down (system refresh control) and the return of the app from the background reload every query of the screen, the menu counters and list totals of the start page included, which keep their last number without network. `useRegisterRefetch` lets a custom panel join that reload. Queries without an earlier answer and other errors behave as before.
migration: None.
-->
