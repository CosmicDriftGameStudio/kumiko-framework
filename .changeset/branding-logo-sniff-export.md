---
"@cosmicdrift/kumiko-bundled-features": patch
---

The branding feature exports `sniffLogoMimeType`, `isLogoMimeType` and `LogoMimeType`.

<!-- kumiko-changes
feature: branding
type: improvement
title: Branding exports the logo MIME sniffer
detail: `sniffLogoMimeType`, `isLogoMimeType` and the `LogoMimeType` type are exported from the branding entry point, so consumers no longer keep a copy of the byte-signature check.
-->
