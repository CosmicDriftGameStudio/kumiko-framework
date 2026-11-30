---
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-cli": patch
---

`rewrapSubjectKeys` accepts a KEK source per side (plaintext or KMS wiring), and `kumiko kek rewrap` / `kumiko kek rewrap-blind-index-key` run it from env.

<!-- kumiko-changes
feature: framework
type: improvement
title: KEK rewrap and blind-index key re-encryption across two KEK sources, plaintext or KMS
detail: `rewrapSubjectKeys` and the new `kumiko kek` commands take source and target KEK in either form, so subject keys move between deployments without a plaintext KEK leaving the process.
-->

## Release-Notiz

Additive. Target side reads the standard KEK env names, source side the same names with a `SOURCE_` prefix; source and target `PLATFORM_KEK_VERSION` must differ. `kumiko kek rewrap` is a dry run unless `--apply` is passed and prints counts and grouped failure reasons only (no subject ids).
