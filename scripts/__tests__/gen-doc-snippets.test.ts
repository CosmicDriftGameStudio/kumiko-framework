import { describe, expect, it } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { syncDocSnippets } from "../gen-doc-snippets";

function repoWithPage(source: string, body: string) {
	const root = mkdtempSync(join(tmpdir(), "doc-snippets-"));
	mkdirSync(join(root, "docs", "guides"), { recursive: true });
	writeFileSync(
		join(root, "a.ts"),
		"const skipped = 0;\n  // #region pick\n  const x = 1;\n  // #endregion pick\n",
	);
	const page = join(root, "docs", "guides", "p.md");
	writeFileSync(page, `1. step\n\n   \`\`\`ts illustration source="${source}"\n${body}   \`\`\`\n`);
	return { root, page };
}

describe("syncDocSnippets", () => {
	it("every block in the repo docs matches its sample", () => {
		expect(syncDocSnippets(join(import.meta.dir, "..", ".."), false)).toEqual([]);
	});

	it("reports drift, then fills the dedented region at the fence indentation", () => {
		const { root, page } = repoWithPage("a.ts#pick", "   const x = 2;\n");
		expect(syncDocSnippets(root, false)).toEqual([expect.stringContaining("differs")]);
		expect(syncDocSnippets(root, true)).toEqual([]);
		expect(readFileSync(page, "utf8")).toContain('pick"\n   const x = 1;\n   ```\n');
		expect(syncDocSnippets(root, false)).toEqual([]);
	});

	it("reports a missing file and a missing region, also with --write", () => {
		expect(syncDocSnippets(repoWithPage("gone.ts", "").root, true)).toEqual([
			expect.stringContaining("missing file gone.ts"),
		]);
		expect(syncDocSnippets(repoWithPage("a.ts#nope", "").root, true)).toEqual([
			expect.stringContaining("missing region nope"),
		]);
	});
});
