---
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-bundled-features": patch
"@cosmicdrift/kumiko-renderer": patch
---

The branding settings screen can upload a logo, and only logo uploads can be served as the logo.

<!-- kumiko-changes
feature: branding
type: fix
title: Logo upload from the branding settings screen works; the public logo route serves only logo uploads
detail: POST /files now accepts a configEdit screen QN in `actionForm` (with `fieldName` naming a file field of that screen). The caller needs the screen access and write access to the config key behind the field; the file is stored with the screen QN as entityType and the config key as entityId. The branding settings screen sends this, so uploading a logo there no longer fails with 400. Setting `branding:config:logo-file` now requires a file of the same tenant that came in through the logo write route or this screen upload, and GET /branding/logo (including If-None-Match revalidation) answers 404 for any other file. Logos stored before this change stay served. Apps that set the key to a plain upload must upload through the settings screen field (`actionForm: "branding:screen:branding-settings"`, `fieldName: "logoFile"`) or the logo write route instead.
migration: upload the logo with actionForm "branding:screen:branding-settings" and fieldName "logoFile" before setting branding:config:logo-file
-->
