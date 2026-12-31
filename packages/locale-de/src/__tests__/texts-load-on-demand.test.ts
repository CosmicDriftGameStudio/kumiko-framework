import { expect, test } from "bun:test";
import { join } from "node:path";

const TEXT_MODULE = /locale-(de|es)\/src\/(strings|formal|ai)\.ts$/;
const ON_DEMAND_ENTRY = /locale-(de|es)\/src\/on-demand\.ts$/;

test("the on-demand clients reach their texts only through a dynamic import", async () => {
  const build = await Bun.build({
    entrypoints: ["de", "es"].map((code) =>
      join(import.meta.dir, `../../../locale-${code}/src/on-demand.ts`),
    ),
    target: "browser",
    splitting: true,
    metafile: true,
  });
  const outputs = build.metafile?.outputs ?? {};
  const startChunks = Object.keys(outputs).filter((chunk) =>
    ON_DEMAND_ENTRY.test(outputs[chunk]?.entryPoint ?? ""),
  );
  for (const chunk of startChunks) {
    for (const imported of outputs[chunk]?.imports ?? []) {
      if (imported.kind === "dynamic-import" || startChunks.includes(imported.path)) continue;
      startChunks.push(imported.path);
    }
  }
  const textModulesIn = (chunks: readonly string[]) =>
    chunks
      .flatMap((chunk) => Object.entries(outputs[chunk]?.inputs ?? {}))
      .filter(([path, input]) => TEXT_MODULE.test(path) && input.bytesInOutput > 0)
      .map(([path]) => path);

  // Guards the matcher: the texts must be in some chunk, or an empty start list proves nothing.
  expect(textModulesIn(Object.keys(outputs)).length).toBeGreaterThan(0);
  expect(textModulesIn(startChunks)).toEqual([]);
});
