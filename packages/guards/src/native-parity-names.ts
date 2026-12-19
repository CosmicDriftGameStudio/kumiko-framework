const CONTRACT_BLOCK = /export type CorePrimitives = \{([\s\S]*?)\n\};/;
const CONTRACT_KEY = /^[ \t]+readonly (\w+)\??:/gm;
const REGISTRY_BODY = /createNativePrimitives\([^)]*\)[^{]*\{\s*return \{([\s\S]*?)\n[ \t]*\};/;
const PLACEHOLDER_CALL = /^createPlaceholder\s*(?:<[^>]*>\s*)?\(/;
const PLACEHOLDER_BINDING = /\b(?:const|let)\s+(\w+)\s*=\s*createPlaceholder\s*(?:<[^>]*>\s*)?\(/g;
const REGISTRY_ENTRY = /^[ \t]+(\w+):\s*(\S.*)$/gm;

export function contractNames(source: string): string[] {
  const block = CONTRACT_BLOCK.exec(source)?.[1] ?? "";
  return [...block.matchAll(CONTRACT_KEY)].flatMap((m) => (m[1] === undefined ? [] : [m[1]]));
}

export function nativeNames(source: string): Set<string> {
  const body = REGISTRY_BODY.exec(source)?.[1] ?? "";
  const bound = new Set<string>();
  const placeholderBindings = new Set(
    [...source.matchAll(PLACEHOLDER_BINDING)].flatMap((m) => (m[1] === undefined ? [] : [m[1]])),
  );
  for (const m of body.matchAll(REGISTRY_ENTRY)) {
    const [, name, value] = m;
    if (name === undefined || value === undefined) continue;
    if (PLACEHOLDER_CALL.test(value) || placeholderBindings.has(value.trimEnd().replace(/,$/, "")))
      continue;
    bound.add(name);
  }
  return bound;
}

const GAP_REPORT_CALL =
  /(?:<ReportGap\b[^>]*?\bname=\{?|\buseReportGap\(|\bgaps\.push\()\s*(["'`])((?:(?!\1)[^\\])*)\1/g;
const TEMPLATE_HOLE = /\$\{([^{}]*)\}/g;

function nameTemplateHole(hole: string, expression: string): string {
  const lastIdentifier = expression.split(/\W/).at(-1);
  return lastIdentifier ? `<${lastIdentifier}>` : hole;
}

/**
 * The partial-gap names a native source file reports (`<ReportGap name="X" />`, `useReportGap("X")`,
 * `gaps.push("X")`), sorted. A template hole becomes `<name>` of its last identifier. Names built from
 * variables or maps (dashboard gaps, `ReportGap name={name}`) are not readable statically and are left out.
 */
export function nativeGapNames(source: string): string[] {
  const names = new Set<string>();
  for (const m of source.matchAll(GAP_REPORT_CALL)) {
    const [, quote, text] = m;
    if (text === undefined || text === "") continue;
    names.add(quote === "`" ? text.replace(TEMPLATE_HOLE, nameTemplateHole) : text);
  }
  return [...names].sort((a, b) => a.localeCompare(b, "en"));
}
