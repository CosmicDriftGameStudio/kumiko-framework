---
"@cosmicdrift/kumiko-renderer": patch
"@cosmicdrift/kumiko-locale-de": patch
"@cosmicdrift/kumiko-locale-es": patch
"@cosmicdrift/kumiko-locale-fr": patch
"@cosmicdrift/kumiko-locale-it": patch
---

The native shell signs in, follows the app theme and the device language, and updates lists through a live channel that works without EventSource. Forms and the first display primitives render natively.

<!-- kumiko-changes
feature: renderer
type: improvement
title: Native shell (preview): sign-in, app theme, device language, live updates, toast
detail: KumikoNativeRoot takes a server URL and renders sign-in and the app from the schema; the session lives in memory and signing out revokes it on the server. The shell reads the same AppTheme as the web (colors with light and dark values, radius, fonts, defaultColorScheme) and follows the system appearance, including the navigation bar. The language is the device language reduced to the languages the app passes translations for, with English as fallback, and is sent as X-Locale. The reconnect, stall and session-end logic of the live channel moved into a neutral core (createLiveEventChannel); the web binds it to EventSource as before, the native binding reads the same stream through XMLHttpRequest. Outcomes of actions and failed row actions show as a toast. Eighteen of the 45 CorePrimitives are bound now: Form, Section, Field, Grid, GridCell, Card, Input (text, email, password, textarea, number, boolean), Banner, StatusBadge, EmptyState, KeyValueList, Progress, Link and Metric joined Button, DataTable, Text and Heading. `KumikoNativeRoot` takes an optional `appName` that the sign-in page shows above its title. Input kinds that need a system picker (select, combobox, date, time, money, file) and all icons still render a placeholder. The texts are new keys under kumiko.native.* in the default bundle and in the de, es, fr and it packages. The native subpath is still workspace-only; a second factor is reported but not yet handled.
-->
