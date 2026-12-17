# Kumiko plugin for Claude

[Kumiko](https://kumiko.rocks) is an open-source TypeScript framework for multi-tenant business apps. You declare entities, handlers and screens; Kumiko provides the schema, auth, roles, audit log, multi-tenancy and realtime updates, as code in your own repository. This plugin teaches Claude to build such apps correctly, so that it follows the framework's rules instead of guessing.

Docs: https://docs.kumiko.rocks. Source: https://github.com/CosmicDriftGameStudio/kumiko-framework (MIT).

## Install

**Claude Code**

```
/plugin marketplace add CosmicDriftGameStudio/kumiko-framework
/plugin install kumiko@kumiko-framework
```

**claude.ai and Cowork**: open Customize, then Plugins, choose Add marketplace and enter `CosmicDriftGameStudio/kumiko-framework`, then install "Kumiko".

You also need [Bun](https://bun.sh) and, for integration tests, Docker.

## Skills

| Skill | Claude uses it when you say | What it does |
| --- | --- | --- |
| `build-kumiko-app` | "Build me a Kumiko app for tasks with due dates and reminders" | Runs `bun create kumiko-app`, reads the framework guide that ships in the installed package (`AGENTS.md` and its feature index), reuses bundled features instead of rebuilding them, writes handlers and declarative screens, adds an integration test over real HTTP, and runs the checks. |
| `kumiko-mcp-server` | "Let Claude read my app's data" | Switches on the `mcp-server` feature, guides token creation and connects the app to Claude Code or as a custom connector. |
| `upgrade-kumiko` | "Update Kumiko to the latest version" | Bumps the packages, runs `bun kumiko-upgrade --apply`, works through manual steps and verifies. |

The skills do not copy the framework documentation. They point Claude to the files inside the installed `@cosmicdrift/kumiko-framework` package, so the guidance matches your version.

## What the plugin does and sends

The plugin consists only of Markdown instructions and JSON metadata. It has no hooks, agents, scripts or MCP servers, runs no code by itself and sends no data anywhere. While following a skill, Claude may run commands in your project that you approve, such as `bun create kumiko-app`, `bun install`, `bun run check` and `docker compose up -d`. The `kumiko-mcp-server` skill describes connecting your own app to Claude; the access token for that is created and pasted by you and is never stored by the plugin.

## License

MIT, see `LICENSE`.
