# legal-pages

Opt-in wrapper around [`template-resolver`](../template-resolver/) text-blocks for
DACH compliance. Ships four fixed public HTML routes
(`/legal/impressum`, `/legal/datenschutz`, `/legal/imprint`,
`/legal/privacy`) with Markdown→HTML rendering and a boot check that
hard-fails in production when the DE required blocks aren't seeded.

**Opt-in.** Internal tools, US apps without an imprint requirement,
or hobby projects without public access simply don't activate the
feature.

---

## Setup

```typescript
import { createLegalPagesFeature } from "@cosmicdrift/kumiko-bundled-features/legal-pages";
import {
  createTemplateResolverApi,
  createTemplateResolverFeature,
} from "@cosmicdrift/kumiko-bundled-features/template-resolver";
import { SYSTEM_TENANT_ID } from "@cosmicdrift/kumiko-framework/engine";

runProdApp({
  envSchema, // composeEnvSchema({ core: frameworkCoreEnvSchema, features })
  features: [
    createTemplateResolverFeature(), // legal-pages requires template-resolver
    createLegalPagesFeature(),
    /* ... */
  ],
  // Two wirings are required:
  //   1. anonymousAccess for /legal/* routes (run without a JWT)
  //   2. extraContext.templateResolver for the boot check (cross-feature
  //      decoupling — legal-pages imports no code from template-resolver,
  //      only uses the API via ctx)
  anonymousAccess: { defaultTenantId: SYSTEM_TENANT_ID },
  extraContext: ({ db, registry }) => ({
    templateResolver: createTemplateResolverApi(db, registry),
  }),
});
```

---

### Production table setup

legal-pages doesn't have its own table — it stores its blocks as
`kind: "text-block"` rows in template-resolver's `read_template_resources`.
Table setup therefore goes through template-resolver:

```bash
bun kumiko schema generate <name>   # template-resource entity is detected
bun kumiko schema apply
```

See [template-resolver/README.md](../template-resolver/README.md).

## Routes

**Default** (DACH: DE required, EN optional):

| Path                     | Slug + locale    | Title fallback (when block empty) |
| ------------------------ | ---------------- | --------------------------------- |
| `GET /legal/impressum`   | `imprint` / `de` | "Impressum"                       |
| `GET /legal/datenschutz` | `privacy` / `de` | "Datenschutzerklärung"            |
| `GET /legal/imprint`     | `imprint` / `en` | "Imprint"                         |
| `GET /legal/privacy`     | `privacy` / `en` | "Privacy Policy"                  |

Response:

- `200 text/html` — block exists + has content. Cache header `public, max-age=300`.
- `404 text/plain` — block missing. Hint: "Tenant admin must set this text block".
- `503 text/plain` — `app.fetch` to `/api/query` failed (anonymousAccess missing?).

Layout: a minimal HTML5 skeleton with inline CSS. Apps that want their own
header, footer and theme pass `createLegalPagesFeature({ wrapLayout })`, a
`PublicPageWrapLayout` (`@cosmicdrift/kumiko-bundled-features/page-render`):
`({ title, bodyHtml, lang, slug?, alternates? }) => string`. The framework
keeps setting the security headers; the layout only returns the HTML.

The page CSP is `script-src 'none'`, so the layout must not need JavaScript
(a language switch has to be plain links).

Trailing slash: every route also answers its other slash form
(`/legal/impressum/`) with a `301` to the configured path, for `GET` and `HEAD`,
query string kept. A path configured with a trailing slash redirects the form
without it.

### Contract termination pages

`createContractTerminationRoutes({ paths?, wrapLayout?, addressForm? })` (billing-foundation,
consumer protection) serves `/legal/kuendigen` and `/legal/cancel`. It takes the
same `wrapLayout` and wraps every page with it: form, review, result, 429 and
error. `alternates` maps `de`/`en` to the configured paths (custom `paths`
included), so the layout can link to the other language. The body sits in
`<div data-kumiko-page="contract-termination">` with `data-kumiko-*` hooks on
the forms, field groups, buttons and review table for app CSS. The headers (CSP
with `script-src 'none'`, `frame-ancestors 'none'`, `X-Frame-Options: DENY`,
`no-store`) are the same with and without `wrapLayout`, so a layout that loads
scripts fails. The slash redirect applies here too; `POST` has no alias.

---

### Non-DACH apps: custom routes + required blocks

The default four routes and the two DE required blocks
(`LEGAL_ROUTES`/`LEGAL_REQUIRED_BLOCKS`) are DACH conventions, not a
hard constraint. An app with a different default language, or one
that needs an additional page (terms/AGB), passes its own lists:

```typescript
createLegalPagesFeature({
  routes: [
    { path: "/legal/aviso-legal", slug: "imprint", lang: "es", titleFallback: "Aviso legal" },
    {
      path: "/legal/privacidad",
      slug: "privacy",
      lang: "es",
      titleFallback: "Política de privacidad",
    },
    { path: "/legal/terminos", slug: "terms", lang: "es", titleFallback: "Términos y condiciones" },
  ],
  requiredBlocks: [
    { slug: "imprint", lang: "es" },
    { slug: "privacy", lang: "es" },
  ],
});
```

`slug` is free-form — it only has to match the `slug` you seed the
text-block under via `template-resolver`. `requiredBlocks` drives the
boot check (see below); routes not listed there stay optional and
just 404 until seeded, same as the DACH default.

Validated once at feature-build time (fails app startup, not a
request): no two routes may share a `path`, every route needs a
non-empty `path`/`slug`/`lang`, and every `path` must start with `/`.
An empty `routes` array is allowed — the boot check alone, no public
routes.

### Terms of service

`createLegalPagesFeature({ terms: true })` appends `LEGAL_TERMS_ROUTES` to the
routes: `/legal/nutzungsbedingungen` (`terms` / `de`) and `/legal/terms`
(`terms` / `en`). Terms are never boot-required; an unseeded block answers 404.

### Layout helper

`createLegalPagesLayout({ siteName, css?, stylesheetHrefs?, headerHtml?, footerHtml?,
contentClass? })` returns a `wrapLayout` with the app's chrome around the body:
title as `<title> · <siteName>`, body inside `<main data-tenant-content>`.
`headerHtml`/`footerHtml` get the route's `lang` and must return trusted HTML; the CSP
rules above still apply.

### Paths for static sites

Apps that render legal pages elsewhere (e.g. an Astro site) link to the same
paths with `legalPagePath(routes, slug, lang)`, for example
`legalPagePath([...LEGAL_ROUTES, ...LEGAL_TERMS_ROUTES], "terms", "en")`. It is
client-safe and returns `undefined` for an unknown combination. Import it with
the route constants from `@cosmicdrift/kumiko-bundled-features/legal-pages/constants`,
which keeps the server feature out of a client bundle.

---

## Boot check

`r.job` with `bootGate: true` runs inline while the API job runner
starts and checks whether the required blocks exist in SYSTEM_TENANT.
A throw rejects the boot, so the process never reports ready.
**Default** (DACH):

| Slug + locale    | What happens when missing                                                                 |
| ---------------- | ----------------------------------------------------------------------------------------- |
| `imprint` / `de` | **Production:** `throw new Error(...)` blocks app start. **Dev:** `ctx.obs.log.warn(...)` |
| `privacy` / `de` | as above                                                                                  |

EN versions are **not** boot-fail-relevant by default (`LEGAL_OPTIONAL_BLOCKS`).
Routes return `404` if an EN block is missing.

→ Apps that activate the feature with the default config must seed
both DE blocks before a production deploy — either via a bootstrap
script (`seedTextBlock`) or manually via the TenantAdmin API.

→ Apps with a `requiredBlocks` override (see above) get the same
production-hard-fail/dev-warn behavior for their own slug/lang list
instead — the DE blocks are not checked when `requiredBlocks` is set.

---

## TenantAdmin maintenance via the API

Tenant admins (or platform SystemAdmin for SYSTEM_TENANT texts) can
update content at any time through the standard write handler:

```typescript
// From the tenant admin frontend (or admin curl):
await fetch("/api/write", {
  method: "POST",
  headers: { "Content-Type": "application/json", Authorization: `Bearer ${jwt}` },
  body: JSON.stringify({
    type: "template-resolver:write:set",
    payload: {
      slug: "imprint",
      locale: "de",
      title: "Impressum",
      content: "## Angaben gemäß § 5 TMG\n\n...",
    },
  }),
});
```

→ Idempotent: a second call with the same `(slug, locale)` updates the block.
ACL: `roles: ["TenantAdmin", "SystemAdmin"]` — SystemAdmin (a global
role) may set SYSTEM_TENANT texts, TenantAdmin only tenant-owned ones.

→ The route's cache header is `public, max-age=300` — after an update,
visitors see new content within 5 minutes at most. If you need
instant visibility, you can help things along with a CDN purge.

## Seeding

On first app boot or via migration:

```typescript
import { seedTextBlock } from "@cosmicdrift/kumiko-bundled-features/template-resolver/seeding";
import { SYSTEM_TENANT_ID } from "@cosmicdrift/kumiko-framework/engine";

await seedTextBlock(db, {
  tenantId: SYSTEM_TENANT_ID,
  slug: "imprint",
  locale: "de",
  title: "Impressum",
  content: `## Angaben gemäß § 5 TMG

**Alex Morgan**

Musterstraße 1
12345 Musterstadt

## Kontakt

E-Mail: hello@example.com`,
});
```

### Boot seed for runProdApp

`legalContentSeed(source)` returns a seed for `runProdApp({ seeds: [...] })`.
`source` is `{ blocks }` (import your generated JSON) or `{ path }` (a JSON file
resolved against the process cwd). Both are validated as a list of
`{ slug, locale, title, content }`. The template is authoritative: an existing
block is updated on every boot, so edits made through the API are overwritten.

```typescript
import legalContent from "./legal-content.json" with { type: "json" };
import { legalContentSeed } from "@cosmicdrift/kumiko-bundled-features/legal-pages";

runProdApp({ /* ... */ seeds: [legalContentSeed({ blocks: legalContent })] });
```

Templates for imprint + privacy policy: use vetted external generators
(e-recht24.de, datenschutz-generator.de).

---

## XSS hardening (untrusted authors)

The server-render path is hardened for untrusted tenant authors —
no DOMPurify dependency needed:

- **Raw HTML is escaped, not passed through.** `renderMarkdownToHtml`
  (`markdown.ts`) configures `marked` so block- and inline-level HTML
  tokens are emitted as escaped text (`<script>` → `&lt;script&gt;`).
  Markdown structure (headings, lists, links, code) stays intact.
- **Link/image hrefs are scheme-restricted** to `http(s)`/`mailto`/
  relative; `javascript:`/`data:` hrefs are neutralised to `#`.
- **Defense-in-depth headers** on every response (`security-headers.ts`):
  `content-security-policy: script-src 'none'; object-src 'none';
  base-uri 'none'; form-action 'self'` (no script can run even if injection
  slips through, and injected forms cannot post to a foreign origin),
  plus `x-content-type-options`, `x-frame-options`, `referrer-policy`.
  No `default-src`, so inline `<style>` layouts stay unaffected.

---

## Tenant model

**1 app = X tenants = 1 imprint.** All subdomains/tenant hosts of a
Kumiko app share the SYSTEM_TENANT version of the legal pages. If you
need per-tenant imprints (rare — typical case: the platform operator
is the responsible party, not the tenant customer), call
the by-slug query directly with a tenant-specific TenantId
and put your own routes in front.

---

## Architecture cross-refs

- Privacy planning (templates and where-is-what for imprint/AVV/TOMs/RoPA, plus the
  roadmap for auto-generation of the sub-processor list, TOMs and data-breach
  workflow) lives in the private platform repo.
- [samples/recipes/legal-pages/](../../../../samples/recipes/legal-pages/)
  — live sample with both features wired up
