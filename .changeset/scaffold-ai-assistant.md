---
"create-kumiko-app": patch
"@cosmicdrift/kumiko-dev-server": patch
"@cosmicdrift/kumiko-bundled-features": patch
---

New apps include the AI assistant.

<!-- kumiko-changes
feature: create-kumiko-app
type: improvement
title: New apps come with the AI assistant in the header
detail: `bun create kumiko-app my-app --yes` mounts ai-agent with the Anthropic and OpenAI-compatible providers, and `scaffoldApp` adds the packages, the header button, the chat window and the stylesheet whenever the features include `ai-agent`. `--blank` leaves it out. The generated `.env.example` now comments out `DEMO_ADMIN_PASSWORD`, so `bun run boot` passes on a fresh copy. The `user-data-rights/missing-hook` boot error names the `<name>UserDataFeature` companion convention.
-->
