---
"@cosmicdrift/kumiko-bundled-features": patch
---

Branding serves a public logo route and ships write routes for the logo.

<!-- kumiko-changes
feature: branding
type: improvement
title: branding: public logo route, logo write routes behind BRANDING_LOGO_WRITE_SECRET, BrandingLogoTile, brandingAuthShell
detail: `GET /branding/logo` serves the tenant's png, jpeg or webp logo (at most 1 MB, no SVG) to anonymous visitors, with the tenant taken from the host. `createBrandingLogoRoutes({ tenantId })`, passed in `extraRoutes`, adds `PUT` and `DELETE /branding/logo-write` guarded by a bearer secret from `BRANDING_LOGO_WRITE_SECRET` (at least 32 characters; without it the routes do not exist) and replaces or clears the logo; the replaced file stays stored until the tenant is destroyed. The client exports `BrandingLogoTile` for the sidebar brand slot and `brandingAuthShell` for `emailPasswordClient({ authShell })`. Nothing to do for apps that do not use them.
-->
