#!/usr/bin/env bun
// @runtime tooling
/**
 * Fills ```ts blocks marked `source="<file>#<region>"` in docs/guides and
 * docs/reference from sample code, so GitHub and the docs site show tested code.
 *
 * Usage:
 *   bun scripts/gen-doc-snippets.ts          # report drift, exit 1
 *   bun scripts/gen-doc-snippets.ts --write  # fill the blocks
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";

const BLOCK = /^([ \t]*)(```\w+[^\n]*\bsource="([^"#]+)(?:#([^"]+))?"[^\n]*)\n([\s\S]*?)^\1```$/gm;
const REGION_LINE = /^\s*\/\/ #(end)?region\b/;

export function readSnippet(repoRoot: string, path: string, region?: string): string {
	const file = join(repoRoot, path);
	if (!existsSync(file)) throw new Error(`missing file ${path}`);
	let lines = readFileSync(file, "utf8").split("\n");
	if (region !== undefined) {
		const start = lines.findIndex((line) => line.trim() === `// #region ${region}`);
		const end = lines.findIndex((line, i) => i > start && line.trim() === `// #endregion ${region}`);
		if (start < 0 || end < 0) throw new Error(`missing region ${region} in ${path}`);
		lines = lines.slice(start + 1, end);
	}
	lines = lines.filter((line) => !REGION_LINE.test(line));
	const indents = lines.filter((line) => line.trim()).map((line) => line.search(/\S/));
	const indent = indents.length > 0 ? Math.min(...indents) : 0;
	return lines.map((line) => line.slice(indent)).join("\n").trim();
}

export function syncDocSnippets(repoRoot: string, write: boolean): string[] {
	const problems: string[] = [];
	for (const dir of ["docs/guides", "docs/reference"]) {
		if (!existsSync(join(repoRoot, dir))) continue;
		for (const entry of readdirSync(join(repoRoot, dir), { recursive: true, encoding: "utf8" })) {
			if (!/\.mdx?$/.test(entry)) continue;
			const page = join(repoRoot, dir, entry);
			const before = readFileSync(page, "utf8");
			const after = before.replace(BLOCK, (block, pad, open, path, region, body) => {
				const where = `${relative(repoRoot, page)}: ${path}${region ? `#${region}` : ""}`;
				try {
					const code = readSnippet(repoRoot, path, region)
						.split("\n")
						.map((line) => (line ? `${pad}${line}` : line))
						.join("\n");
					if (body === `${code}\n`) return block;
					if (!write) problems.push(`${where} differs, run bun run gen:doc-snippets`);
					return `${pad}${open}\n${code}\n${pad}\`\`\``;
				} catch (error) {
					problems.push(`${where}: ${error instanceof Error ? error.message : String(error)}`);
					return block;
				}
			});
			if (write && after !== before) writeFileSync(page, after);
		}
	}
	return problems;
}

if (import.meta.main) {
	const problems = syncDocSnippets(join(import.meta.dir, ".."), process.argv.includes("--write"));
	for (const problem of problems) console.error(problem);
	process.exit(problems.length > 0 ? 1 : 0);
}
