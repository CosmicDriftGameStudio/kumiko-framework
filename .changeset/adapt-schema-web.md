---
"@cosmicdrift/kumiko-renderer": minor
---

A web app can show its own component in place of a server screen while the native app keeps the server's screen: `createKumikoApp({ adaptSchema })` changes the schema once, before the shell and the screens see it. Apps that do not set it look as before.

<!-- kumiko-changes
feature: renderer
type: improvement
title: "createKumikoApp({ adaptSchema }) changes the schema for the web only"
detail: Until now a shell could reshape the schema only for the menu; the routed screen was still drawn from the schema the server sent.
-->
