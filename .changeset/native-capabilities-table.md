---
"@cosmicdrift/kumiko-renderer": patch
---

A typed table lists what the native iPhone, iPad and Android app can and cannot do, by what you write in the schema.

<!-- kumiko-changes
feature: renderer
type: improvement
title: Native capability table for screens, fields, list options and device services
detail: packages/renderer/src/native/capabilities.ts holds one row per screen type, field type, list option, form part, action and device service with the support on web, iOS and Android and the exact gap names the native app reports. A test keeps it complete: a new screen or field type, or a new reported gap, fails until it has a row.
-->
