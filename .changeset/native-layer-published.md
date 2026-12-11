---
"@cosmicdrift/kumiko-renderer": patch
---

The React Native layer ships in the npm package.

<!-- kumiko-changes
feature: renderer
type: improvement
title: React Native layer published as @cosmicdrift/kumiko-renderer/native, /native-ios and /native-android
detail: The three subpaths were only reachable inside the framework workspace, so an app could not build its native client from npm. They are compiled to dist in a separate program and bundled with Metro in the package check. React Native and its libraries are optional peer dependencies; a web app installs nothing new.
-->
