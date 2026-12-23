import { Project, type SourceFile } from "ts-morph";
import { parseSourceFile } from "../parse.ts";
import type { FeaturePattern } from "../patterns.ts";

export const ENGINE = "@cosmicdrift/kumiko-framework/engine";
const DEFINE_FEATURE_IMPORT = `import { defineFeature } from "${ENGINE}";`;

export const SAMPLE_LOC = {
  file: "x",
  start: { line: 1, column: 1 },
  end: { line: 1, column: 1 },
  raw: "",
};

export function memoryProject(): Project {
  return new Project({
    skipAddingFilesFromTsConfig: true,
    skipFileDependencyResolution: true,
    useInMemoryFileSystem: true,
  });
}

export function sourceFile(content: string, fileName = "inline.ts"): SourceFile {
  return memoryProject().createSourceFile(fileName, content);
}

export function parseSource(content: string) {
  return parseSourceFile(sourceFile(content));
}

export function featureSource(body: string, { name = "f", preamble = "" } = {}): string {
  const rows = body === "" ? "" : `${body}\n`;
  return `\n${DEFINE_FEATURE_IMPORT}\n${preamble}\ndefineFeature("${name}", (r) => {\n${rows}});\n`;
}

export function findPattern<K extends FeaturePattern["kind"]>(
  patterns: readonly FeaturePattern[],
  kind: K,
): Extract<FeaturePattern, { kind: K }> {
  const found = patterns.find(
    (pattern): pattern is Extract<FeaturePattern, { kind: K }> => pattern.kind === kind,
  );
  if (!found) throw new Error(`no ${kind} pattern found`);
  return found;
}

// Throws unless each search text occurs exactly once, so an expectation built from the input
// can never silently stay identical to it.
export function replaced(text: string, ...edits: ReadonlyArray<[string, string]>): string {
  return edits.reduce((current, [search, replacement]) => {
    const hits = current.split(search).length - 1;
    if (hits !== 1) throw new Error(`expected one "${search}", found ${hits}`);
    return current.replace(search, () => replacement);
  }, text);
}

export function syntaxErrors(sf: SourceFile): readonly unknown[] {
  return sf
    .getProject()
    .getProgram()
    .getSyntacticDiagnostics(sf)
    .map((diagnostic) => diagnostic.getMessageText());
}
