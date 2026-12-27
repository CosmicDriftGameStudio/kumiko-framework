#!/usr/bin/env bun
// @runtime tooling
// Regenerates packages/framework/agents/ (feature, API, widget and example
// indexes shipped in the framework package) and the public feature overview. The
// agent-docs-drift guard and the features-at-a-glance test fail when the committed
// files differ from this output.
import { join } from "node:path";
import { AGENT_DOCS_DIR, writeAgentDocs } from "@cosmicdrift/kumiko-guards";
import { writeFeaturesAtAGlance } from "./gen-features-at-a-glance";

const repoRoot = join(import.meta.dir, "..");
const fileCount = writeAgentDocs(repoRoot);
writeFeaturesAtAGlance(repoRoot);
process.stdout.write(`Wrote ${fileCount} files to ${AGENT_DOCS_DIR}\n`);
