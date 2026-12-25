---
"@cosmicdrift/kumiko-framework": patch
---

A job that a running pod does not know yet waits for the new version instead of failing during a rolling deploy.

<!-- kumiko-changes
feature: framework
type: fix
title: Jobs of a new version survive a rolling deploy
detail: An old pod that picked up a job added by the new version failed it for good with "Unknown job". A runOnBoot job was then lost, because its marker already said it was enqueued. Such a job is now put back for up to about ten minutes until a pod that knows it takes it, and only then fails as before. The pod that puts it back has to run this version, so the first deploy to it is not covered yet.
-->
