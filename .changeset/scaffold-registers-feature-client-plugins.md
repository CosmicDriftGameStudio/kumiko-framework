---
"@cosmicdrift/kumiko-dev-server": patch
---

A freshly scaffolded app registers the client plugin of every feature it mounts that ships screens needing one (user profile, data rights, sessions, delivery, compliance profiles, prompt store, audit). Without it `/profile` showed "not registered" errors instead of the password and e-mail forms. Existing apps add the missing plugins to `clientFeatures` in `src/client.tsx`.

<!-- kumiko-changes
feature: dev-server
type: fix
title: A new app registers the client plugins its screens need
detail: /profile and other bundled screens showed "not registered" in a freshly scaffolded app. Existing apps add the missing plugins (e.g. userProfileClient, sessionsClient) to clientFeatures in src/client.tsx.
-->
