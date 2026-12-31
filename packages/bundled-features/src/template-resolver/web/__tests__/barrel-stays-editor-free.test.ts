import { expect, test } from "bun:test";
import { join } from "node:path";

const EDITOR_LIBRARY = /node_modules\/(@tiptap\/|prosemirror-|linkifyjs\/)/;
const BARREL = "template-resolver/web/index.ts";

function firstEditorImportChain(inputs: Bun.BuildMetafile["inputs"]): string | null {
  const entry = Object.keys(inputs).find((path) => path.endsWith(BARREL));
  if (entry === undefined) throw new Error(`${BARREL} is missing from the build inputs`);
  const chains: string[][] = [[entry]];
  const seen = new Set([entry]);
  for (const chain of chains) {
    const file = chain[chain.length - 1] ?? entry;
    if (EDITOR_LIBRARY.test(file)) return chain.join("\n  -> ");
    for (const imported of inputs[file]?.imports ?? []) {
      if (imported.kind === "dynamic-import" || seen.has(imported.path)) continue;
      seen.add(imported.path);
      chains.push([...chain, imported.path]);
    }
  }
  return null;
}

test("the web barrel reaches the editor libraries only through lazy imports", async () => {
  const build = await Bun.build({
    entrypoints: [join(import.meta.dir, "../index.ts")],
    target: "browser",
    splitting: true,
    metafile: true,
  });
  if (build.metafile === undefined) throw new Error("Bun.build returned no metafile");
  const { inputs } = build.metafile;

  // Guards the matcher: the lazy editor must show up, or an empty chain proves nothing.
  expect(Object.keys(inputs).some((path) => EDITOR_LIBRARY.test(path))).toBe(true);
  expect(firstEditorImportChain(inputs)).toBeNull();
});
