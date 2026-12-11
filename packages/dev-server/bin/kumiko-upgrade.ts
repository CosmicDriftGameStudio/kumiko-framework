#!/usr/bin/env bun

// Shipped, app-facing upgrade CLI: `kumiko-upgrade [--from <version>] [--json] [--verbose]`.
// `--apply` runs the codemods and moves the marker to the installed version in one run;
// breaking changes without a codemod stay open in the marker until
// `--resolve <id|version> --reason "<text>" [--not-applicable]` marks them done.
//
// Self-contained — delegates to the framework's runUpgradeCli core, so apps
// check for breaking changes without the full dev `kumiko` CLI. Run from the
// app workspace root:
//
//   bunx kumiko-upgrade
//   bunx kumiko-upgrade --from 0.160.0 --verbose
//   bunx kumiko-upgrade --apply --dry-run

import { runUpgradeCli } from "@cosmicdrift/kumiko-framework/upgrade-cli";
import { migrationDmlAffectsMessage } from "@cosmicdrift/kumiko-guards/migration-dml";

// biome-ignore lint/suspicious/noConsole: CLI output is the feature.
const out = { log: (l: string) => console.log(l), err: (l: string) => console.error(l) };
const appCwd = process.env["INIT_CWD"] ?? process.cwd();
const code = await runUpgradeCli(process.argv.slice(2), appCwd, out, {
  codemodResolveFrom: import.meta.dir,
  affectsDetectors: new Map([["migration-dml", migrationDmlAffectsMessage]]),
});
// Let the event loop drain stdout (piped by guard-upgrade-state) before exit.
process.exitCode = code;
