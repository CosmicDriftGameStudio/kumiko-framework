---
"@cosmicdrift/kumiko-dev-server": patch
---

A freshly scaffolded app registers the client plugin of every feature it mounts that ships screens needing one (user profile, data rights, sessions, delivery, compliance profiles, prompt store). Without it `/profile` showed "not registered" errors instead of the password and e-mail forms. Existing apps add the missing plugins to `clientFeatures` in `src/client.tsx`.
