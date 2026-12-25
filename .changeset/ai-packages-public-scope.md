---
"@cosmicdrift/kumiko-framework": minor
---

The AI, prompt store and OAuth server packages are published under `@cosmicdrift`.

<!-- kumiko-changes
feature: framework
type: breaking
title: The AI, prompt store and OAuth server packages move to the @cosmicdrift scope
detail: kumiko-ai-foundation, kumiko-ai-agent, kumiko-ai-tasks, kumiko-ai-pipeline, kumiko-ai-provider-anthropic, kumiko-ai-provider-openai-compat, kumiko-prompt-store and kumiko-oauth-server change their scope from @cosmicdriftgamestudio to @cosmicdrift.
migration: From this version on the eight packages are published on npm under @cosmicdrift with the framework version. Run kumiko-upgrade --apply; it rewrites imports, CSS sources and package.json entries. Run bun install afterwards. If you no longer use any package under @cosmicdriftgamestudio, you can remove the registry entry for that scope.
codemod: scripts/codemod/ai-packages-scope.ts
affects: @cosmicdriftgamestudio/kumiko-ai-foundation, @cosmicdriftgamestudio/kumiko-ai-agent, @cosmicdriftgamestudio/kumiko-ai-tasks, @cosmicdriftgamestudio/kumiko-ai-pipeline, @cosmicdriftgamestudio/kumiko-ai-provider-anthropic, @cosmicdriftgamestudio/kumiko-ai-provider-openai-compat, @cosmicdriftgamestudio/kumiko-prompt-store, @cosmicdriftgamestudio/kumiko-oauth-server
-->
