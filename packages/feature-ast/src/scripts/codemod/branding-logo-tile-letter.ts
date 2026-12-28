#!/usr/bin/env bun
// branding-logo-tile-letter — BrandingLogoTile has no `letter` prop any more; drops the attribute.
//
// Usage:
//   bun scripts/codemod/branding-logo-tile-letter.ts <targetDir...> [--check | --dry-run | --write] [--no-format]

import { Node, Project } from "ts-morph";
import {
  applyEdits,
  type CodemodResult,
  runCodemodCli,
  type SiteLists,
  type TextEdit,
} from "./codemod-support.ts";

const COMPONENT = "BrandingLogoTile";
const PROP = "letter";

export function transformBrandingLogoTileLetterSource(
  source: string,
  filePath = "source.tsx",
): CodemodResult {
  const sites: SiteLists = { rewrites: [], manual: [] };
  if (!source.includes(COMPONENT)) return { output: source, ...sites };
  const sourceFile = new Project({
    useInMemoryFileSystem: true,
    skipAddingFilesFromTsConfig: true,
    skipFileDependencyResolution: true,
  }).createSourceFile(filePath, source);
  const edits: TextEdit[] = [];
  sourceFile.forEachDescendant((node) => {
    if (!Node.isJsxSelfClosingElement(node) && !Node.isJsxOpeningElement(node)) return;
    if (node.getTagNameNode().getText() !== COMPONENT) return;
    for (const attribute of node.getAttributes()) {
      const line = attribute.getStartLineNumber();
      if (Node.isJsxSpreadAttribute(attribute)) {
        sites.manual.push({
          file: filePath,
          line,
          description: `props spread into ${COMPONENT}; remove ${PROP} by hand if it is among them`,
        });
        continue;
      }
      if (attribute.getNameNode().getText() !== PROP) continue;
      sites.rewrites.push({ file: filePath, line, description: `${COMPONENT}: ${PROP} removed` });
      // The full start includes the whitespace before the attribute.
      edits.push({ start: attribute.getPos(), end: attribute.getEnd(), text: "" });
    }
  });
  return { output: applyEdits(source, edits), ...sites };
}

if (import.meta.main) {
  await runCodemodCli(
    {
      name: "branding-logo-tile-letter",
      transform: transformBrandingLogoTileLetterSource,
      isSkippedPath: () => false,
    },
    process.argv.slice(2),
  );
}
