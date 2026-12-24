---
"@cosmicdrift/kumiko-types": minor
"@cosmicdrift/kumiko-framework": minor
"@cosmicdrift/kumiko-feature-ast": minor
"@cosmicdrift/kumiko-dev-server": minor
---

Settings of the core and the server that nobody set are gone; their defaults are now fixed, so behaviour stays the same.

<!-- kumiko-changes
feature: framework
type: breaking
title: Event dispatcher, projection rebuild and batched delete have fixed limits
detail: A dead consumer is retried 5 minutes after its last write, at most 3 times. A rebuild waits at most 5 seconds for the table lock. deleteManyBatched always runs until no matching row is left.
affects: rearmCooldownMs, maxRearmCount, fenceLockTimeoutMs, onMetrics, maxBatches
migration: `eventDispatcher.rearmCooldownMs` and `eventDispatcher.maxRearmCount`: remove the options. `fenceLockTimeoutMs` on rebuildProjection: remove the option. `onMetrics` on both rebuild functions: remove it and use the returned RebuildResult. `maxBatches` on deleteManyBatched: remove the option.
-->

<!-- kumiko-changes
feature: framework
type: breaking
title: The MFA routes answer with the status of the handler's error
affects: mfaVerifyErrorStatusMap, mfaPreauthEnableStartErrorStatusMap, mfaPreauthConfirmErrorStatusMap
migration: Remove the three options. A handler of your own that needs another status returns an error with that httpStatus. `loginErrorStatusMap` is unchanged.
-->

<!-- kumiko-changes
feature: framework
type: breaking
title: Unique names, the console provider and the cache sync bus have fewer options
detail: generateUniqueName tries 3 plain names, then names with a 3 character suffix, 20 attempts in total. The console provider always prints the whole span tree when the root span ends. Every cache sync bus creates its own origin id.
affects: maxCleanAttempts, suffixLength, maxTotalAttempts, bufferUntilRoot, originId
migration: Remove the options `maxCleanAttempts`, `suffixLength` and `maxTotalAttempts` of generateUniqueName, `bufferUntilRoot` of createConsoleProvider and `originId` of createCacheSyncBusOverSignal.
-->

<!-- kumiko-changes
feature: types
type: breaking
title: Type fields that nothing read are gone
affects: extendSearch, uiExtension, UiExtensionDef, sampling, SamplingConfig, baggage, filterIds, contentLength
migration: Remove `extendSearch` and `uiExtension` from r.extendsRegistrar, `sampling` from the observability options, `baggage` from a SerializedTraceContext, `filterIds` from CursorQueryOptions and `contentLength` from WriteStreamOptions. None of them had an effect.
-->

<!-- kumiko-changes
feature: dev-server
type: breaking
title: Server bundle and few-shot corpus use fixed externals and scan folders
affects: extraBuildOnlyExternals, scanRoots
migration: `extraBuildOnlyExternals` on buildServerBundle: remove the option, or use `extraRuntimeExternals` for a package that must stay out of the bundle. `scanRoots` on buildFewShotCorpus: remove the option.
-->

<!-- kumiko-changes
feature: feature-ast
type: breaking
title: Unused fields of the codemod helpers and the entity-ref form field are gone
affects: extraFileNames, extraSkippedDirNames, handlerLine, allowQualified
migration: Remove `extraFileNames` from a CodemodCliConfig, `extraSkippedDirNames` from collectSourceFiles, `handlerLine` from FileAnalysis and `allowQualified` from an entity-ref field.
-->
