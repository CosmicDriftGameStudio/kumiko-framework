---
"@cosmicdrift/kumiko-bundled-features": patch
---

The link in the data export mail works on a host that resolves to no tenant: POST /user-export/by-token no longer answers `tenant_required` there.

<!-- kumiko-changes
feature: user-data-rights
type: fix
title: The export download link works on every host
detail: Apps whose tenant resolver maps the mailed link's host to no tenant (apex or admin host of a multi-tenant app) refused the download with tenant_required. The route now looks the export up by its token alone.
-->
