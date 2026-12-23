---
"@cosmicdrift/kumiko-dev-server": patch
---

The managed CI workflows use the infra reusables `reusables-v3.3.1`: the secret scan runs on the small runner lane, the test job checks out without old file contents, the browser and integration jobs check out without `docs/screenshots`, and the image build no longer writes a layer cache unless the app sets `kumiko.deploy.buildLayerCache: true`.

<!-- kumiko-changes
feature: dev-server
type: improvement
title: Managed CI uses infra reusables 3.3.1, image layer cache is opt-in
detail: The secret scan runs on the small runner lane, the test job checks out without old file contents, the browser and integration jobs check out without docs/screenshots, and the image build no longer writes a layer cache by default.
migration: After the bump run `kumiko sync-managed --write` and commit the result. If your image build benefits from the layer cache (e.g. the Dockerfile installs before copying the sources), set `"buildLayerCache": true` under `kumiko.deploy` in package.json before syncing. If you pin your own `kumiko.deploy.infraRef`, that setting needs `reusables-v3.3.0` or later, otherwise the workflow file is invalid.
-->
