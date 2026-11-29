---
"@cosmicdrift/kumiko-testing": patch
---

`@cosmicdrift/kumiko-testing/video` ships the feature-short template.

<!-- kumiko-changes
feature: testing
type: improvement
title: Feature-short template in the video subpath
detail: `runShorts(shorts, shortsDir)` records every `ShortDefinition` as a 30 to 40 second clip (problem, title, three app shots, benefit, outro) in German and English, with the Kumiko wordmark and the AI-voice notice. A short is one folder with `short.ts` and `text.{de,en}.yaml`. `downloadShortAssets` fetches music and panels from the media bucket into `<shortsDir>/.cache/assets`, and `moveShortSubtitlesToTop` moves the subtitles clear of the caption strip. `defineShorts` returns the plain video definitions. Stage scenes are laid out at 1920x1080 and the video has that size, app shots are recorded at a 1280x720 viewport so the app text stays readable. Long titles wrap onto two lines. The strip text under each shot keeps clear of the player badge on both sides and shrinks until it fits one line, so keep it a short headline and leave the full sentence to narration and subtitles.
-->
